import { getMetadata } from "../decorators/Metadata";
import { CheckboxBuilder, CheckboxGroupBuilder, ComponentType, LabelBuilder, MessageFlags, ModalBuilder, ModalSubmitFields, ModalSubmitInteraction, RadioGroupBuilder, RepliableInteraction, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder } from "discord.js";
import { MODAL_COMPONENTS_KEY, MODAL_OPTIONS_KEY, ModalComponentBuilder, ModalComponentData, ModalOptions } from "..";
import crypto from "node:crypto";
import { Util } from "../../utils/Util";

export type LabelValueOverride = { type: 'label', customId: string, label?: string, description?: string }
export type TextDisplayValueOverride = { type: 'text_display', customId: string, content: string }
export type StringSelectValueOverride = { type: 'string_select', customId: string, options: { label: string, value: string, description?: string, emoji?: string }[] }
export type RadioGroupValueOverride = { type: 'radio_group', customId: string, required?: boolean, options: { label: string, value: string, description?: string, default?: boolean }[] }
export type CheckboxGroupValueOverride = { type: 'checkbox_group', customId: string, minValues?: number, maxValues?: number, required?: boolean, options: { label: string, value: string, description?: string, default?: boolean }[] }
export type CheckboxValueOverride = { type: 'checkbox', customId: string, default?: boolean }
export type TextInputValueOverride = { type: 'text_input', customId: string, value: string };
export type ModalValueOverride = StringSelectValueOverride | TextInputValueOverride | LabelValueOverride | TextDisplayValueOverride | RadioGroupValueOverride | CheckboxGroupValueOverride | CheckboxValueOverride;

/**
 * The base class for modals created with the {@link Modal} decorator. This class is used to create a modal from the options and components defined in the class, and to override the default options and component values with new options and values when creating the modal.
 * 
 * @example
 * ```ts
 * import { ModalSubmitInteraction, TextInputStyle } from "discord.js";
 * import { Modal, ModalLabel, BaseModal, Interaction, Run, TextInputFieldInjection } from "oopscord.js";
 * 
 * ＠Modal({
 *     customId: "my_modal",
 *     title: "My Modal"
 * })
 * ＠ModalLabel({
 *     customId: "my_label",
 *     label: "This is a label",
 *     component: { type: "text_input", customId: "my_text_input", style: TextInputStyle.Short, placeholder: "Enter something...", required: true }
 * })
 * class MyModal extends BaseModal {
 *     ＠Interaction
 *     interaction!: ModalSubmitInteraction;
 *
 *     ＠TextInputFieldInjection("my_text_input")
 *     textInputValue!: string;
 *
 *     ＠Run
 *     async run() {
 *         await this.interaction.reply(`You entered: ${this.textInputValue}`);
 *     }
 * }
 * ```
 */
export class BaseModal {
    /** Creates an independent builder from the decorated template. */
    static getModal(): ModalBuilder {
        const options = getMetadata(MODAL_OPTIONS_KEY, this) as ModalOptions | undefined;
        const components = [...(getMetadata(MODAL_COMPONENTS_KEY, this) as ModalComponentData[] ?? [])].reverse();
        if (!options) throw new TypeError("Failed to get the modal options.");
        return ModalBuilder.from(create(options, components.map(c => c.component)).toJSON());
    }

    /** Overrides a copy of the template; label IDs and inner field IDs are distinct. */
    static override(options: Partial<ModalOptions> = {}, ...values: ModalValueOverride[]): ModalBuilder {
        const defaults = getMetadata(MODAL_OPTIONS_KEY, this) as ModalOptions | undefined;
        if (!defaults) throw new TypeError("Failed to get the modal options.");
        const components = [...(getMetadata(MODAL_COMPONENTS_KEY, this) as ModalComponentData[] ?? [])].reverse();
        const builders = components.map(({ customId, component }) => {
            if (component instanceof TextDisplayBuilder) {
                const copy = new TextDisplayBuilder(component.toJSON());
                const value = values.find(v => v.type === "text_display" && v.customId === customId);
                if (value?.type === "text_display") copy.setContent(value.content);
                return copy;
            }
            const copy = new LabelBuilder(component.toJSON());
            const label = values.find(v => v.type === "label" && v.customId === customId);
            if (label?.type === "label") {
                if (label.label !== undefined) copy.setLabel(label.label);
                if (label.description !== undefined) copy.setDescription(label.description);
            }
            const inner = copy.data.component;
            if (!inner) return copy;
            const value = values.find(v => v.type !== "label" && v.customId === inner.data.custom_id);
            if (!value) return copy;
            if (inner.data.type === ComponentType.TextInput && value.type === "text_input") {
                (inner as TextInputBuilder).setValue(value.value);
            } else if (inner.data.type === ComponentType.StringSelect && value.type === "string_select") {
                (inner as StringSelectMenuBuilder).setOptions(value.options);
            } else if (inner.data.type === ComponentType.RadioGroup && value.type === "radio_group") {
                (inner as RadioGroupBuilder).setOptions(value.options);
                if (value.required !== undefined) (inner as RadioGroupBuilder | CheckboxGroupBuilder).setRequired(value.required);
            } else if (inner.data.type === ComponentType.CheckboxGroup && value.type === "checkbox_group") {
                (inner as CheckboxGroupBuilder).setOptions(value.options);
                if (value.minValues !== undefined) (inner as CheckboxGroupBuilder).setMinValues(value.minValues);
                if (value.maxValues !== undefined) (inner as CheckboxGroupBuilder).setMaxValues(value.maxValues);
                if (value.required !== undefined) (inner as RadioGroupBuilder | CheckboxGroupBuilder).setRequired(value.required);
            } else if (inner.data.type === ComponentType.Checkbox && value.type === "checkbox") {
                if (value.default !== undefined) (inner as CheckboxBuilder).setDefault(value.default);
            }
            return copy;
        });
        return create(Util.mergeDefault(defaults, options), builders);
    }

    /** Shows a modal and collects input from the invoking user. Errors reject immediately. */
    static async getInput(itr: Exclude<RepliableInteraction, ModalSubmitInteraction>, options: { time?: number } = {}): Promise<ModalSubmitFields> {
        if (itr.replied || itr.deferred) throw new Error("Interaction already replied.");
        const time = options.time ?? 180_000;
        if (!Number.isFinite(time) || time <= 0) throw new RangeError("Modal timeout must be positive.");
        const id = crypto.randomUUID();
        await itr.showModal(this.getModal().setCustomId(id));
        const submission = await itr.awaitModalSubmit({
            filter: candidate => candidate.customId === id && candidate.user.id === itr.user.id,
            time
        });
        if (submission.isFromMessage()) {
            await submission.deferUpdate();
        } else {
            await submission.deferReply({ flags: MessageFlags.Ephemeral });
            await submission.deleteReply();
        }
        return submission.fields;
    }
}

function create(options: ModalOptions, components: ModalComponentBuilder[]) {
    const modal = new ModalBuilder().setTitle(options.title).setCustomId(options.customId);
    modal.components.push(...components);
    return modal;
}
