// Bootstrap: dekompresuje server-app.b64 (zlib+base64) i pokreće server sa 2FA
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const Module = require("module");

const b64 = fs.readFileSync(path.join(__dirname, "server-app.b64"), "utf8").trim();
const code = zlib.inflateSync(Buffer.from(b64, "base64")).toString("utf8");
const filename = path.join(__dirname, "server-assembled.js");
const m = new Module(filename, module);
m.filename = filename;
m.paths = Module._nodeModulePaths(__dirname);
m._compile(code, filename);
