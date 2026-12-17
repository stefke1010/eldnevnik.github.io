const express = require("express");
const path = require("path");
const fs = require("fs");

const app = express();
const root = process.cwd();

// Vercel rewrite šalje sve na /api — vrati originalnu putanju ako postoji
app.use((req, res, next) => {
  const original =
    req.headers["x-forwarded-uri"] ||
    req.headers["x-invoke-path"] ||
    req.headers["x-vercel-forwarded-for"] ||
    "";
  // Ako je request rewrite-ovan na /api, pokušaj da pročitaš original iz URL query ili headera
  if (req.path === "/api" || req.path === "/api/") {
    // Vercel ponekad ostavi original u req.url kao /api bez ostatka — koristi referer fallback ne;
    // umesto toga: mountujemo handlere i na /api/* i na /*
  }
  next();
});

function sendLogin(res) {
  const loginPath = path.join(root, "login", "index.html");
  if (fs.existsSync(loginPath)) return res.sendFile(loginPath);
  return res.type("html").send("<h1>elDnevnik</h1><p>login/index.html missing</p>");
}

function sendHtml(res, rel) {
  const full = path.join(root, rel);
  if (fs.existsSync(full)) return res.sendFile(full);
  return null;
}

// Health
app.get(["/health", "/api/health", "/api"], (req, res) => {
  if (req.path === "/api" && (req.headers.accept || "").includes("text/html")) {
    return sendLogin(res);
  }
  res.json({
    ok: true,
    time: new Date().toISOString(),
    path: req.path,
    url: req.url,
    headers: {
      "x-forwarded-uri": req.headers["x-forwarded-uri"] || null,
      "x-invoke-path": req.headers["x-invoke-path"] || null,
      "x-vercel-id": req.headers["x-vercel-id"] || null
    }
  });
});

// HTML pages — i sa /api prefiksom (zbog rewrite) i bez
const pageMap = {
  "/": "login/index.html",
  "/login": "login/index.html",
  "/home": "home/index.html",
  "/profile": "profile/index.html",
  "/settings": "settings/index.html",
  "/gradebook": "gradebook/index.html",
  "/dnevnik": "workbook/index.html",
  "/support": "support/index.html"
};

for (const [route, file] of Object.entries(pageMap)) {
  const handler = (req, res) => {
    const full = path.join(root, file);
    if (fs.existsSync(full)) return res.sendFile(full);
    return res.status(404).send("Missing " + file);
  };
  app.get(route, handler);
  app.get("/api" + route, handler);
  if (route !== "/") app.get("/api" + route + "/", handler);
}

// Static assets
app.use(express.static(root, { index: false }));
app.use("/api", express.static(root, { index: false }));

app.use((req, res) => {
  // fallback: try login for unknown GET
  if (req.method === "GET" && (req.headers.accept || "").includes("text/html")) {
    return sendLogin(res);
  }
  res.status(404).type("text").send("Not found: " + req.path + " url=" + req.url);
});

module.exports = app;
