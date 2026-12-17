// Bootstrap: učitava server iz server-app-1.js + server-app-2.js (2FA patch)
const fs = require("fs");
const path = require("path");
const Module = require("module");

const filename = path.join(__dirname, "server-assembled.js");
const code =
  fs.readFileSync(path.join(__dirname, "server-app-1.js"), "utf8") +
  fs.readFileSync(path.join(__dirname, "server-app-2.js"), "utf8");

const m = new Module(filename, module);
m.filename = filename;
m.paths = Module._nodeModulePaths(__dirname);
m._compile(code, filename);
