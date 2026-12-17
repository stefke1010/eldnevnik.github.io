// elDnevnik server bootstrap (2FA) — dekompresuje ugrađeni payload i izvozi Express app
const zlib = require("zlib");
const Module = require("module");
const path = require("path");

const b64 =
  "PLACEHOLDER_WILL_FAIL";

const code = zlib.inflateSync(Buffer.from(b64, "base64")).toString("utf8");
const filename = path.join(__dirname, "server-assembled.js");
const m = new Module(filename, module);
m.filename = filename;
m.paths = Module._nodeModulePaths(__dirname);
m._compile(code, filename);
module.exports = m.exports;
