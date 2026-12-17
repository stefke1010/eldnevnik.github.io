const express = require("express");
const path = require("path");
const fs = require("fs");

const app = express();

app.get("/health", (req, res) => {
  res.json({ ok: true, time: new Date().toISOString(), entry: "api/index.js" });
});

app.get(["/", "/login"], (req, res) => {
  const loginPath = path.join(process.cwd(), "login", "index.html");
  if (fs.existsSync(loginPath)) return res.sendFile(loginPath);
  res.type("html").send("<h1>elDnevnik recovery</h1><p>login page missing on disk</p>");
});

app.use(express.static(process.cwd(), { index: false }));

app.use((req, res) => {
  res.status(404).type("text").send("Not found: " + req.path);
});

module.exports = app;
