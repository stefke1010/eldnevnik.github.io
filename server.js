const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = process.cwd();

function send(res, status, body, type) {
  res.writeHead(status, { "Content-Type": type || "text/plain; charset=utf-8" });
  res.end(body);
}

function handler(req, res) {
  try {
    const url = req.url || "/";
    const pathname = url.split("?")[0];

    if (pathname === "/health") {
      return send(res, 200, JSON.stringify({
        ok: true,
        root: ROOT,
        hasLogin: fs.existsSync(path.join(ROOT, "login", "index.html")),
        time: new Date().toISOString()
      }), "application/json");
    }

    if (pathname === "/" || pathname === "/login") {
      const p = path.join(ROOT, "login", "index.html");
      if (fs.existsSync(p)) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return fs.createReadStream(p).pipe(res);
      }
      return send(res, 404, "login missing, root=" + ROOT);
    }

    // static fallback
    const safe = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, "");
    const file = path.join(ROOT, safe);
    if (file.startsWith(ROOT) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      const ext = path.extname(file).toLowerCase();
      const types = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon" };
      res.writeHead(200, { "Content-Type": (types[ext] || "application/octet-stream") + "; charset=utf-8" });
      return fs.createReadStream(file).pipe(res);
    }

    if (pathname.startsWith("/api")) {
      return send(res, 503, JSON.stringify({ error: "Emergency minimal server — API soon" }), "application/json");
    }

    send(res, 404, "Not found: " + pathname + " root=" + ROOT);
  } catch (err) {
    console.error(err);
    send(res, 500, "Internal error: " + String(err && err.message));
  }
}

// Vercel serverless expects exported app or default handler
module.exports = handler;
