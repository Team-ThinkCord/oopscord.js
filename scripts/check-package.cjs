const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const library = require("oopscord.js");
assert.equal(typeof library.DiscordApp.create, "function");
assert.equal(typeof library.BaseModal.getModal, "function");
assert.equal(typeof library.Context, "function");

const result = spawnSync(process.execPath, ["--input-type=module", "-e",
    "import { DiscordApp, BaseModal, Context } from 'oopscord.js'; if (!DiscordApp.create || !BaseModal.getModal || !Context) process.exit(1);"
], { encoding: "utf8", cwd: path.resolve(__dirname, "..") });
assert.equal(result.status, 0, result.stderr);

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
console.log("CommonJS and ESM imports and package contents passed.");
