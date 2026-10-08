import { AutocompleteInteraction, ButtonInteraction, ButtonStyle, ChatInputCommandInteraction, PermissionFlagsBits } from "discord.js";
import { Autocomplete, BaseButton, Button, Command, Cooldown, CustomId, CustomIdInjection, Guard, Interaction, Plugin, PluginContext, Run, StringOption } from "../src";

@Command({ name: "search", description: "Search available topics" })
@StringOption({ name: "query", description: "Topic", autocomplete: true })
export class Search {
    constructor(@Interaction readonly interaction: ChatInputCommandInteraction | AutocompleteInteraction) {}

    @Autocomplete("query")
    async complete() {
        if (!this.interaction.isAutocomplete()) return [];
        const query = this.interaction.options.getFocused().toLowerCase();
        return ["commands", "modals", "plugins"].filter(topic => topic.startsWith(query)).map(topic => ({ name: topic, value: topic }));
    }

    @Run
    async run() {
        if (this.interaction.isChatInputCommand()) await this.interaction.reply(this.interaction.options.getString("query") ?? "No topic selected.");
    }
}

@Button({ customId: "ticket:close", label: "Close", style: ButtonStyle.Primary })
@CustomId("ticket:close:{ticketId}")
@Guard(({ interaction }) => interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels) ?? false)
@Cooldown(3000)
export class CloseTicket extends BaseButton {
    constructor(@Interaction readonly interaction: ButtonInteraction, @CustomIdInjection("ticketId") readonly ticketId: string) {
        super();
    }

    @Run
    async run() {
        await this.interaction.reply("Selected ticket: " + this.ticketId);
    }
}

// Put this builder inside an action row, and import CloseTicket through MessageComponentModule.
export const closeTicketButton = (ticketId: string) => CloseTicket.override({ customId: "ticket:close:" + ticketId });

export class LoggingPlugin extends Plugin {
    onInit({ logger }: PluginContext) { logger.info("Plugin initialized."); }
    onStop({ logger }: PluginContext) { logger.info("Plugin stopped."); }
}
