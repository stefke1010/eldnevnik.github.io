const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();

const ROOT_CANDIDATES = [
  process.cwd(),
  __dirname,
  path.join(__dirname, ".."),
  path.join(process.cwd(), "..")
];
function resolveRoot() {
  for (const root of ROOT_CANDIDATES) {
    try {
      if (fs.existsSync(path.join(root, "package.json")) || fs.existsSync(path.join(root, "login", "index.html"))) {
        return root;
      }
    } catch (_) {}
  }
  return process.cwd();
}
const ROOT = resolveRoot();
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const IDP_URL = (process.env.IDP_URL || "https://idp.licni.site").replace(/\/+$/, "");
const IDP_CLIENT_ID = process.env.IDP_CLIENT_ID || "eldnevnik";

function sendIfExists(res, relPath) {
  const full = path.join(ROOT, relPath);
  if (fs.existsSync(full) && fs.statSync(full).isFile()) {
    res.sendFile(full);
    return true;
  }
  return false;
}

function ssoRedirectUri(req) {
  if (process.env.IDP_REDIRECT_URI) return process.env.IDP_REDIRECT_URI;
  let proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
  if (proto !== "http" && proto !== "https") proto = "https";
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  return `${proto}://${host}/auth/callback`;
}

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    root: ROOT,
    hasLogin: fs.existsSync(path.join(ROOT, "login", "index.html")),
    hasApiJs: fs.existsSync(path.join(ROOT, "api.js")),
    hasLoginCss: fs.existsSync(path.join(ROOT, "login", "login.css")),
    hasLogo: fs.existsSync(path.join(ROOT, "logo-header.png")),
    time: new Date().toISOString()
  });
});

const pages = {
  "/": ["login/index.html"],
  "/login": ["login/index.html"],
  "/logout": ["login/index.html"],
  "/home": ["home/index.html"],
  "/profile": ["profile/index.html"],
  "/settings": ["settings/index.html"],
  "/gradebook": ["gradebook/index.html"],
  "/dnevnik": ["workbook/index.html"],
  "/support": ["support/index.html"],
  "/auth/callback": ["auth/callback/index.html"]
};

for (const [route, files] of Object.entries(pages)) {
  app.get(route, (req, res) => {
    for (const f of files) {
      if (sendIfExists(res, f)) return;
    }
    res.status(404).type("text").send("Missing page: " + route + " root=" + ROOT);
  });
}

app.get(["/favicon.ico", "/login/favicon.ico"], (req, res) => {
  if (sendIfExists(res, "favicon.ico")) return;
  if (sendIfExists(res, "logo-header.png")) return;
  if (sendIfExists(res, "google.png")) return;
  res.status(204).end();
});

// Explicit logo (često 404 zbog redosleda ruta)
app.get("/logo-header.png", (req, res) => {
  if (sendIfExists(res, "logo-header.png")) return;
  res.status(404).end();
});

app.use(express.static(ROOT, {
  index: false,
  fallthrough: true,
  setHeaders(res, filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if ([".css", ".js"].includes(ext)) res.setHeader("Cache-Control", "no-cache");
    else if ([".jpg", ".jpeg", ".png", ".webp", ".ico", ".svg"].includes(ext)) {
      res.setHeader("Cache-Control", "public, max-age=86400");
    }
  }
}));

app.get(["/api.js", "/common.js", "/layout.js"], (req, res) => {
  const name = req.path.replace(/^\//, "");
  if (sendIfExists(res, name)) return;
  res.status(404).type("text").send("Missing " + name + " in " + ROOT);
});

app.get("/login/login.css", (req, res) => {
  if (sendIfExists(res, "login/login.css")) return;
  res.status(404).type("text").send("Missing login.css");
});

// SSO start — vraća URL ka idp.licni.site
app.get("/api/sso/start", (req, res) => {
  try {
    if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
      return res.status(503).json({ error: "SESSION_SECRET nije podešen na serveru." });
    }
    const state = crypto.randomBytes(16).toString("base64url");
    const sig = crypto.createHmac("sha256", SESSION_SECRET).update(state).digest("base64url");
    const url =
      `${IDP_URL}/authorize?client_id=${encodeURIComponent(IDP_CLIENT_ID)}` +
      `&redirect_uri=${encodeURIComponent(ssoRedirectUri(req))}` +
      `&state=${encodeURIComponent(state + "." + sig)}`;
    return res.json({ url });
  } catch (err) {
    console.error("SSO start error:", err);
    return res.status(500).json({ error: "SSO trenutno nije dostupan." });
  }
});

// Password login
app.post("/api/login", async (req, res) => {
  try {
    const { createClient } = require("@supabase/supabase-js");
    const bcrypt = require("bcryptjs");
    const url = process.env.SUPABASE_URL || "";
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    if (!url || !key) return res.status(503).json({ error: "Baza nije konfigurisana." });
    if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
      return res.status(503).json({ error: "SESSION_SECRET nije podešen." });
    }

    const supabase = createClient(url, key);
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!username || !password) {
      return res.status(400).json({ error: "Unesite korisničko ime i lozinku." });
    }

    const { data: user, error } = await supabase
      .from("profiles")
      .select("id, username, full_name, role, avatar_url, is_active, password_hash")
      .eq("username", username)
      .maybeSingle();

    if (error || !user || !user.is_active || !user.password_hash) {
      return res.status(401).json({ error: "Pogrešno korisničko ime ili lozinka." });
    }

    let hash = user.password_hash;
    if (hash.startsWith("$2y$")) hash = "$2a$" + hash.slice(4);
    const ok = await bcrypt.compare(password, hash);
    if (!ok) return res.status(401).json({ error: "Pogrešno korisničko ime ili lozinka." });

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
    return res.json({ user: safeUser, permissions, token });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Greška na serveru." });
  }
});

app.get("/api/settings/2fa", (req, res) => {
  res.json({ enabled: false, available: false });
});

app.use("/api", (req, res) => {
  res.status(503).json({
    error: "Ovaj API endpoint još nije na emergency serveru. Password login i SSO start rade."
  });
});

app.use((req, res) => {
  res.status(404).type("text").send("Not found: " + req.path + " root=" + ROOT);
});

module.exports = app;
