// Bootstrap: sklapa server-app.b64 iz delova, dekompresuje i pokreće server (2FA)
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const Module = require("module");

const parts = ["server-app.b64.part0", "server-app.b64.part1", "server-app.b64.part2"]
  .map((name) => fs.readFileSync(path.join(__dirname, name), "utf8").trim())
  .join("");
const code = zlib.inflateSync(Buffer.from(parts, "base64")).toString("utf8");
const filename = path.join(__dirname, "server-assembled.js");
const m = new Module(filename, module);
m.filename = filename;
m.paths = Module._nodeModulePaths(__dirname);
m._compile(code, filename);
