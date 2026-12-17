const express = require("express");
const path = require("path");
const fs = require("fs");

const app = express();
const root = process.cwd();

// Vercel: /login -> /api?__path=login  (vidi vercel.json)
app.use((req, res, next) => {
  const qp = req.query && req.query.__path;
  if (typeof qp === "string") {
    const restored = "/" + qp.replace(/^\/+/, "");
    req.url = restored + (req.url.includes("?") ? "" : "");
    // Express path re-eval happens via url
    Object.defineProperty(req, "path", { get: () => restored.split("?")[0] || "/", configurable: true });
  }
  next();
});

function sendFileRel(res, rel) {
  const full = path.join(root, rel);
  if (fs.existsSync(full)) {
    res.sendFile(full);
    return true;
  }
  return false;
}

app.get(["/health", "/api/health"], (req, res) => {
  res.json({ ok: true, time: new Date().toISOString(), path: req.path, url: req.url, query: req.query });
});

const pages = {
  "/": "login/index.html",
  "/login": "login/index.html",
  "/home": "home/index.html",
  "/profile": "profile/index.html",
  "/settings": "settings/index.html",
  "/gradebook": "gradebook/index.html",
  "/dnevnik": "workbook/index.html",
  "/support": "support/index.html"
};

app.get(Object.keys(pages), (req, res) => {
  const file = pages[req.path] || pages["/" + (req.query.__path || "")];
  if (file && sendFileRel(res, file)) return;
  // try __path mapping
  const p = "/" + String(req.query.__path || "").replace(/^\/+/, "");
  if (pages[p] && sendFileRel(res, pages[p])) return;
  if (sendFileRel(res, "login/index.html")) return;
  res.status(404).send("Page missing");
});

// Also handle when path stays /api
app.get("/api", (req, res) => {
  const p = "/" + String(req.query.__path || "login").replace(/^\/+/, "");
  const file = pages[p] || pages["/login"];
  if (file && sendFileRel(res, file)) return;
  res.status(404).json({ error: "not found", path: p, query: req.query });
});

app.use(express.static(root, { index: false }));

app.use((req, res) => {
  if (req.method === "GET") {
    if (sendFileRel(res, "login/index.html")) return;
  }
  res.status(404).type("text").send("Not found: path=" + req.path + " url=" + req.url + " q=" + JSON.stringify(req.query));
});

module.exports = app;
