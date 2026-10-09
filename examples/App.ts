import { ChatInputCommandInteraction, GatewayIntentBits } from "discord.js";
import { CommandContext } from "huruhuru";
import { BaseDiscordModule, Command, CommandModule, Context, DiscordApp, DiscordModule, Run } from "../src";

@Command({ name: "ping", description: "Check whether the bot is online" })
class Ping {
    constructor(@Context readonly ctx: CommandContext<ChatInputCommandInteraction>) {}

    @Run
    async run() {
        await this.ctx.reply("Pong!");
    }
}

@CommandModule({ commands: [Ping] })
class Commands {}

export async function bootstrap() {
    const token = process.env.DISCORD_TOKEN;
    if (!token) throw new Error("Set DISCORD_TOKEN before starting the bot.");
    const guild = process.env.TEST_GUILD_ID;

    @DiscordModule({
        token,
        intents: [GatewayIntentBits.Guilds],
        imports: [Commands],
        test: { enable: Boolean(guild), guild: guild ?? null }
    })
    class AppModule extends BaseDiscordModule {}

    const app = DiscordApp.create(AppModule);
    process.once("SIGINT", () => { void app.stop().catch(console.error); });
    process.once("SIGTERM", () => { void app.stop().catch(console.error); });
    await app.login();
    return app;
}
