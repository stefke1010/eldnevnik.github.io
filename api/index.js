const http = require("http");
const fs = require("fs");
const path = require("path");

// Project root: one level up from /api
const ROOT = path.join(__dirname, "..");

module.exports = (req, res) => {
  try {
    const url = req.url || "/";
    const pathname = String(url).split("?")[0];

    if (pathname === "/health" || pathname === "/api/health") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({
        ok: true,
        root: ROOT,
        hasLogin: fs.existsSync(path.join(ROOT, "login", "index.html")),
        time: new Date().toISOString()
      }));
    }

    if (pathname === "/" || pathname === "/login") {
      const p = path.join(ROOT, "login", "index.html");
      if (fs.existsSync(p)) {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        return fs.createReadStream(p).pipe(res);
      }
      res.statusCode = 404;
      return res.end("login missing root=" + ROOT);
    }

    // Static files
    const safe = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, "");
    const file = path.join(ROOT, safe);
    if (file.startsWith(ROOT) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      const ext = path.extname(file).toLowerCase();
      const types = {
        ".html": "text/html; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".ico": "image/x-icon",
        ".svg": "image/svg+xml",
        ".webp": "image/webp"
      };
      res.statusCode = 200;
      res.setHeader("Content-Type", types[ext] || "application/octet-stream");
      return fs.createReadStream(file).pipe(res);
    }

    if (pathname.startsWith("/api")) {
      res.statusCode = 503;
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({
        error: "Emergency server. Password login i SSO uskoro."
      }));
    }

    res.statusCode = 404;
    res.end("Not found: " + pathname);
  } catch (err) {
    console.error(err);
    res.statusCode = 500;
    res.end("Internal: " + String(err && err.message));
  }
};
