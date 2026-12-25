const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");

// Runs plugin .js files in one scope of their own, the way QML does, and
// returns that scope. QML-only lines (.pragma, .import) are left out.
function load(files, globals = {}) {
    const scope = vm.createContext({ console: { log() {} }, ...globals });
    for (const file of files) {
        const code = fs.readFileSync(path.join(root, file), "utf8").replace(/^\.(pragma|import).*$/gm, "");
        vm.runInContext(code, scope, { filename: file });
    }
    return scope;
}

// Objects made inside a scope have their own prototypes; this gives plain ones.
const plain = (value) => JSON.parse(JSON.stringify(value));

module.exports = { load, plain };
