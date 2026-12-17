const express = require("express");
const path = require("path");
const fs = require("fs");

const app = express();

app.get("/health", (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.get(["/", "/login"], (req, res) => {
  const loginPath = path.join(__dirname, "login", "index.html");
  if (fs.existsSync(loginPath)) return res.sendFile(loginPath);
  res.type("html").send("<h1>elDnevnik</h1><p>login/index.html missing</p>");
});

app.use(express.static(__dirname, { index: false }));

app.use((req, res) => {
  res.status(404).send("Not found: " + req.path);
});

module.exports = app;
