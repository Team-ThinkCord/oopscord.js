const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const entry = path.resolve(__dirname, "../dist/index.js");
const library = require(entry);
assert.equal(typeof library.DiscordApp.create, "function");
assert.equal(typeof library.BaseModal.getModal, "function");

const result = spawnSync(process.execPath, ["--input-type=module", "-e",
    "import { DiscordApp, BaseModal } from " + JSON.stringify(require("node:url").pathToFileURL(entry).href) + "; if (!DiscordApp.create || !BaseModal.getModal) process.exit(1);"
], { encoding: "utf8" });
assert.equal(result.status, 0, result.stderr);
console.log("CommonJS and ESM package imports passed.");
