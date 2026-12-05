const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const ts = require("typescript");

const library = require("oopscord.js");
assert.equal(typeof library.DiscordApp.create, "function");
assert.equal(typeof library.BaseModal.getModal, "function");
assert.equal(typeof library.Context, "function");

const result = spawnSync(process.execPath, ["--input-type=module", "-e",
    "import { DiscordApp, BaseModal, Context } from 'oopscord.js'; if (!DiscordApp.create || !BaseModal.getModal || !Context) process.exit(1);"
], { encoding: "utf8", cwd: path.resolve(__dirname, "..") });
assert.equal(result.status, 0, result.stderr);

// Check the published declarations and TypeScript's standard decorator emit together.
const consumerSource = `
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { Client, ChatInputCommandInteraction } from "discord.js";
import { CommandContext } from "huruhuru";
import { BaseDiscordModule, Command, Context, DiscordApp, DiscordModule, EventHandler, Interaction, Logger, Run, StringOption } from "oopscord.js";
const seen: unknown[] = [];
@Command({ name: "echo", description: "Echo" })
class Echo {
    @Context ctx!: CommandContext<ChatInputCommandInteraction>;
    @Interaction interaction!: ChatInputCommandInteraction;
    @StringOption({ description: "Message", required: true }) text!: string;
    @Run run() {
        assert.equal(this.ctx.interaction, this.interaction);
        seen.push(this.text);
    }
}
let client!: Client;
@DiscordModule({ token: "test-token", intents: [], imports: [], commands: [Echo] })
class Main extends BaseDiscordModule {
    constructor(received: Client, logger: Logger) { super(received, logger); client = received; }
    @EventHandler("warn") warn(message: string) { seen.push(message); }
}
async function check() {
    const app = DiscordApp.create(Main);
    try {
        const [echo] = app.getCommandManifest().global;
        assert.ok(echo && "options" in echo);
        assert.deepEqual(echo.options?.map(option => option.name), ["text"]);
        await app.initialize();
        client.emit("warn", "warning");
        client.emit("interactionCreate", {
            token: "test-token", commandName: "echo",
            isChatInputCommand: () => true, isContextMenuCommand: () => false, isAutocomplete: () => false,
            options: { getSubcommandGroup: () => null, getSubcommand: () => null, getString: () => "injected" }
        } as unknown as ChatInputCommandInteraction);
        await setImmediate();
        assert.deepEqual(seen, ["warning", "injected"]);
    } finally { await app.stop(); }
}
void check().catch(error => { console.error(error); process.exitCode = 1; });
`;
const consumerPath = path.resolve(__dirname, "../.package-consumer.ts");
const compilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.Node16, moduleResolution: ts.ModuleResolutionKind.Node16,
    strict: true, skipLibCheck: true, esModuleInterop: true, noEmit: true,
    lib: ["lib.es2022.d.ts", "lib.esnext.decorators.d.ts"]
};
const compilerHost = ts.createCompilerHost(compilerOptions);
const getSourceFile = compilerHost.getSourceFile.bind(compilerHost);
compilerHost.getSourceFile = (filename, languageVersion, ...args) => path.resolve(filename) === consumerPath
    ? ts.createSourceFile(filename, consumerSource, languageVersion, true)
    : getSourceFile(filename, languageVersion, ...args);
const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram([consumerPath], compilerOptions, compilerHost));
assert.equal(diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: file => file, getCurrentDirectory: () => path.resolve(__dirname, ".."), getNewLine: () => "\n"
}));
const compiledConsumer = ts.transpileModule(consumerSource, {
    compilerOptions: { ...compilerOptions, module: ts.ModuleKind.CommonJS, noEmit: false }
});
const consumer = spawnSync(process.execPath, ["-e", compiledConsumer.outputText], {
    encoding: "utf8", cwd: path.resolve(__dirname, "..")
});
assert.equal(consumer.status, 0, consumer.stderr + consumer.stdout);

assert.ok(process.env.npm_execpath, "Run this check through npm run test:package.");
const pack = spawnSync(process.execPath, [process.env.npm_execpath, "pack", "--dry-run", "--ignore-scripts", "--json"], {
    encoding: "utf8", cwd: path.resolve(__dirname, "..")
});
assert.equal(pack.status, 0, pack.stderr);
const files = JSON.parse(pack.stdout)[0].files.map(file => file.path);
assert.ok(files.includes("dist/index.js"));
assert.ok(files.includes("dist/index.d.ts"));
assert.ok(!files.some(file => /^(src|tests|examples|node_modules)\//.test(file)));
for (const file of files.filter(file => file.startsWith("dist/") && file.endsWith(".js"))) {
    const source = fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
    for (const match of source.matchAll(/\brequire\(["'](\.[^"']+)["']\)/g)) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1]));
        assert.ok([target, target + ".js", target + "/index.js"].some(candidate => files.includes(candidate)),
            file + ": packaged import " + match[1] + " must match a file name exactly, including case.");
    }
}
console.log("CommonJS and ESM imports, standard decorator consumer, and package contents passed.");
