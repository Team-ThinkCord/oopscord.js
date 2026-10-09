import { ButtonStyle, ChatInputCommandInteraction, MessageFlags } from "discord.js";
import { CommandContext, createSimpleContainer, makeRow, paginate } from "huruhuru";
import { BaseButton, Button, Command, CommandModule, Context, Run } from "../src";

@Button({ style: ButtonStyle.Link, label: "Discord documentation", url: "https://discord.js.org/docs" })
class DocumentationButton extends BaseButton {}

@Command({ name: "resources", description: "Show a Components V2 resource card" })
export class Resources {
    constructor(@Context readonly ctx: CommandContext<ChatInputCommandInteraction>) {}

    @Run
    async run() {
        const container = createSimpleContainer("Explore the Discord.js documentation.", [100, 150, 255]);
        container.addActionRowComponents(makeRow([DocumentationButton.getButton()]));
        await this.ctx.reply({
            components: [container],
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { parse: [] }
        });
    }
}

@Command({ name: "topics", description: "Browse framework topics" })
export class Topics {
    constructor(@Context readonly ctx: CommandContext<ChatInputCommandInteraction>) {}

    @Run
    async run() {
        await this.ctx.deferReply();
        await paginate(
            this.ctx,
            ["{{number}}. Commands", "{{number}}. Modals", "{{number}}. Plugins", "{{number}}. Events"],
            null, 1, 2, "Topics — {{page}}/{{pages}}",
            { accentColor: [100, 150, 255], idle: 60_000, onError: error => console.error(error) }
        );
    }
}

// Add this module to DiscordModule.imports to register both commands.
@CommandModule({ commands: [Resources, Topics] })
export class HuruhuruCommands {}
