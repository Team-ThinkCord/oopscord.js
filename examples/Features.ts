import { AutocompleteInteraction, ButtonInteraction, ButtonStyle, ChatInputCommandInteraction, PermissionFlagsBits } from "discord.js";
import { Autocomplete, BaseButton, Button, Command, Cooldown, CustomId, CustomIdInjection, Guard, DiscordApp, Interaction, Plugin, PluginContext, PluginInteractionContext, PluginModule, Run, StringOption, Use } from "../src";

// Any class can be injected with @Use. Unless it is registered, one instance is created for the application, with
// (client, logger), and shared. Register classes or ready instances with @DiscordModule({ supports: [...] }).
export class Topics {
    readonly list = ["commands", "modals", "plugins"];
}

@Command({ name: "search", description: "Search available topics" })
export class Search {
    @Interaction
    interaction!: ChatInputCommandInteraction | AutocompleteInteraction;

    @Use(Topics)
    topics!: Topics;

    @StringOption({ description: "Topic", autocomplete: true })
    query!: string | null;

    @Autocomplete("query")
    async complete() {
        if (!this.interaction.isAutocomplete()) return [];
        const query = (this.query ?? "").toLowerCase();
        return this.topics.list.filter(topic => topic.startsWith(query)).map(topic => ({ name: topic, value: topic }));
    }

    @Run
    async run() {
        if (this.interaction.isChatInputCommand()) await this.interaction.reply(this.query ?? "No topic selected.");
    }
}

// A support that SupportPlugin provides below, so it is available only while that plugin is enabled.
export class TicketLog {
    readonly closed: string[] = [];
}

@Button({ customId: "ticket:close", label: "Close", style: ButtonStyle.Primary })
@CustomId("ticket:close:{ticketId}")
@Guard(({ interaction }) => interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels) ?? false)
@Cooldown(3000)
export class CloseTicket extends BaseButton {
    @Interaction
    interaction!: ButtonInteraction;

    @CustomIdInjection("ticketId")
    ticketId!: string;

    @Use(TicketLog)
    log!: TicketLog;

    // SupportPlugin owns this button and is declared below, so refer to it with an arrow function.
    @Use(() => SupportPlugin)
    support!: SupportPlugin;

    @Run
    async run() {
        this.log.closed.push(this.ticketId);
        await this.interaction.reply(this.support.describe(this.ticketId));
    }
}

// Put this builder inside an action row, and import CloseTicket through MessageComponentModule.
export const closeTicketButton = (ticketId: string) => CloseTicket.override({ customId: "ticket:close:" + ticketId });

// Without @PluginModule a plugin owns nothing and observes the whole application:
// DiscordApp.create(AppModule, { plugins: [LoggingPlugin, SupportPlugin] }).
export class LoggingPlugin extends Plugin {
    readonly name = "logging";
    readonly version = "1.0.0";

    onEnable({ logger }: PluginContext) { logger.info("Plugin enabled."); }
    onDisable({ logger }: PluginContext) { logger.info("Plugin disabled."); }
}

// A plugin that works like a module: it owns its handlers, and prefix, postfix, and onError cover only those
// (use `scope: "global"` for everything). Handlers use it through @Use, as CloseTicket does.
@PluginModule({ commands: [Search], components: [CloseTicket], supports: [TicketLog] })
export class SupportPlugin extends Plugin {
    readonly timeout = 2500; // Fail any hook that takes longer, since Discord expects a reply within three seconds.
    readonly isolate = true; // If onEnable fails, only this plugin is disabled and the bot keeps running.

    // @Use on a plugin injects the other plugin and declares a dependency: it enables first and disables last.
    // The field is set before any hook runs, but not yet in the constructor.
    @Use(LoggingPlugin)
    logging!: LoggingPlugin;

    describe(ticketId: string) { return "Selected ticket: " + ticketId; }

    onEnable({ logger }: PluginContext) {
        logger.info("Support enabled alongside " + this.logging.name + ".");
    }

    prefix({ interaction, logger }: PluginInteractionContext) {
        logger.info("Support interaction from " + interaction.user.id);
        return interaction.inGuild(); // Returning false rejects the interaction.
    }

    postfix({ logger }: PluginInteractionContext) { logger.info("Support interaction handled."); }
    onError(error: unknown, { logger }: PluginContext) { logger.error("Support failed: " + String(error)); }
    onDisable({ logger }: PluginContext) { logger.info("Support disabled."); }
}

// Take the plugin out of service without restarting, for example during maintenance.
export async function setSupportEnabled(app: DiscordApp, enabled: boolean) {
    if (enabled) await app.plugins.enable(SupportPlugin);
    else await app.plugins.disable(SupportPlugin);
    await app.deployCommands(); // Adds or removes its commands in Discord.
}
