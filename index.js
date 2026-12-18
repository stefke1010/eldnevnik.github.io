const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const VERSION = "emergency-v2";
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const IDP_URL = (process.env.IDP_URL || "https://idp.licni.site").replace(/\/+$/, "");
const IDP_CLIENT_ID = process.env.IDP_CLIENT_ID || "eldnevnik";

function resolveRoot() {
  const candidates = [
    process.cwd(),
    __dirname,
    path.join(__dirname, ".."),
    path.join(process.cwd(), "..")
  ];
  for (const r of candidates) {
    try {
      if (fs.existsSync(path.join(r, "login", "index.html")) || fs.existsSync(path.join(r, "package.json"))) {
        return r;
      }
    } catch (_) {}
  }
  return process.cwd();
}
const ROOT = resolveRoot();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".webp": "image/webp"
};

const PAGES = {
  "/": "login/index.html",
  "/login": "login/index.html",
  "/logout": "login/index.html",
  "/home": "home/index.html",
  "/profile": "profile/index.html",
  "/settings": "settings/index.html",
  "/gradebook": "gradebook/index.html",
  "/dnevnik": "workbook/index.html",
  "/support": "support/index.html",
  "/auth/callback": "auth/callback/index.html"
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(body);
}

function sendText(res, status, text) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.end(text);
}

function sendFile(res, rel) {
  const full = path.join(ROOT, rel);
  try {
    if (!full.startsWith(ROOT) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return false;
  } catch (_) { return false; }
  const ext = path.extname(full).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
  if ([".css", ".js"].includes(ext)) res.setHeader("Cache-Control", "no-cache");
  fs.createReadStream(full).pipe(res);
  return true;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
    });
    req.on("error", reject);
  });
}

function ssoRedirectUri(req) {
  if (process.env.IDP_REDIRECT_URI) return process.env.IDP_REDIRECT_URI;
  let proto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim();
  if (proto !== "http" && proto !== "https") proto = "https";
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  return `${proto}://${host}/auth/callback`;
}

module.exports = async function handler(req, res) {
  try {
    const url = req.url || "/";
    const pathname = String(url).split("?")[0];
    const method = (req.method || "GET").toUpperCase();

    if (pathname === "/health") {
      return sendJson(res, 200, {
        ok: true,
        version: VERSION,
        root: ROOT,
        hasLogin: fs.existsSync(path.join(ROOT, "login", "index.html")),
        hasLogo: fs.existsSync(path.join(ROOT, "logo-header.png")),
        time: new Date().toISOString()
      });
    }

    if (method === "GET" && pathname === "/api/sso/start") {
      if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
        return sendJson(res, 503, { error: "SESSION_SECRET nije podešen na serveru." });
      }
      const state = crypto.randomBytes(16).toString("base64url");
      const sig = crypto.createHmac("sha256", SESSION_SECRET).update(state).digest("base64url");
      const ssoUrl =
        `${IDP_URL}/authorize?client_id=${encodeURIComponent(IDP_CLIENT_ID)}` +
        `&redirect_uri=${encodeURIComponent(ssoRedirectUri(req))}` +
        `&state=${encodeURIComponent(state + "." + sig)}`;
      return sendJson(res, 200, { url: ssoUrl });
    }

    if (method === "POST" && pathname === "/api/login") {
      try {
        const body = await readBody(req);
        const { createClient } = require("@supabase/supabase-js");
        const bcrypt = require("bcryptjs");
        const supabaseUrl = process.env.SUPABASE_URL || "";
        const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
        if (!supabaseUrl || !key) return sendJson(res, 503, { error: "Baza nije konfigurisana." });
        if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
          return sendJson(res, 503, { error: "SESSION_SECRET nije podešen." });
        }
        const supabase = createClient(supabaseUrl, key);
        const username = String(body.username || "").trim();
        const password = String(body.password || "");
        if (!username || !password) {
          return sendJson(res, 400, { error: "Unesite korisničko ime i lozinku." });
        }
        const { data: user, error } = await supabase
          .from("profiles")
          .select("id, username, full_name, role, avatar_url, is_active, password_hash")
          .eq("username", username)
          .maybeSingle();
        if (error || !user || !user.is_active || !user.password_hash) {
          return sendJson(res, 401, { error: "Pogrešno korisničko ime ili lozinka." });
        }
        let hash = user.password_hash;
        if (hash.startsWith("$2y$")) hash = "$2a$" + hash.slice(4);
        const ok = await bcrypt.compare(password, hash);
        if (!ok) return sendJson(res, 401, { error: "Pogrešno korisničko ime ili lozinka." });
        let permissions = [];
        try {
          const { data: perms } = await supabase.from("staff_assignments").select("*").eq("user_id", user.id);
          permissions = perms || [];
        } catch (_) {}
        const payload = Buffer.from(
          JSON.stringify({ uid: user.id, exp: Date.now() + 12 * 60 * 60 * 1000 })
        ).toString("base64url");
        const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
        const token = `${payload}.${sig}`;
        const { password_hash, ...safeUser } = user;
        return sendJson(res, 200, { user: safeUser, permissions, token });
      } catch (err) {
        console.error(err);
        return sendJson(res, 500, { error: "Greška na serveru." });
      }
    }

    if (method === "GET" && pathname === "/api/settings/2fa") {
      return sendJson(res, 200, { enabled: false, available: false });
    }

    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return sendJson(res, 503, {
        error: "Ovaj API endpoint još nije na emergency serveru. Password login i SSO start rade.",
        version: VERSION
      });
    }

    if (method === "GET" && PAGES[pathname]) {
      if (sendFile(res, PAGES[pathname])) return;
      return sendText(res, 404, "Missing page: " + pathname + " root=" + ROOT + " version=" + VERSION);
    }

    if (method === "GET") {
      const safe = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, "");
      if (sendFile(res, safe.replace(/^\//, ""))) return;
    }

    return sendText(res, 404, "Not found: " + pathname + " version=" + VERSION);
  } catch (err) {
    console.error(err);
    return sendText(res, 500, "Internal: " + String(err && err.message));
  }
};
