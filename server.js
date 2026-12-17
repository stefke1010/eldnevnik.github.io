require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { createClient } = require("@supabase/supabase-js");

// TEMPORARY minimal server while full restore is in progress
const app = express();
const PORT = process.env.PORT || 3000;

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing Supabase env");
  process.exit(1);
}

const SESSION_SECRET = process.env.SESSION_SECRET || "";
if (SESSION_SECRET.length < 32) {
  console.error("Missing SESSION_SECRET");
  process.exit(1);
}

app.disable("x-powered-by");
app.use(cors({ origin: true }));
app.use(express.json({ limit: "1mb" }));

const STATIC_OPTIONS = { index: false, redirect: false, etag: true };
app.use(express.static(__dirname, STATIC_OPTIONS));

app.get(["/favicon.ico", "/login/favicon.ico"], (req, res) => {
  const candidates = [
    path.join(__dirname, "favicon.ico"),
    path.join(__dirname, "google.png")
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (found) return res.sendFile(found);
  return res.status(204).end();
});

function resolveHtmlPage(pageCandidates) {
  const list = Array.isArray(pageCandidates) ? pageCandidates : [pageCandidates];
  for (const relPath of list) {
    const inRoot = path.join(__dirname, relPath);
    if (fs.existsSync(inRoot)) return inRoot;
  }
  return path.join(__dirname, list[0]);
}

app.get("/", (req, res) => res.redirect("/login"));
app.get("/logout", (req, res) => res.redirect("/login"));

const pages = {
  "/login": [path.join("login", "index.html"), "login.html"],
  "/home": [path.join("home", "index.html"), "home.html"],
  "/profile": [path.join("profile", "index.html"), "profile.html"],
  "/settings": [path.join("settings", "index.html"), "settings.html"],
  "/gradebook": [path.join("gradebook", "index.html"), "gradebook.html"],
  "/dnevnik": [path.join("workbook", "index.html"), "workbook.html"],
  "/support": [path.join("support", "index.html"), "support.html"]
};

for (const [routePath, candidates] of Object.entries(pages)) {
  app.get(routePath, (req, res) => {
    res.sendFile(resolveHtmlPage(candidates));
  });
}

// Minimal login - password only, no 2FA yet (full API restored next)
app.post("/api/login", async (req, res) => {
  try {
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!username || !password) return res.status(400).json({ error: "Unesite korisničko ime i lozinku." });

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

    const payload = Buffer.from(JSON.stringify({ uid: user.id, exp: Date.now() + 12 * 60 * 60 * 1000 })).toString("base64url");
    const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
    const token = `${payload}.${sig}`;

    const { password_hash, ...safeUser } = user;
    return res.json({ user: safeUser, permissions: [], token });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Greška na serveru." });
  }
});

app.get("/api/settings/2fa", (req, res) => {
  res.json({ enabled: false, available: false });
});

app.use("/api", (req, res) => res.status(503).json({ error: "API se privremeno obnavlja. Pokušajte za par minuta." }));

if (require.main === module) {
  app.listen(PORT, () => console.log("temp server", PORT));
}
module.exports = app;
