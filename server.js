require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

let supabase = null;
if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
  supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
} else {
  console.error("WARN: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
}
if (SESSION_SECRET.length < 32) {
  console.error("WARN: SESSION_SECRET missing or too short");
}

function signToken(userId) {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: Date.now() + SESSION_TTL_MS })).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET || "fallback-dev-secret-not-for-prod-use!!").update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const secret = SESSION_SECRET || "fallback-dev-secret-not-for-prod-use!!";
  const expected = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  try {
    const a = Buffer.from(sig || "");
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data.uid || !data.exp || data.exp < Date.now()) return null;
    return data.uid;
  } catch (_) {
    return null;
  }
}

function normalizeHash(hash) {
  if (typeof hash === "string" && hash.startsWith("$2y$")) return "$2a$" + hash.slice(4);
  return hash;
}

async function loadPermissions(userId) {
  if (!supabase) return { permissions: [], error: "no supabase" };
  try {
    const { data, error } = await supabase
      .from("staff_assignments")
      .select("school_id, class_id, subject_id, staff_role, is_homeroom_teacher, schools(name), classes(name, school_year_id, school_years(name)), subjects(name)")
      .eq("user_id", userId);
    if (error) {
      // fallback simpler select
      const r2 = await supabase.from("staff_assignments").select("*").eq("user_id", userId);
      if (r2.error) return { permissions: [], error: r2.error.message };
      return { permissions: r2.data || [], error: null };
    }
    const permissions = (data || []).map((row) => ({
      school_id: row.school_id,
      school_name: row.schools?.name,
      class_id: row.class_id,
      class_name: row.classes?.name,
      school_year_id: row.classes?.school_year_id,
      school_year: row.classes?.school_years?.name,
      subject_id: row.subject_id,
      subject_name: row.subjects?.name,
      staff_role: row.staff_role,
      is_homeroom_teacher: row.is_homeroom_teacher
    }));
    return { permissions, error: null };
  } catch (e) {
    return { permissions: [], error: e.message };
  }
}

async function requireUser(req, res, next) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const uid = verifyToken(token);
  if (!uid) return res.status(401).json({ error: "Сесија је истекла." });
  if (!supabase) return res.status(503).json({ error: "База није доступна." });
  const { data: user, error } = await supabase
    .from("profiles")
    .select("id, username, full_name, role, avatar_url, is_active")
    .eq("id", uid)
    .maybeSingle();
  if (error || !user || !user.is_active) return res.status(401).json({ error: "Неауторизован приступ." });
  req.user = user;
  next();
}

// Express 4 async error wrapper
for (const method of ["get", "post", "put", "patch", "delete"]) {
  const original = app[method].bind(app);
  app[method] = (routePath, ...handlers) => {
    if (!handlers.length) return original(routePath);
    return original(
      routePath,
      ...handlers.map((fn) =>
        typeof fn === "function" && fn.length < 4
          ? (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
          : fn
      )
    );
  };
}

try { app.use(require("compression")({ threshold: 512 })); } catch (_) {}

app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});

const allowedOrigins = new Set([
  "https://eldnevnik.mojbg.rs",
  "https://app.eldnevnik.mojns.rs",
  "https://eldnevnik1-smihajlovix1-8761.vercel.app",
  "https://idp.licni.site",
  ...(process.env.CORS_ORIGINS || "").split(",").map((x) => x.trim()).filter(Boolean)
]);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, true); // allow during recovery
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Client-Secret"],
  maxAge: 600
}));
app.use(express.json({ limit: "1mb", strict: true }));

const BLOCKED_ROOT_FILES = new Set(["server.js", "package.json", "package-lock.json", "readme.md"]);
app.use((req, res, next) => {
  let decoded = req.path;
  try { decoded = decodeURIComponent(req.path); } catch (_) {}
  const segments = decoded.split("/").filter(Boolean);
  const hidden = segments.some((s) => s.startsWith(".") || s.toLowerCase() === "node_modules");
  const blockedRoot = segments.length === 1 && BLOCKED_ROOT_FILES.has(segments[0].toLowerCase());
  if (hidden || blockedRoot) return res.status(404).end();
  next();
});

const STATIC_OPTIONS = {
  index: false,
  redirect: false,
  dotfiles: "ignore",
  etag: true,
  setHeaders(res, filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if ([".jpg", ".jpeg", ".png", ".webp", ".ico", ".svg", ".woff2"].includes(ext)) {
      res.setHeader("Cache-Control", "public, max-age=604800, immutable");
    } else {
      res.setHeader("Cache-Control", "no-cache");
    }
  }
};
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
app.get(["/workbook", "/workbook/"], (req, res) => {
  const qs = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
  res.redirect("/dnevnik" + qs);
});

const pages = {
  "/login": [path.join("login", "index.html"), "login.html"],
  "/home": [path.join("home", "index.html"), "home.html"],
  "/profile": [path.join("profile", "index.html"), "profile.html"],
  "/settings": [path.join("settings", "index.html"), "settings.html"],
  "/gradebook": [path.join("gradebook", "index.html"), "gradebook.html"],
  "/gradebook/group-entry/grades": [path.join("gradebook", "group-entry", "grades", "index.html")],
  "/gradebook/group-entry/absences": [path.join("gradebook", "group-entry", "absences", "index.html")],
  "/group-entries/select": [path.join("group-entries", "select", "index.html")],
  "/group-entries/activities": [path.join("group-entries", "activities", "index.html")],
  "/group-entries/behavior-notes": [path.join("group-entries", "behavior-notes", "index.html")],
  "/gradebook/student": [path.join("gradebook", "student", "index.html"), "student.html"],
  "/student": [path.join("gradebook", "student", "index.html"), "student.html"],
  "/dnevnik": [path.join("workbook", "index.html"), "workbook.html"],
  "/dnevnik/novi.cas": [path.join("workbook", "novi-cas", "index.html")],
  "/support": [path.join("support", "index.html"), "support.html"],
  "/reports": [path.join("reports", "index.html")],
  "/certificates": [path.join("certificates", "index.html")],
  "/control-table": [path.join("control-table", "index.html")],
  "/assesments/view": [path.join("assesments", "view", "index.html")],
  "/assesments/new": [path.join("assesments", "new", "index.html")],
  "/assesments/entry": [path.join("assesments", "entry", "index.html")]
};

for (const [routePath, candidates] of Object.entries(pages)) {
  app.get(routePath, (req, res) => {
    res.sendFile(resolveHtmlPage(candidates));
  });
}

const studentTabRoutes = new Set(["grades", "absences", "behavior", "contacts", "subjects", "achievement"]);
app.get(["/student/:tab", "/gradebook/student/:tab"], (req, res, next) => {
  if (!studentTabRoutes.has(String(req.params.tab || "").toLowerCase())) return next();
  res.sendFile(resolveHtmlPage(path.join("gradebook", "student", "index.html")));
});

// LOGIN
app.post("/api/login", async (req, res) => {
  try {
    if (!supabase) return res.status(503).json({ error: "Сервер није повезан са базом." });
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!username || !password) {
      return res.status(400).json({ error: "Унесите корисничко име и лозинку." });
    }

    const { data: user, error } = await supabase
      .from("profiles")
      .select("id, username, full_name, role, avatar_url, is_active, password_hash")
      .eq("username", username)
      .maybeSingle();

    if (error || !user || !user.is_active || !user.password_hash) {
      return res.status(401).json({ error: "Погрешно корисничко име или лозинка." });
    }

    const ok = await bcrypt.compare(password, normalizeHash(user.password_hash));
    if (!ok) return res.status(401).json({ error: "Погрешно корисничко име или лозинка." });

    // 2FA check (tolerant if columns missing)
    try {
      const { data: totpRow } = await supabase
        .from("profiles")
        .select("totp_enabled, totp_secret")
        .eq("id", user.id)
        .maybeSingle();
      if (totpRow && totpRow.totp_enabled && totpRow.totp_secret) {
        const { createTempTokenHelpers } = require("./totp");
        const { signTemp2faToken } = createTempTokenHelpers(SESSION_SECRET || "fallback-dev-secret-not-for-prod-use!!");
        return res.json({ requires2fa: true, tempToken: signTemp2faToken(user.id) });
      }
    } catch (_) { /* columns may not exist yet */ }

    const { permissions } = await loadPermissions(user.id);
    const { password_hash, ...safeUser } = user;
    return res.json({ user: safeUser, permissions, token: signToken(user.id) });
  } catch (err) {
    console.error("Login error:", err);
    return res.status(500).json({ error: "Грешка на серверу при пријави." });
  }
});

// 2FA routes if module available
try {
  const { register2fa } = require("./routes-2fa");
  const { generateTotpSecret, verifyTotp, createTempTokenHelpers } = require("./totp");
  const { signTemp2faToken, verifyTemp2faToken } = createTempTokenHelpers(SESSION_SECRET || "fallback-dev-secret-not-for-prod-use!!");
  register2fa(app, {
    supabase,
    requireUser,
    authRateLimit: () => (req, res, next) => next(),
    loadPermissions,
    attachGender: async (u) => u,
    signToken,
    normalizeHash,
    signTemp2faToken,
    verifyTemp2faToken,
    generateTotpSecret,
    verifyTotp
  });
} catch (e) {
  console.warn("2FA routes not loaded:", e.message);
  app.get("/api/settings/2fa", requireUser, (req, res) => {
    res.json({ enabled: false, available: false });
  });
}

app.get("/api/profile", requireUser, async (req, res) => {
  return res.json({ user: req.user });
});

app.use("/api", (req, res) => {
  res.status(503).json({
    error: "Овај API endpoint још није враћен на emergency серверу. Вратите пун server.js из git историје."
  });
});

app.use((err, req, res, next) => {
  console.error("Unhandled:", err);
  if (res.headersSent) return;
  res.status(500).json({ error: "Грешка на серверу." });
});

if (require.main === module) {
  app.listen(PORT, () => console.log("elDnevnik emergency server on", PORT));
}

module.exports = app;
