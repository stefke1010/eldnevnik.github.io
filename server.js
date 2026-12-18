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

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Nedostaju SUPABASE_URL ili SUPABASE_SERVICE_ROLE_KEY u .env fajlu!");
  process.exit(1);
}

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// ============================================================================
// SESIJE (potpisani tokeni) — umesto slepog poverenja u "x-user-id" zaglavlje
// ============================================================================
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 sati
// SESSION_SECRET MORA da bude zasebna, nasumična tajna (min. 32 znaka) u okruženju (Vercel env).
// Ranije se izvodila iz service-role ključa, pa je ko ima taj ključ mogao da falsifikuje sesije.
const SESSION_SECRET = process.env.SESSION_SECRET || "";
if (SESSION_SECRET.length < 32) {
  console.error("Nedostaje SESSION_SECRET (najmanje 32 znaka) u okruženju! Generiši: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"");
  process.exit(1);
}

const totp = require("./totp");
const { register2fa, maybeRequire2fa } = require("./routes-2fa");
const { signTemp2faToken, verifyTemp2faToken } = totp.createTempTokenHelpers(SESSION_SECRET);


function signToken(userId) {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: Date.now() + SESSION_TTL_MS })).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(sig || "");
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data.uid || !data.exp || data.exp < Date.now()) return null;
    return data.uid;
  } catch (_) {
    return null;
  }
}

// ============================================================================
// OSNOVNI MIDDLEWARE
// ============================================================================

// Express 4 ne hvata greške iz async handlera — bez ovoga server pada na prvoj grešci iz baze.
for (const method of ["get", "post", "put", "patch", "delete"]) {
  const original = app[method].bind(app);
  app[method] = (routePath, ...handlers) => {
    if (!handlers.length) return original(routePath); // app.get("setting")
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

// Gzip/Brotli-light kompresija odgovora (HTML, JS, CSS, JSON) — 5-10x manje podataka preko mreže.
try {
  app.use(require("compression")({ threshold: 512 }));
} catch (_) {
  console.warn("Paket 'compression' nije instaliran — pokreni: npm install");
}

// Security headers and bounded request parsing.
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  res.setHeader("Cache-Control", "no-store");
  next();
});

// CORS is intentionally limited to the app and the trusted identity provider.
// Set additional trusted origins as a comma-separated Vercel environment variable.
const allowedOrigins = new Set([
  "https://eldnevnik.mojbg.rs",
  "https://eldnevnik1-smihajlovix1-8761.vercel.app",
  "https://idp.licni.site",
  ...(process.env.CORS_ORIGINS || "").split(",").map((x) => x.trim()).filter(Boolean)
]);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(new Error("CORS origin not allowed"));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Client-Secret"],
  maxAge: 600
}));
app.use(express.json({ limit: "1mb", strict: true }));

// Lightweight per-instance throttling for authentication endpoints.
// Vercel serverless instances do not share this memory; use an edge/WAF limit
// for a globally enforced limit in production.
const authAttempts = new Map();
function authRateLimit({ windowMs = 15 * 60 * 1000, max = 10 } = {}) {
  return (req, res, next) => {
    const key = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").split(",")[0].trim();
    const now = Date.now();
    let entry = authAttempts.get(key);
    if (!entry || entry.resetAt <= now) entry = { count: 0, resetAt: now + windowMs };
    entry.count += 1;
    authAttempts.set(key, entry);
    if (authAttempts.size > 5000) {
      for (const [k, v] of authAttempts) if (v.resetAt <= now) authAttempts.delete(k);
    }
    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, max - entry.count)));
    if (entry.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ error: "Превише покушаја. Покушајте поново касније." });
    }
    next();
  };
}

// ============================================================================
// KEŠ U MEMORIJI (kratkotrajan) — izbegava ponovljene upite ka Supabase-u
// ============================================================================
function makeCache(ttlMs, maxEntries = 2000) {
  const store = new Map();
  return {
    get(key) {
      const hit = store.get(key);
      if (!hit) return undefined;
      if (hit.exp < Date.now()) { store.delete(key); return undefined; }
      return hit.value;
    },
    set(key, value) {
      if (store.size >= maxEntries) store.delete(store.keys().next().value);
      store.set(key, { value, exp: Date.now() + ttlMs });
      return value;
    },
    delete(key) { store.delete(key); },
    clear() { store.clear(); },
    // Deli istovremene identične upite (jedan poziv ka bazi za sve koji čekaju)
    async wrap(key, loader) {
      const cached = this.get(key);
      if (cached !== undefined) return cached;
      const pendingKey = "pending:" + key;
      if (store.has(pendingKey)) return store.get(pendingKey).value;
      const promise = Promise.resolve().then(loader).then(
        (v) => { store.delete(pendingKey); this.set(key, v); return v; },
        (e) => { store.delete(pendingKey); throw e; }
      );
      store.set(pendingKey, { value: promise, exp: Date.now() + 30000 });
      return promise;
    }
  };
}

const profileCache = makeCache(30 * 1000);
const accessCache = makeCache(30 * 1000, 5000);
const permissionsCache = makeCache(60 * 1000);
const overviewCache = makeCache(60 * 1000, 50);
const studentClassCache = makeCache(5 * 60 * 1000, 20000);
const classStudentsCache = makeCache(15 * 1000, 500);
const subjectRulesCache = makeCache(15 * 1000, 1000);
const genderCache = makeCache(60 * 1000, 2000);

// Pol: "female" | "male" (prihvata i ženski/muški, Ж/М). Vraća null ako nije prepoznat.
function normalizeGender(value) {
  const v = String(value || "").trim().toLowerCase();
  if (["female", "f", "z", "ž", "zensko", "žensko", "женски", "женско", "ж"].includes(v)) return "female";
  if (["male", "m", "musko", "muško", "мушки", "мушко", "м"].includes(v)) return "male";
  return null;
}

// Dodaje pol korisniku u odgovoru (tolerantno: ako kolona ne postoji, jednostavno se preskače)
async function attachGender(user) {
  if (!user || !user.id) return user;
  const key = String(user.id);
  let gender = genderCache.get(key);
  if (gender === undefined) {
    const { data, error } = await supabase.from("profiles").select("gender").eq("id", user.id).maybeSingle();
    gender = !error && data ? (normalizeGender(data.gender) || null) : null;
    genderCache.set(key, gender);
  }
  return { ...user, gender };
}

// Dozvoli Google popup / postMessage komunikaciju
app.use((req, res, next) => {
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});

// BEZBEDNOST: ranije je express.static(__dirname) servirao ceo projekat, uključujući
// .env (Supabase service-role ključ!), server.js i package.json. Ovde se to blokira.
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

// Podrška i ako su HTML fajlovi u ./public ili direktno u root folderu projekta
const publicDir = path.join(__dirname, "public");
// Slike se keširaju dugo, CSS/JS kratko (uz stale-while-revalidate), HTML se uvek proverava (ETag -> 304).
const STATIC_OPTIONS = {
  index: false,
  redirect: false,
  dotfiles: "ignore",
  etag: true,
  setHeaders(res, filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if ([".jpg", ".jpeg", ".png", ".webp", ".ico", ".svg", ".woff2"].includes(ext)) {
      res.setHeader("Cache-Control", "public, max-age=604800, immutable");
    } else if ([".css", ".js"].includes(ext)) {
      res.setHeader("Cache-Control", "no-cache"); // uvek proveri ETag (304 ako nije menjan) — izmene se vide odmah posle deploy-a
    } else {
      res.setHeader("Cache-Control", "no-cache");
    }
  }
};
if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir, STATIC_OPTIONS));
}
app.use(express.static(__dirname, STATIC_OPTIONS));

// Sprečava 404 na /favicon.ico i /login/favicon.ico
app.get(["/favicon.ico", "/login/favicon.ico"], (req, res) => {
  const candidates = [
    path.join(__dirname, "favicon.ico"),
    path.join(__dirname, "public", "favicon.ico"),
    path.join(__dirname, "google.png"),
    path.join(__dirname, "public", "google.png")
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (found) return res.sendFile(found);
  return res.status(204).end();
});

function resolveHtmlPage(pageCandidates) {
  const list = Array.isArray(pageCandidates) ? pageCandidates : [pageCandidates];
  for (const relPath of list) {
    const inPublic = path.join(__dirname, "public", relPath);
    if (fs.existsSync(inPublic)) return inPublic;
    const inRoot = path.join(__dirname, relPath);
    if (fs.existsSync(inRoot)) return inRoot;
  }
  return path.join(__dirname, list[0]);
}

// ============================================================================
// ČISTE HTML RUTE (rade i sa i bez završnog "/")
// ============================================================================
app.get("/", (req, res) => res.redirect("/login"));
app.get("/logout", (req, res) => res.redirect("/login"));
// Stari naziv rute -> novi (/dnevnik)
app.get(["/workbook", "/workbook/"], (req, res) => {
  const qs = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
  res.redirect("/dnevnik" + qs);
});

const pages = {
  "/404": [path.join("404", "index.html")],
  "/login": [path.join("login", "index.html"), "login.html"],
  "/home": [path.join("home", "index.html"), "home.html"],
  "/profile": [path.join("profile", "index.html"), "profile.html"],
  "/settings": [path.join("settings", "index.html"), "settings.html"],
  "/gradebook": [path.join("gradebook", "index.html"), "gradebook.html"],
  "/gradebook/group-entry/grades": [path.join("gradebook", "group-entry", "grades", "index.html")],
  "/gradebook/group-entry/absences": [path.join("gradebook", "group-entry", "absences", "index.html")],
  "/behavior/grades/new": [path.join("behavior", "form.html")],
  "/behavior/grades/edit": [path.join("behavior", "form.html")],
  "/behavior/note/new": [path.join("behavior", "form.html")],
  "/behavior/note/edit": [path.join("behavior", "form.html")],
  "/behavior/measure/new": [path.join("behavior", "form.html")],
  "/behavior/measure/edit": [path.join("behavior", "form.html")],
  "/group-entries/select": [path.join("group-entries", "select", "index.html")],
  "/group-entries/activities": [path.join("group-entries", "activities", "index.html")],
  "/group-entries/behavior-notes": [path.join("group-entries", "behavior-notes", "index.html")],
  "/gradebook/student": [path.join("gradebook", "student", "index.html"), "student.html"],
  "/student": [path.join("gradebook", "student", "index.html"), "student.html", path.join("student", "index.html")],
  "/dnevnik": [path.join("workbook", "index.html"), "workbook.html"],
  "/dnevnik/novi.cas": [path.join("workbook", "novi-cas", "index.html"), "novi-cas.html"],
  "/support": [path.join("support", "index.html"), "support.html"],
  "/reports": [path.join("reports", "index.html"), "reports.html"],
  "/certificates": [path.join("certificates", "index.html")],
  "/control-table": [path.join("control-table", "index.html")],
  "/assesments/view": [path.join("assesments", "view", "index.html")],
  "/assesments/new": [path.join("assesments", "new", "index.html")],
  "/assesments/entry": [path.join("assesments", "entry", "index.html")]
};

const studentTabRoutes = new Set(["grades", "absences", "behavior", "contacts", "subjects", "achievement"]);
app.get(["/student/:tab", "/gradebook/student/:tab"], (req, res, next) => {
  if (!studentTabRoutes.has(String(req.params.tab || "").toLowerCase())) return next();
  res.sendFile(resolveHtmlPage(path.join("gradebook", "student", "index.html")));
});

app.get("/assesments/:assessmentId/grades/entry", (req, res) => {
  res.sendFile(resolveHtmlPage(path.join("assesments", "entry", "index.html")));
});

for (const [routePath, candidates] of Object.entries(pages)) {
  app.get(routePath, (req, res) => {
    res.sendFile(resolveHtmlPage(candidates));
  });
}

// ============================================================================
// POMOĆNE FUNKCIJE ZA PROVERU DOZVOLA
// ============================================================================

const todayIso = () => new Date().toISOString().slice(0, 10);

async function getUserProfile(userId) {
  if (!userId) return null;
  return profileCache.wrap("u:" + userId, async () => {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, username, full_name, role, avatar_url, is_active, created_at, updated_at")
      .eq("id", userId)
      .maybeSingle();

    if (error || !data || !data.is_active) return null;
    return data;
  });
}

// Pun pristup (čitanje svega): администратор и директор.
function isGlobalAdmin(user) {
  return Boolean(user && (user.role === "АДМИНИСТРАТОР" || user.role === "ДИРЕКТОР"));
}

// Administrativne delatnosti (dodavanje korisnika, učenika, profilnih slika...) — SAMO администратор.
function isAdmin(user) {
  return Boolean(user && user.role === "АДМИНИСТРАТОР");
}

function requireAdmin(req, res, next) {
  if (!isAdmin(req.user)) {
    return res.status(403).json({ error: "Ову радњу може да обави само администратор." });
  }
  next();
}

async function canTeachSubject(user, classId, subjectId) {
  if (!user || !classId || !subjectId) return false;
  if (isGlobalAdmin(user)) return true;

  return accessCache.wrap(`t:${user.id}:${classId}:${subjectId}`, async () => {
    const { data } = await supabase
      .from("teacher_assignments")
      .select("id")
      .eq("teacher_id", user.id)
      .eq("class_id", classId)
      .eq("subject_id", subjectId)
      .eq("is_active", true)
      .limit(1);

    return Boolean(data && data.length);
  });
}

async function isHomeroomTeacher(user, classId) {
  if (!user || !classId) return false;
  if (isGlobalAdmin(user)) return true;
  return isClassHomeroomOnly(user, classId);
}

// Прави старешина одељења (без аутоматског "све смем" за администратора/директора)
async function isClassHomeroomOnly(user, classId) {
  if (!user || !classId) return false;
  return accessCache.wrap(`h:${user.id}:${classId}`, async () => {
    const { data } = await supabase
      .from("classes")
      .select("id")
      .eq("id", classId)
      .eq("homeroom_teacher_id", user.id)
      .maybeSingle();

    return Boolean(data);
  });
}

// Korisnik sme da vidi odeljenje ako ga predaje ili mu je razredni starešina.
async function canAccessClass(user, classId) {
  if (!user || !classId) return false;
  if (isGlobalAdmin(user)) return true;

  return accessCache.wrap(`c:${user.id}:${classId}`, async () => {
    // Oba upita istovremeno (ranije su išli jedan za drugim)
    const [permRes, homeroom] = await Promise.all([
      supabase
        .from("v_teacher_permissions")
        .select("class_id")
        .eq("teacher_id", user.id)
        .eq("class_id", classId)
        .limit(1),
      isHomeroomTeacher(user, classId)
    ]);
    return Boolean((permRes.data && permRes.data.length) || homeroom);
  });
}

async function getStudentClassId(studentId) {
  if (!studentId) return null;
  const cached = studentClassCache.get(String(studentId));
  if (cached) return cached;
  const { data } = await supabase
    .from("students")
    .select("class_id")
    .eq("id", studentId)
    .maybeSingle();

  const classId = data ? data.class_id : null;
  if (classId) studentClassCache.set(String(studentId), classId);
  return classId;
}

async function loadPermissions(userId) {
  const cached = permissionsCache.get(userId);
  if (cached) return { permissions: cached, error: null };
  const { data, error } = await supabase
    .from("v_teacher_permissions")
    .select("*")
    .eq("teacher_id", userId);
  if (!error) permissionsCache.set(userId, data || []);
  return { permissions: data || [], error };
}

// Posle admin izmena (novi korisnik, dodele...) briše sve keševe prava/pregleda.
function invalidateAccessCaches() {
  accessCache.clear();
  permissionsCache.clear();
  overviewCache.clear();
  profileCache.clear();
}

async function requireUser(req, res, next) {
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const userId = verifyToken(token);
  const user = await getUserProfile(userId);
  if (!user) {
    return res.status(401).json({ error: "Нисте пријављени или је сесија истекла." });
  }
  req.user = user;
  next();
}

function normalizeHash(hash) {
  const value = String(hash || "");
  return value.startsWith("$2y$") ? "$2b$" + value.slice(4) : value;
}

register2fa(app, {
  supabase,
  requireUser,
  authRateLimit,
  loadPermissions,
  attachGender,
  signToken,
  normalizeHash,
  signTemp2faToken,
  verifyTemp2faToken,
  generateTotpSecret: totp.generateTotpSecret,
  verifyTotp: totp.verifyTotp
});


// ============================================================================
// 1. PRIJAVA, PROFIL I PODEŠAVANJA
// ============================================================================

app.post("/api/login", authRateLimit({ max: 8 }), async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");

    if (!username || !password) {
      return res.status(400).json({ error: "Унесите корисничко име и лозинку." });
    }

    const { data: user, error } = await supabase
      .from("profiles")
      .select("id, username, password_hash, full_name, role, avatar_url, is_active")
      .eq("username", username)
      .maybeSingle();

    // Налог без лозинке (нпр. само Google) не сме да пустимо у bcrypt.compare
    if (error || !user || !user.password_hash) {
      return res.status(401).json({ error: "Погрешно корисничко име или лозинка." });
    }

    if (!user.is_active) {
      return res.status(403).json({ error: "Ваш налог је деактивиран." });
    }

    const isValid = await bcrypt.compare(password, normalizeHash(user.password_hash));
    if (!isValid) {
      return res.status(401).json({ error: "Погрешно корисничко име или лозинка." });
    }

    if (await maybeRequire2fa(user, res, { supabase, signTemp2faToken })) return;

    const { permissions, error: permError } = await loadPermissions(user.id);
    if (permError) {
      return res.status(500).json({ error: "Грешка при учитавању дозвола." });
    }

    const { password_hash, ...safeUser } = user;
    return res.json({ user: await attachGender(safeUser), permissions, token: signToken(user.id) });
  } catch (err) {
    console.error("Login error:", err);
    return res.status(500).json({ error: "Грешка на серверу при пријави." });
  }
});

// Google prijava
app.post("/api/login/google", authRateLimit({ max: 10 }), async (req, res) => {
  try {
    const idToken = String(req.body.id_token || "").trim();
    if (!idToken) {
      return res.status(400).json({ error: "Недостаје Google токен." });
    }

    const googleRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
    );
    const payload = await googleRes.json().catch(() => ({}));

    if (!googleRes.ok || !payload.email) {
      return res.status(401).json({ error: "Неисправан Google токен." });
    }

    // Ranije je provera važila samo ako je GOOGLE_CLIENT_ID podešen — sada je obavezna.
    if (!process.env.GOOGLE_CLIENT_ID) {
      console.error("GOOGLE_CLIENT_ID nije podešen u .env — Google prijava je isključena.");
      return res.status(500).json({ error: "Google пријава није подешена на серверу." });
    }
    if (payload.aud !== process.env.GOOGLE_CLIENT_ID) {
      return res.status(401).json({ error: "Токен није намењен овој апликацији." });
    }

    if (payload.email_verified !== "true" && payload.email_verified !== true) {
      return res.status(401).json({ error: "Google имејл није верификован." });
    }

    const email = String(payload.email).trim().toLowerCase();

    const { data: user, error } = await supabase
      .from("profiles")
      .select("id, username, full_name, role, avatar_url, is_active, email")
      .ilike("email", email.replace(/[%_]/g, (c) => "\\" + c))
      .maybeSingle();

    if (error || !user) {
      return res.status(401).json({
        error: "Не постоји налог са овим Google имејлом. Обратите се администратору."
      });
    }

    if (!user.is_active) {
      return res.status(403).json({ error: "Ваш налог је деактивиран." });
    }

    const { permissions, error: permError } = await loadPermissions(user.id);
    if (permError) {
      return res.status(500).json({ error: "Грешка при учитавању дозвола." });
    }

    return res.json({ user: await attachGender(user), permissions, token: signToken(user.id) });
  } catch (err) {
    console.error("Google login error:", err);
    return res.status(500).json({ error: "Грешка на серверу при Google пријави." });
  }
});


// ===== Пријава путем idp.licni.site (SSO) =====
const IDP_URL = (process.env.IDP_URL || "https://idp.licni.site").replace(/\/+$/, "");
const IDP_CLIENT_ID = process.env.IDP_CLIENT_ID || "eldnevnik";

function ssoRedirectUri(req) {
  if (process.env.IDP_REDIRECT_URI) return process.env.IDP_REDIRECT_URI;
  // Prefer https behind proxy (Vercel/Cloudflare) to match IDP redirect_uris
  let proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
  if (proto !== "http" && proto !== "https") proto = "https";
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  return `${proto}://${host}/auth/callback`;
}

app.get("/api/sso/start", (req, res) => {
  const state = crypto.randomBytes(16).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(state).digest("base64url");
  const url = `${IDP_URL}/authorize?client_id=${encodeURIComponent(IDP_CLIENT_ID)}` +
    `&redirect_uri=${encodeURIComponent(ssoRedirectUri(req))}&state=${encodeURIComponent(state + "." + sig)}`;
  res.json({ url });
});

app.post("/api/login/sso", authRateLimit({ max: 10 }), async (req, res) => {
  try {
    const code = String(req.body.code || "").trim();
    const [st, sig] = String(req.body.state || "").split(".");
    const expected = st ? crypto.createHmac("sha256", SESSION_SECRET).update(st).digest("base64url") : "";
    if (!code || !sig || sig.length !== expected.length ||
        !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return res.status(400).json({ error: "Неисправан захтев за пријаву." });
    }
    if (!process.env.IDP_CLIENT_SECRET) {
      return res.status(500).json({ error: "IDP_CLIENT_SECRET није подешен на серверу." });
    }
    const idpRes = await fetch(`${IDP_URL}/api/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code, client_id: IDP_CLIENT_ID, client_secret: process.env.IDP_CLIENT_SECRET,
        redirect_uri: ssoRedirectUri(req)
      })
    });
    const identity = await idpRes.json().catch(() => ({}));
    if (!idpRes.ok || !identity.jmbg || !identity.email) {
      return res.status(401).json({ error: identity.error || "Идентификација није успела." });
    }
    const user = await findProfileByIdentity(identity.jmbg, identity.email);
    if (!user) return res.status(401).json({ error: "Подаци се не поклапају ни са једним корисником." });
    if (!user.is_active) return res.status(403).json({ error: "Ваш налог је деактивиран." });
    const { permissions, error: permError } = await loadPermissions(user.id);
    if (permError) return res.status(500).json({ error: "Грешка при учитавању дозвола." });
    return res.json({ user: await attachGender(user), permissions, token: signToken(user.id) });
  } catch (err) {
    console.error("SSO login error:", err);
    return res.status(500).json({ error: "Грешка на серверу при пријави." });
  }
});

// IdP позива ово (server-to-server) да провери да ли идентитет постоји у elDnevnik-у
app.post("/api/sso/check", authRateLimit({ windowMs: 60 * 1000, max: 60 }), async (req, res) => {
  const secret = String(req.headers["x-client-secret"] || "");
  const real = process.env.IDP_CLIENT_SECRET || "";
  if (!real || secret.length !== real.length || !crypto.timingSafeEqual(Buffer.from(secret), Buffer.from(real))) {
    return res.status(401).json({ error: "Неовлашћено." });
  }
  const user = await findProfileByIdentity(String(req.body.jmbg || ""), String(req.body.email || ""));
  res.json({ match: !!(user && user.is_active) });
});

async function findProfileByIdentity(jmbg, email) {
  // JMBG može biti unet sa razmacima/crticama, a email sa velikim slovima
  // ili slučajnim razmacima. Normalizujemo obe strane pre poređenja.
  const normalizeJmbg = (value) => String(value || "").replace(/\D/g, "");
  const normalizeEmail = (value) => String(value || "").trim().toLowerCase();

  const wantedJmbg = normalizeJmbg(jmbg);
  const wantedEmail = normalizeEmail(email);
  if (!/^\d{13}$/.test(wantedJmbg) || !wantedEmail) return null;

  // Tražimo po email-u kao kandidatu, pa strogo proveravamo oba polja u JS-u.
  // Wildcardi omogućavaju i slučajne razmake oko email adrese u bazi.
  const escapedEmail = wantedEmail.replace(/[\\%_]/g, (c) => "\\" + c);
  const { data, error } = await supabase
    .from("profiles")
    .select("id, username, full_name, role, avatar_url, is_active, email, jmbg")
    .ilike("email", "%" + escapedEmail + "%")
    .limit(50);

  if (error) {
    console.error("SSO identity lookup failed:", error.code || "", error.message || "");
    throw new Error("Провера идентитета у бази није успела.");
  }

  return (data || []).find((profile) =>
    normalizeJmbg(profile.jmbg) === wantedJmbg &&
    normalizeEmail(profile.email) === wantedEmail
  ) || null;
}

app.get("/auth/callback", (req, res) => res.sendFile(path.join(__dirname, "auth", "callback", "index.html")));

app.get("/api/profile", requireUser, async (req, res) => {
  const { permissions, error } = await loadPermissions(req.user.id);
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ user: await attachGender(req.user), permissions });
});

app.patch("/api/profile", requireUser, async (req, res) => {
  const fullName = req.body.full_name !== undefined ? String(req.body.full_name).trim() : req.user.full_name;
  const avatarUrl = req.body.avatar_url !== undefined ? req.body.avatar_url : req.user.avatar_url;

  if (!fullName) {
    return res.status(400).json({ error: "Име и презиме не смеју бити празни." });
  }
  if (avatarUrl && String(avatarUrl).length > 2_000_000) {
    return res.status(400).json({ error: "Слика је превелика." });
  }

  const { data, error } = await supabase
    .from("profiles")
    .update({ full_name: fullName, avatar_url: avatarUrl })
    .eq("id", req.user.id)
    .select("id, username, full_name, role, avatar_url, is_active, updated_at")
    .single();

  if (error) return res.status(400).json({ error: error.message });
  profileCache.delete("u:" + req.user.id);
  return res.json({ user: data });
});

app.patch("/api/settings/password", requireUser, async (req, res) => {
  const { current_password, new_password } = req.body;
  if (!current_password || !new_password || String(new_password).length < 10 || String(new_password).length > 128) {
    return res.status(400).json({ error: "Унесите тренутну лозинку и нову лозинку (10–128 карактера)." });
  }

  const { data: fullUser, error } = await supabase
    .from("profiles")
    .select("id, password_hash")
    .eq("id", req.user.id)
    .single();

  if (error || !fullUser || !fullUser.password_hash) {
    return res.status(404).json({ error: "Корисник није пронађен или нема локалну лозинку." });
  }

  const ok = await bcrypt.compare(String(current_password), normalizeHash(fullUser.password_hash));
  if (!ok) {
    return res.status(401).json({ error: "Тренутна лозинка није исправна." });
  }

  const newHash = await bcrypt.hash(String(new_password), 10);
  const { error: updateErr } = await supabase
    .from("profiles")
    .update({ password_hash: newHash })
    .eq("id", req.user.id);

  if (updateErr) return res.status(500).json({ error: updateErr.message });
  return res.json({ success: true, message: "Лозинка је успешно промењена." });
});

// ============================================================================
// 2. GRADEBOOK (ŠKOLE, ŠKOLSKE GODINE, ODELJENJA, PREDMETI, UČENICI)
// ============================================================================

app.get("/api/gradebook/overview", requireUser, async (req, res) => {
  const { permissions, error } = await loadPermissions(req.user.id);
  if (error) return res.status(500).json({ error: error.message });

  if (isGlobalAdmin(req.user)) {
    // Svi korisnici sa punim pristupom dele isti pregled (škole/odeljenja/predmeti) — keširan 60s
    const shared = await overviewCache.wrap("all", async () => {
      const [schoolsRes, yearsRes, classesRes, subjectsRes] = await Promise.all([
        supabase.from("schools").select("*").order("name"),
        supabase.from("school_years").select("*").order("label", { ascending: false }),
        supabase.from("classes").select("*").order("name"),
        supabase.from("subjects").select("*").order("name")
      ]);
      return {
        schools: schoolsRes.data || [],
        school_years: yearsRes.data || [],
        classes: classesRes.data || [],
        subjects: subjectsRes.data || []
      };
    });
    return res.json({ permissions, ...shared });
  }

  return res.json({ permissions });
});


// Списак корисника за административну табелу.
app.get("/api/admin/users", requireUser, requireAdmin, async (req, res) => {
  const { data: profiles, error: profilesError } = await supabase
    .from("profiles")
    .select("id, username, full_name, role, is_active, created_at")
    .order("full_name", { ascending: true });
  if (profilesError) return res.status(500).json({ error: profilesError.message });

  const { data: assignments, error: assignmentsError } = await supabase
    .from("teacher_assignments")
    .select("teacher_id, school_id, class_id, subject_id, is_active");
  if (assignmentsError) return res.status(500).json({ error: assignmentsError.message });

  const rows = assignments || [];
  const schoolIds = [...new Set(rows.map(x => x.school_id).filter(Boolean))];
  const classIds = [...new Set(rows.map(x => x.class_id).filter(Boolean))];
  const subjectIds = [...new Set(rows.map(x => x.subject_id).filter(Boolean))];
  const [schoolsRes, classesRes, subjectsRes] = await Promise.all([
    schoolIds.length ? supabase.from("schools").select("id,name").in("id", schoolIds) : Promise.resolve({ data: [] }),
    classIds.length ? supabase.from("classes").select("id,name,homeroom_teacher_id").in("id", classIds) : Promise.resolve({ data: [] }),
    subjectIds.length ? supabase.from("subjects").select("id,name").in("id", subjectIds) : Promise.resolve({ data: [] })
  ]);
  if (schoolsRes.error || classesRes.error || subjectsRes.error) {
    return res.status(500).json({ error: "Не могу да учитам доделе корисника." });
  }
  const byId = list => new Map((list || []).map(x => [String(x.id), x]));
  const schools = byId(schoolsRes.data), classes = byId(classesRes.data), subjects = byId(subjectsRes.data);
  const users = (profiles || []).map(profile => ({
    ...profile,
    assignments: rows.filter(x => String(x.teacher_id) === String(profile.id)).map(x => ({
      school_name: schools.get(String(x.school_id))?.name || "—",
      class_name: classes.get(String(x.class_id))?.name || "—",
      subject_name: subjects.get(String(x.subject_id))?.name || "—",
      is_homeroom_teacher: String(classes.get(String(x.class_id))?.homeroom_teacher_id || "") === String(profile.id),
      is_active: x.is_active !== false
    }))
  }));
  return res.json({ users });
});

// Администратор креира локални налог и доделе наставника у једном току.
app.post("/api/admin/users", requireUser, requireAdmin, async (req, res) => {

  const fullName = String(req.body.full_name || "").trim();
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");
  const role = String(req.body.role || "НАСТАВНИК").trim().toUpperCase();
  const schoolId = String(req.body.school_id || "").trim();
  const userJmbg = String(req.body.jmbg || "").replace(/\s/g, "");
  const userEmail = String(req.body.email || "").trim().toLowerCase();
  const userGender = normalizeGender(req.body.gender);
  const assignments = Array.isArray(req.body.assignments) ? req.body.assignments : [];
  const homeroomClassId = req.body.homeroom_class_id ? String(req.body.homeroom_class_id) : null;
  const allowedRoles = new Set(["НАСТАВНИК", "АДМИНИСТРАТОР", "ДИРЕКТОР"]);

  if (!fullName || !username || !password || !schoolId || !assignments.length) {
    return res.status(400).json({ error: "Попуните име, корисничко име, лозинку, школу, одељења и предмете." });
  }
  if (!userGender) {
    return res.status(400).json({ error: "Изаберите пол корисника (женски или мушки)." });
  }
  if (userJmbg && !/^\d{13}$/.test(userJmbg)) {
    return res.status(400).json({ error: "ЈМБГ мора имати тачно 13 цифара." });
  }
  if (userEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userEmail)) {
    return res.status(400).json({ error: "Имејл адреса није исправна." });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: "Почетна лозинка мора имати најмање 4 карактера." });
  }
  if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(username)) {
    return res.status(400).json({ error: "Корисничко име мора имати 3–40 слова, бројева или знакова . _ -" });
  }
  if (!allowedRoles.has(role)) {
    return res.status(400).json({ error: "Изабрана улога није дозвољена." });
  }

  const { data: existing, error: existingError } = await supabase
    .from("profiles").select("id").eq("username", username).maybeSingle();
  if (existingError) return res.status(500).json({ error: "Провера корисничког имена није успела." });
  if (existing) return res.status(409).json({ error: "Корисничко име већ постоји." });

  const cleanAssignments = [];
  for (const item of assignments) {
    const classId = String(item.class_id || "");
    const subjectIds = Array.isArray(item.subject_ids) ? [...new Set(item.subject_ids.map(String))] : [];
    if (!classId || !subjectIds.length) continue;

    const { data: classRow, error: classError } = await supabase
      .from("classes").select("id, school_id, school_year_id").eq("id", classId).maybeSingle();
    if (classError || !classRow || String(classRow.school_id) !== schoolId) {
      return res.status(400).json({ error: "Једно од одељења не припада изабраној школи." });
    }
    if (!classRow.school_year_id) {
      return res.status(400).json({ error: "Изабрано одељење нема додељену школску годину. Прво подесите школску годину за одељење." });
    }

    const { data: subjectRows, error: subjectError } = await supabase
      .from("subjects").select("id, class_id, school_id").in("id", subjectIds);
    if (subjectError) return res.status(500).json({ error: "Не могу да проверим изабране предмете." });
    const validSubjectIds = (subjectRows || []).filter(subject =>
      String(subject.school_id) === schoolId &&
      (!subject.class_id || String(subject.class_id) === classId)
    ).map(subject => String(subject.id));
    if (validSubjectIds.length !== subjectIds.length) {
      return res.status(400).json({ error: "Неки од изабраних предмета не припадају том одељењу." });
    }
    cleanAssignments.push({
      class_id: classId,
      school_year_id: classRow.school_year_id,
      subject_ids: validSubjectIds
    });
  }

  if (!cleanAssignments.length) {
    return res.status(400).json({ error: "Додајте бар једну важећу доделу одељења и предмета." });
  }
  const allClassIds = [...new Set(cleanAssignments.map(item => item.class_id))];
  if (homeroomClassId && !allClassIds.includes(homeroomClassId)) {
    return res.status(400).json({ error: "Одељење за старешинство мора бити међу додељеним одељењима." });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const { data: createdUser, error: createError } = await supabase
    .from("profiles")
    .insert({
      username,
      full_name: fullName,
      role,
      password_hash: passwordHash,
      is_active: true,
      gender: userGender,
      ...(userJmbg ? { jmbg: userJmbg } : {}),
      ...(userEmail ? { email: userEmail } : {})
    })
    .select("id, username, full_name, role, is_active")
    .single();

  if (createError || !createdUser) {
    const hint = /gender/i.test(createError?.message || "") ? " (покрените SQL из supabase-migracija.sql — недостаје колона gender)" : "";
    return res.status(500).json({ error: (createError?.message || "Креирање корисника није успело.") + hint });
  }

   const { error: staffError } = await supabase
    .from("school_staff")
    .insert({
      school_id: schoolId,
      user_id: createdUser.id
    });

  if (staffError) {
    await supabase.from("profiles").delete().eq("id", createdUser.id);
    return res.status(500).json({
      error: "Корисник није сачуван јер није могао да се повеже са школом (school_staff): " + staffError.message
    });
  }

  const assignmentRows = cleanAssignments.flatMap(item => item.subject_ids.map(subjectId => ({
    teacher_id: createdUser.id,
    school_id: schoolId,
    school_year_id: item.school_year_id,
    class_id: item.class_id,
    subject_id: subjectId,
    is_active: true
  })));

  const { error: assignmentError } = await supabase.from("teacher_assignments").insert(assignmentRows);
  if (assignmentError) {
    await supabase.from("school_staff").delete().eq("user_id", createdUser.id).eq("school_id", schoolId);
    await supabase.from("profiles").delete().eq("id", createdUser.id);
    return res.status(500).json({
      error: "Корисник није сачуван јер доделе нису могле да се упишу. Проверите структуру табеле teacher_assignments: " + assignmentError.message
    });
  }

  if (homeroomClassId) {
    const { error: homeroomError } = await supabase
      .from("classes").update({ homeroom_teacher_id: createdUser.id }).eq("id", homeroomClassId);
    if (homeroomError) {
      await supabase.from("teacher_assignments").delete().eq("teacher_id", createdUser.id);
      await supabase.from("school_staff").delete().eq("user_id", createdUser.id).eq("school_id", schoolId);
      await supabase.from("profiles").delete().eq("id", createdUser.id);
      return res.status(500).json({ error: "Доделе су поништене јер старешинство није могло да се сачува: " + homeroomError.message });
    }
  }

  return res.status(201).json({ success: true, user: createdUser, assignments: assignmentRows.length });
});

// Pravila predmeta: ko je izuzet sa predmeta (excluded) i ko je dodat spolja (added).
// Tabela student_subjects (vidi supabase-migracija.sql). Ako ne postoji, filter se tiho preskače.
async function loadSubjectRules(subjectId) {
  return subjectRulesCache.wrap(String(subjectId), async () => {
    const [subjRes, rulesRes] = await Promise.all([
      supabase.from("subjects").select("id, class_id").eq("id", subjectId).maybeSingle(),
      supabase.from("student_subjects").select("student_id, mode").eq("subject_id", subjectId)
    ]);
    const rows = rulesRes.error ? [] : (rulesRes.data || []);
    return {
      classId: subjRes.data ? String(subjRes.data.class_id) : null,
      excluded: new Set(rows.filter((r) => r.mode === "excluded").map((r) => String(r.student_id))),
      added: rows.filter((r) => r.mode === "added").map((r) => String(r.student_id))
    };
  });
}

app.get("/api/classes/:classId/students", requireUser, async (req, res) => {
  const { classId } = req.params;
  const subjectId = String(req.query.subjectId || "").trim();
  if (!(await canAccessClass(req.user, classId))) {
    return res.status(403).json({ error: "Немате приступ овом одељењу." });
  }

  try {
    let students = await classStudentsCache.wrap(String(classId), async () => {
      const { data, error } = await supabase
        .from("students")
        .select("*")
        .eq("class_id", classId)
        .order("full_name", { ascending: true });
      if (error) throw error;
      return data || [];
    });

    // Filter po izabranom predmetu: izuzeti učenici se ne vide, a dodati (iz drugih odeljenja) se vide.
    if (subjectId) {
      const rules = await loadSubjectRules(subjectId);
      if (rules.classId && rules.classId === String(classId)) {
        if (rules.excluded.size) students = students.filter((st) => !rules.excluded.has(String(st.id)));
        const have = new Set(students.map((st) => String(st.id)));
        const missing = rules.added.filter((id) => !have.has(id));
        if (missing.length) {
          const { data: extra } = await supabase.from("students").select("*").in("id", missing);
          students = [...students, ...(extra || [])].sort((a, b) =>
            String(a.full_name || "").localeCompare(String(b.full_name || ""), "sr"));
        }
      }
    }
    return res.json({ students: students.map(withoutPrivateFields) });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get("/api/classes/:classId/subjects", requireUser, async (req, res) => {
  const { classId } = req.params;
  if (!(await canAccessClass(req.user, classId))) {
    return res.status(403).json({ error: "Немате приступ овом одељењу." });
  }

  // Наставник види само предмете које предаје у том одељењу; админ/директор све.
  if (!isGlobalAdmin(req.user)) {
    const { permissions } = await loadPermissions(req.user.id);
    const map = new Map();
    for (const p of permissions) {
      if (String(p.class_id) === String(classId) && p.subject_id && !map.has(p.subject_id)) {
        map.set(p.subject_id, { id: p.subject_id, name: p.subject_name, class_id: p.class_id, school_id: p.school_id });
      }
    }
    return res.json({ subjects: Array.from(map.values()).sort((a, b) => String(a.name).localeCompare(String(b.name), "sr")) });
  }

  const { data, error } = await supabase
    .from("subjects")
    .select("id, name, class_id, school_id, teacher_id")
    .eq("class_id", classId)
    .order("name", { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  return res.json({ subjects: data || [] });
});

// Uloga korisnika u odeljenju (koristi stranica učenika)
app.get("/api/classes/:classId/role", requireUser, async (req, res) => {
  const { classId } = req.params;
  const homeroom = await isHomeroomTeacher(req.user, classId);
  return res.json({ isHomeroomStaresina: homeroom, staresina: homeroom });
});

// ============================================================================
// 3. STUDENT (KOMPLETAN DOSIJE, OCENE, ZAKLJUČNE, AKTIVNOSTI, IZOSTANCI, VLADANJE)
// ============================================================================

async function requireStudentAccess(req, res, studentId) {
  const classId = await getStudentClassId(studentId);
  if (!classId) {
    res.status(404).json({ error: "Ученик није пронађен." });
    return null;
  }
  if (!(await canAccessClass(req.user, classId))) {
    res.status(403).json({ error: "Немате приступ овом ученику." });
    return null;
  }
  return classId;
}

app.get("/api/students/:studentId", requireUser, async (req, res) => {
  const { studentId } = req.params;
  if (!(await requireStudentAccess(req, res, studentId))) return;

  const { data, error } = await supabase.from("students").select("*").eq("id", studentId).maybeSingle();
  if (error || !data) return res.status(404).json({ error: "Ученик није пронађен." });
  // ЈМБГ и подаци о родитељима: само администратор, директор и одељенски старешина
  const canSeePrivate = isGlobalAdmin(req.user) || (await isClassHomeroomOnly(req.user, data.class_id));
  return res.json({ student: canSeePrivate ? data : withoutPrivateFields(data), can_edit_private: isAdmin(req.user) || (await isClassHomeroomOnly(req.user, data.class_id)) });
});

// Лични подаци ученика (ЈМБГ, родитељи) — не шаљу се у листама нити осталим наставницима
const PRIVATE_STUDENT_FIELDS = [
  "jmbg", "address",
  "parent1_name", "parent1_phone", "parent1_email",
  "parent2_name", "parent2_phone", "parent2_email"
];
function withoutPrivateFields(student) {
  const copy = { ...student };
  PRIVATE_STUDENT_FIELDS.forEach((f) => delete copy[f]);
  return copy;
}
function pickPrivateFields(body) {
  const out = {};
  for (const field of PRIVATE_STUDENT_FIELDS) {
    if (body[field] !== undefined) out[field] = String(body[field] || "").trim().slice(0, 200) || null;
  }
  return out;
}
function validateJmbg(jmbg) {
  return !jmbg || /^\d{13}$/.test(jmbg);
}

// Dodavanje učenika: администратор или одељенски старешина тог одељења.
app.post("/api/students", requireUser, async (req, res) => {
  const fullName = String(req.body.full_name || "").trim();
  const classId = req.body.class_id || req.body.class;
  const note = String(req.body.note || "").trim();

  if (!fullName || !classId) {
    return res.status(400).json({ error: "Унесите име ученика и одељење." });
  }
  // Ученика додаје администратор или одељенски старешина тог одељења
  if (!isAdmin(req.user) && !(await isClassHomeroomOnly(req.user, classId))) {
    return res.status(403).json({ error: "Ученика може да дода администратор или одељенски старешина овог одељења." });
  }

  const privateFields = pickPrivateFields(req.body);
  if (!validateJmbg(privateFields.jmbg)) {
    return res.status(400).json({ error: "ЈМБГ мора имати тачно 13 цифара." });
  }
  const studentGender = normalizeGender(req.body.gender);
  if (!studentGender) {
    return res.status(400).json({ error: "Изаберите пол ученика (женски или мушки)." });
  }

  const { data, error } = await supabase
    .from("students")
    .insert([{ full_name: fullName, class_id: classId, note, gender: studentGender, ...privateFields }])
    .select()
    .single();

  if (error) {
    const hint = /column|schema cache/i.test(error.message)
      ? " (покрените SQL из supabase-migracija.sql — недостају колоне за ЈМБГ/родитеље/пол)" : "";
    return res.status(400).json({ error: error.message + hint });
  }
  classStudentsCache.delete(String(classId));
  return res.status(201).json({ student: data });
});

// Измена личних података ученика: администратор или одељенски старешина тог одељења

// Brisanje učenika — SAMO administrator
app.delete("/api/students/:studentId", requireUser, requireAdmin, async (req, res) => {
  const { studentId } = req.params;
  const classId = await getStudentClassId(studentId);
  if (!classId) return res.status(404).json({ error: "Ученик није пронађен." });

  // Obriši povezane podatke (best-effort), pa učenika
  const tables = [
    "grades", "concluded_grades", "student_activities", "absences",
    "behavior_grades", "behavior_measures", "behavior_notes",
    "student_subjects", "student_states"
  ];
  for (const table of tables) {
    try {
      await supabase.from(table).delete().eq("student_id", studentId);
    } catch (e) {
      console.warn("delete related", table, e?.message || e);
    }
  }

  const { error } = await supabase.from("students").delete().eq("id", studentId);
  if (error) return res.status(400).json({ error: error.message });

  classStudentsCache.delete(String(classId));
  return res.json({ ok: true, class_id: classId });
});

app.patch("/api/students/:studentId", requireUser, async (req, res) => {
  const { studentId } = req.params;
  const classId = await getStudentClassId(studentId);
  if (!classId) return res.status(404).json({ error: "Ученик није пронађен." });
  if (!isAdmin(req.user) && !(await isClassHomeroomOnly(req.user, classId))) {
    return res.status(403).json({ error: "Податке ученика може да мења администратор или одељенски старешина." });
  }
  const update = pickPrivateFields(req.body);
  if (req.body.full_name !== undefined) {
    const name = String(req.body.full_name || "").trim();
    if (!name) return res.status(400).json({ error: "Име ученика не сме бити празно." });
    update.full_name = name;
  }
  if (!validateJmbg(update.jmbg)) return res.status(400).json({ error: "ЈМБГ мора имати тачно 13 цифара." });
  if (!Object.keys(update).length) return res.status(400).json({ error: "Нема података за измену." });

  const { data, error } = await supabase.from("students").update(update).eq("id", studentId).select().single();
  if (error) return res.status(400).json({ error: error.message });
  classStudentsCache.delete(String(classId));
  return res.json({ student: data });
});

// ----------------------------------------------------------------------------
// Profilna slika učenika (samo администратор).
// Slika se čuva u Supabase Storage bucket-u "student-avatars" (kreira se automatski);
// ako Storage nije dostupan, upisuje se kao mali data-URL direktno u students.avatar_url.
// Potrebna kolona: students.avatar_url (text) — vidi supabase-migracija.sql
// ----------------------------------------------------------------------------
const AVATAR_BUCKET = "student-avatars";
const AVATAR_MAX_BYTES = 700 * 1024;
let avatarBucketReady = null;

function ensureAvatarBucket() {
  if (!avatarBucketReady) {
    avatarBucketReady = (async () => {
      const { error } = await supabase.storage.createBucket(AVATAR_BUCKET, {
        public: true,
        fileSizeLimit: 1024 * 1024,
        allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"]
      });
      if (error && !/already exists|duplicate|exists/i.test(error.message || "")) throw error;
    })().catch((err) => { avatarBucketReady = null; throw err; });
  }
  return avatarBucketReady;
}

app.patch("/api/students/:studentId/avatar", requireUser, requireAdmin, async (req, res) => {
  const { studentId } = req.params;
  const classId = await getStudentClassId(studentId);
  if (!classId) return res.status(404).json({ error: "Ученик није пронађен." });

  let avatarUrl = null;
  if (!req.body.remove) {
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.image || ""));
    if (!match) return res.status(400).json({ error: "Изаберите исправну слику (JPG, PNG или WebP)." });
    const buffer = Buffer.from(match[2], "base64");
    if (!buffer.length || buffer.length > AVATAR_MAX_BYTES) {
      return res.status(400).json({ error: "Слика је превелика (највише ~700 KB након смањивања)." });
    }
    const ext = match[1] === "image/png" ? "png" : match[1] === "image/webp" ? "webp" : "jpg";

    try {
      await ensureAvatarBucket();
      const filePath = `${studentId}.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from(AVATAR_BUCKET)
        .upload(filePath, buffer, { contentType: match[1], upsert: true, cacheControl: "31536000" });
      if (uploadError) throw uploadError;
      const { data: pub } = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(filePath);
      avatarUrl = `${pub.publicUrl}?v=${Date.now()}`;
    } catch (err) {
      console.warn("Storage za avatare nije dostupan, koristi se data-URL:", err.message || err);
      avatarUrl = `data:${match[1]};base64,${match[2]}`;
    }
  }

  const { data, error } = await supabase
    .from("students")
    .update({ avatar_url: avatarUrl })
    .eq("id", studentId)
    .select()
    .single();

  if (error) {
    return res.status(400).json({
      error: "Чување слике није успело: " + error.message +
        " (проверите да ли у табели students постоји колона avatar_url — видите supabase-migracija.sql)"
    });
  }
  classStudentsCache.delete(String(classId));
  return res.json({ student: data });
});

// Stanje stranice učenika (JSON blok). Zahteva tabelu student_states — vidi SQL u uputstvu.
app.get("/api/students/:studentId/state", requireUser, async (req, res) => {
  const { studentId } = req.params;
  if (!(await requireStudentAccess(req, res, studentId))) return;

  const { data, error } = await supabase
    .from("student_states")
    .select("state, updated_at")
    .eq("student_id", studentId)
    .maybeSingle();

  if (error) {
    console.error("[student-state] GET:", error);
    return res.status(503).json({ error: "Учитавање стања ученика није успело: " + error.message });
  }
  // Prvi unos učenika: prazan objekat je validno početno stanje, ne greška.
  return res.json({
    state: data?.state && typeof data.state === "object" && !Array.isArray(data.state) ? data.state : {},
    updated_at: data?.updated_at || null
  });
});

app.put("/api/students/:studentId/state", requireUser, async (req, res) => {
  const { studentId } = req.params;
  if (!(await requireStudentAccess(req, res, studentId))) return;

  const state = req.body && req.body.state;
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    return res.status(400).json({ error: "Неисправно стање." });
  }

  try {
    const { error } = await supabase
      .from("student_states")
      .upsert([{
        student_id: String(studentId),
        state,
        updated_by: String(req.user.id),
        updated_at: new Date().toISOString()
      }], { onConflict: "student_id" })
      .abortSignal(AbortSignal.timeout(10000));

    if (error) {
      console.error("[student-state] PUT:", error);
      return res.status(503).json({ error: "Чување није успело: " + error.message });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error("[student-state] PUT exception:", error);
    return res.status(503).json({
      error: "Сервер није успео да сачува податке: " + (error?.message || "непозната грешка")
    });
  }
});

// ----------------------------------------------------------------------------
// PREDMETI UČENIKA: predmeti odeljenja + dodati - izuzeti. Menja администратор ili старешина.
// ----------------------------------------------------------------------------
async function canEditStudentSubjects(user, classId) {
  return isAdmin(user) || (await isClassHomeroomOnly(user, classId));
}

async function buildStudentSubjects(studentId, classId) {
  const [studentRes, classRes] = await Promise.all([
    supabase.from("students").select("id, class_id").eq("id", studentId).maybeSingle(),
    supabase.from("classes").select("id, name, school_id").eq("id", classId).maybeSingle()
  ]);
  const student = studentRes.data;
  const cls = classRes.data;
  const schoolId = cls ? cls.school_id : null;

  const [ownRes, rulesRes, schoolSubjRes, classesRes] = await Promise.all([
    supabase.from("subjects").select("id, name, class_id").eq("class_id", classId).order("name"),
    supabase.from("student_subjects").select("subject_id, mode").eq("student_id", studentId),
    schoolId ? supabase.from("subjects").select("id, name, class_id").eq("school_id", schoolId).order("name") : Promise.resolve({ data: [] }),
    schoolId ? supabase.from("classes").select("id, name").eq("school_id", schoolId) : Promise.resolve({ data: [] })
  ]);
  const tableMissing = Boolean(rulesRes.error);
  const rules = rulesRes.error ? [] : (rulesRes.data || []);
  const classNames = new Map((classesRes.data || []).map((c) => [String(c.id), c.name]));
  const excluded = new Set(rules.filter((r) => r.mode === "excluded").map((r) => String(r.subject_id)));
  const added = new Set(rules.filter((r) => r.mode === "added").map((r) => String(r.subject_id)));
  const withClass = (x) => ({ id: x.id, name: x.name, class_id: x.class_id, class_name: classNames.get(String(x.class_id)) || "" });

  const own = ownRes.data || [];
  const schoolSubjects = schoolSubjRes.data || [];
  const subjects = [
    ...own.filter((x) => !excluded.has(String(x.id))).map((x) => ({ ...withClass(x), source: "class" })),
    ...schoolSubjects.filter((x) => added.has(String(x.id))).map((x) => ({ ...withClass(x), source: "added" }))
  ];
  const available = [
    ...own.filter((x) => excluded.has(String(x.id))).map((x) => ({ ...withClass(x), restore: true })),
    ...schoolSubjects
      .filter((x) => String(x.class_id) !== String(classId) && !added.has(String(x.id)))
      .map(withClass)
  ];
  return { subjects, available, table_missing: tableMissing, student_class_id: student ? student.class_id : classId };
}

app.get("/api/students/:studentId/subjects", requireUser, async (req, res) => {
  const { studentId } = req.params;
  const classId = await requireStudentAccess(req, res, studentId);
  if (!classId) return;
  try {
    const data = await buildStudentSubjects(studentId, classId);
    return res.json({ ...data, can_edit: await canEditStudentSubjects(req.user, classId) });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post("/api/students/:studentId/subjects", requireUser, async (req, res) => {
  const { studentId } = req.params;
  const classId = await requireStudentAccess(req, res, studentId);
  if (!classId) return;
  if (!(await canEditStudentSubjects(req.user, classId))) {
    return res.status(403).json({ error: "Предмете ученика може да мења само администратор или одељенски старешина." });
  }
  const subjectId = String(req.body.subject_id || "").trim();
  if (!subjectId) return res.status(400).json({ error: "Изаберите предмет." });

  const { data: subject } = await supabase.from("subjects").select("id, class_id, school_id").eq("id", subjectId).maybeSingle();
  if (!subject) return res.status(404).json({ error: "Предмет није пронађен." });

  const homeClassPromise = supabase.from("classes").select("school_id").eq("id", classId).maybeSingle();
  const { data: homeClass } = await homeClassPromise;
  if (homeClass && subject.school_id && String(homeClass.school_id) !== String(subject.school_id)) {
    return res.status(400).json({ error: "Предмет мора припадати истој школи." });
  }

  try {
    if (String(subject.class_id) === String(classId)) {
      // Предмет свог одељења: само се уклања изузимање
      const { error } = await supabase.from("student_subjects").delete().eq("student_id", studentId).eq("subject_id", subjectId);
      if (error) throw error;
    } else {
      const { error } = await supabase.from("student_subjects").upsert(
        [{ student_id: studentId, subject_id: subjectId, mode: "added" }],
        { onConflict: "student_id,subject_id" }
      );
      if (error) throw error;
    }
    subjectRulesCache.clear();
    return res.status(201).json({ success: true });
  } catch (error) {
    return res.status(503).json({ error: "Чување није успело (да ли је покренута SQL миграција student_subjects?): " + error.message });
  }
});

app.delete("/api/students/:studentId/subjects/:subjectId", requireUser, async (req, res) => {
  const { studentId, subjectId } = req.params;
  const classId = await requireStudentAccess(req, res, studentId);
  if (!classId) return;
  if (!(await canEditStudentSubjects(req.user, classId))) {
    return res.status(403).json({ error: "Предмете ученика може да мења само администратор или одељенски старешина." });
  }
  const { data: subject } = await supabase.from("subjects").select("id, class_id").eq("id", subjectId).maybeSingle();
  if (!subject) return res.status(404).json({ error: "Предмет није пронађен." });

  try {
    if (String(subject.class_id) === String(classId)) {
      const { error } = await supabase.from("student_subjects").upsert(
        [{ student_id: studentId, subject_id: subjectId, mode: "excluded" }],
        { onConflict: "student_id,subject_id" }
      );
      if (error) throw error;
    } else {
      const { error } = await supabase.from("student_subjects").delete().eq("student_id", studentId).eq("subject_id", subjectId);
      if (error) throw error;
    }
    subjectRulesCache.clear();
    return res.json({ success: true });
  } catch (error) {
    return res.status(503).json({ error: "Чување није успело (да ли је покренута SQL миграција student_subjects?): " + error.message });
  }
});

// Доступна одељења за сведочанства: администратор добија сва, старешина само своја.
app.get("/api/certificates/classes", requireUser, async (req, res) => {
  try {
    let query = supabase.from("classes").select("id, name, school_id, school_year_id").order("name");
    if (!isAdmin(req.user)) query = query.eq("homeroom_teacher_id", req.user.id);
    const { data, error } = await query;
    if (error) return res.status(500).json({ error: "Одељења нису могла да се учитају: " + error.message });
    return res.json({ classes: data || [] });
  } catch (error) {
    console.error("Certificate classes error:", error);
    return res.status(500).json({ error: "Грешка при учитавању одељења." });
  }
});

// Подаци за израду сведочанства — искључиво закључне оцене другог полугодишта.
app.get("/api/certificates/student/:studentId", requireUser, async (req, res) => {
  const { studentId } = req.params;
  const classId = await requireStudentAccess(req, res, studentId);
  if (!classId) return;

  if (!isAdmin(req.user) && !(await isClassHomeroomOnly(req.user, classId))) {
    return res.status(403).json({ error: "Сведочанства може да припрема администратор или одељењски старешина." });
  }

  try {
    const [studentRes, classRes, subjectsData, gradesRes, stateRes] = await Promise.all([
      supabase.from("students").select("id, full_name, class_id, jmbg").eq("id", studentId).maybeSingle(),
      supabase.from("classes").select("*").eq("id", classId).maybeSingle(),
      buildStudentSubjects(studentId, classId),
      supabase.from("concluded_grades").select("subject_id, grade, period_key, concluded_date")
        .eq("student_id", studentId).eq("period_key", "sem2"),
      supabase.from("student_states").select("state").eq("student_id", studentId).maybeSingle()
    ]);

    if (studentRes.error || !studentRes.data) return res.status(404).json({ error: "Ученик није пронађен." });
    if (classRes.error || !classRes.data) return res.status(404).json({ error: "Одељење није пронађено." });
    if (gradesRes.error) return res.status(500).json({ error: "Закључне оцене нису могле да се учитају: " + gradesRes.error.message });
    if (stateRes.error) return res.status(500).json({ error: "Стање дневника није могло да се учита: " + stateRes.error.message });

    let school = null;
    if (classRes.data.school_id) {
      const { data } = await supabase.from("schools").select("*").eq("id", classRes.data.school_id).maybeSingle();
      school = data || null;
    }

    const subjects = subjectsData.subjects || [];
    const gradesBySubject = new Map((gradesRes.data || []).map(row => [String(row.subject_id), row]));
    // Старије закључне оцене су се чувале у JSON стању ученика по предмету.
    // Користимо их као резервни извор и мигрирамо у concluded_grades да би сведочанство
    // приказало и оцене закључене пре увођења директног уписа у ту табелу.
    const savedState = stateRes.data?.state && typeof stateRes.data.state === "object" ? stateRes.data.state : {};
    const bySubject = savedState.bySubject && typeof savedState.bySubject === "object" ? savedState.bySubject : {};
    const legacyConcluded = savedState.concluded && typeof savedState.concluded === "object" ? savedState.concluded : {};
    const legacyRows = [];
    for (const subject of subjects) {
      const subjectState = bySubject[String(subject.id)] || {};
      const concluded = subjectState.concluded || (!Object.keys(bySubject).length ? legacyConcluded : {});
      const item = concluded.sem2 || {};
      const grade = Number(item.grade);
      if (Number.isInteger(grade) && grade >= 1 && grade <= 5 && !gradesBySubject.has(String(subject.id))) {
        const row = {
          student_id: studentId,
          subject_id: subject.id,
          period_key: "sem2",
          grade: String(grade),
          concluded_date: item.date || todayIso(),
          note: item.note || ""
        };
        legacyRows.push(row);
        gradesBySubject.set(String(subject.id), row);
      }
    }
    if (legacyRows.length) {
      const { error: migrationError } = await supabase.from("concluded_grades")
        .upsert(legacyRows, { onConflict: "student_id,subject_id,period_key" });
      if (migrationError) console.error("Certificate concluded-grade migration error:", migrationError.message);
    }
    const rows = subjects.map(subject => {
      const saved = gradesBySubject.get(String(subject.id));
      const grade = saved ? Number(saved.grade) : null;
      return {
        subject_id: subject.id,
        subject_name: subject.name,
        grade: Number.isInteger(grade) && grade >= 1 && grade <= 5 ? grade : null,
        concluded_date: saved?.concluded_date || null,
        complete: Number.isInteger(grade) && grade >= 1 && grade <= 5
      };
    });

    return res.json({
      student: studentRes.data,
      class: classRes.data,
      school,
      school_year: null,
      period_key: "sem2",
      rows,
      complete: rows.length > 0 && rows.every(row => row.complete),
      missing_count: rows.filter(row => !row.complete).length,
      subjects_table_missing: Boolean(subjectsData.table_missing)
    });
  } catch (error) {
    console.error("Certificate data error:", error);
    return res.status(500).json({ error: "Подаци за сведочанство нису могли да се припреме." });
  }
});

app.get("/api/students/:studentId/dossier", requireUser, async (req, res) => {
  const { studentId } = req.params;
  if (!(await requireStudentAccess(req, res, studentId))) return;

  const [
    studentRes,
    gradesRes,
    concludedRes,
    activitiesRes,
    absencesRes,
    behaviorGradesRes,
    behaviorMeasuresRes,
    behaviorNotesRes
  ] = await Promise.all([
    supabase.from("students").select("*").eq("id", studentId).maybeSingle(),
    supabase.from("grades").select("*").eq("student_id", studentId).order("grade_date", { ascending: true }),
    supabase.from("concluded_grades").select("*").eq("student_id", studentId),
    supabase.from("student_activities").select("*").eq("student_id", studentId).order("activity_date", { ascending: false }),
    supabase.from("absences").select("*").eq("student_id", studentId).order("absence_date", { ascending: false }),
    supabase.from("behavior_grades").select("*").eq("student_id", studentId).order("grade_date", { ascending: false }),
    supabase.from("behavior_measures").select("*").eq("student_id", studentId).order("measure_date", { ascending: false }),
    supabase.from("behavior_notes").select("*").eq("student_id", studentId).order("note_date", { ascending: false })
  ]);

  if (studentRes.error || !studentRes.data) {
    return res.status(404).json({ error: "Ученик није пронађен." });
  }

  return res.json({
    student: studentRes.data,
    grades: gradesRes.data || [],
    concluded_grades: concludedRes.data || [],
    activities: activitiesRes.data || [],
    absences: absencesRes.data || [],
    behavior_grades: behaviorGradesRes.data || [],
    behavior_measures: behaviorMeasuresRes.data || [],
    behavior_notes: behaviorNotesRes.data || []
  });
});


app.post("/api/group-entries/activities", requireUser, async (req, res) => {
  const { class_id, subject_id, activities, student_ids, mood, activity_date } = req.body || {};
  const classId = String(class_id || "").trim();
  const subjectId = String(subject_id || "").trim();
  const items = Array.isArray(activities) ? activities : (Array.isArray(student_ids) ? student_ids.map(student_id => ({ student_id, mood })) : []);
  const allowedMoods = new Set(["позитивна", "негативна", "неутрална"]);
  if (!classId || !subjectId || !items.length || items.length > 60 || items.some(x => !String(x?.student_id || "").trim() || !allowedMoods.has(x?.mood))) {
    return res.status(400).json({ error: "Изаберите одељење и за сваког ученика означите једну од три активности." });
  }
  if (!(await canAccessClass(req.user, classId)) || !(await canTeachSubject(req.user, classId, subjectId))) {
    return res.status(403).json({ error: "Немате дозволу за унос активности у овом одељењу и предмету." });
  }
  const seen = new Set();
  const rows = [];
  for (const item of items) {
    const studentId = String(item.student_id).trim();
    if (seen.has(studentId)) return res.status(400).json({ error: "Ученик је наведен више пута." });
    seen.add(studentId);
    if (String(await getStudentClassId(studentId) || "") !== classId) {
      return res.status(400).json({ error: "Један или више ученика не припадају изабраном одељењу." });
    }
    const { data } = await supabase.from("student_states").select("state").eq("student_id", studentId).maybeSingle();
    const state = data?.state && typeof data.state === "object" ? { ...data.state } : {};
    const bySubject = state.bySubject && typeof state.bySubject === "object" ? { ...state.bySubject } : {};
    if (!state.bySubject && (state.activities || state.gradesByMonth || state.concluded)) {
      bySubject[subjectId] = { activities: state.activities || [], gradesByMonth: state.gradesByMonth || {}, concluded: state.concluded || {} };
      delete state.activities; delete state.gradesByMonth; delete state.concluded;
    }
    const view = bySubject[subjectId] && typeof bySubject[subjectId] === "object" ? { ...bySubject[subjectId] } : {};
    view.activities = [...(Array.isArray(view.activities) ? view.activities : []), {
      mood: item.mood, date: activity_date || todayIso(), note: "",
      teacher: String(req.user.full_name || req.user.username || "").trim()
    }];
    bySubject[subjectId] = view;
    state.bySubject = bySubject;
    rows.push({ student_id: studentId, state, updated_by: req.user.id, updated_at: new Date().toISOString() });
  }
  const { error } = await supabase.from("student_states").upsert(rows, { onConflict: "student_id" });
  if (error) return res.status(503).json({ error: "Групни унос активности није сачуван: " + error.message });
  return res.json({ success: true, inserted: rows.length });
});

app.post("/api/group-entries/behavior-notes", requireUser, async (req, res) => {
  const { class_id, notes, student_ids, note_date, subject_name, last_lesson_number, note_text } = req.body || {};
  const classId = String(class_id || "").trim();
  const items = Array.isArray(notes) ? notes : (Array.isArray(student_ids) ? student_ids.map(student_id => ({ student_id, note_text })) : []);
  const entries = items.map(x => ({ studentId: String(x?.student_id || "").trim(), text: String(x?.note_text || "").trim() })).filter(x => x.studentId && x.text);
  if (!classId || !entries.length || entries.length > 60 || entries.some(x => x.text.length > 2000)) {
    return res.status(400).json({ error: "Унесите напомену барем за једног ученика (највише 60)." });
  }
  if (!(await canAccessClass(req.user, classId)) || !(await isHomeroomTeacher(req.user, classId))) {
    return res.status(403).json({ error: "Групни унос напомена из владања дозвољен је само одељењском старешини." });
  }
  const seen = new Set();
  const rows = [];
  for (const item of entries) {
    if (seen.has(item.studentId)) return res.status(400).json({ error: "Ученик је наведен више пута." });
    seen.add(item.studentId);
    if (String(await getStudentClassId(item.studentId) || "") !== classId) {
      return res.status(400).json({ error: "Један или више ученика не припадају изабраном одељењу." });
    }
    const { data } = await supabase.from("student_states").select("state").eq("student_id", item.studentId).maybeSingle();
    const state = data?.state && typeof data.state === "object" ? { ...data.state } : {};
    const notesForStudent = Array.isArray(state.behaviorNotes) ? [...state.behaviorNotes] : [];
    notesForStudent.push({
      date: note_date || todayIso(), subject: String(subject_name || "Предмет").slice(0, 120),
      lastLessonNumber: String(last_lesson_number || "1"), enteredDate: todayIso(), text: item.text
    });
    state.behaviorNotes = notesForStudent;
    rows.push({ student_id: item.studentId, state, updated_by: req.user.id, updated_at: new Date().toISOString() });
  }
  const { error } = await supabase.from("student_states").upsert(rows, { onConflict: "student_id" });
  if (error) return res.status(503).json({ error: "Групне напомене нису сачуване: " + error.message });
  return res.json({ success: true, inserted: rows.length });
});

app.post("/api/grades/bulk", requireUser, async (req, res) => {
  const { class_id, subject_id, grades, grade_date, grade_type, note } = req.body || {};
  const classId = String(class_id || "").trim();
  const subjectId = String(subject_id || "").trim();

  if (!classId || !subjectId || !Array.isArray(grades) || grades.length < 1 || grades.length > 60) {
    return res.status(400).json({ error: "Изаберите одељење, предмет и најмање једног ученика (највише 60)." });
  }
  if (!(await canAccessClass(req.user, classId))) {
    return res.status(403).json({ error: "Немате приступ овом одељењу." });
  }
  if (!(await canTeachSubject(req.user, classId, subjectId))) {
    return res.status(403).json({ error: "Немате дозволу за упис оцене из овог предмета у овом одељењу." });
  }

  const seen = new Set();
  const rows = [];
  for (const item of grades) {
    const studentId = String(item?.student_id || "").trim();
    const numeric = Number(item?.value);
    if (!studentId || seen.has(studentId) || !Number.isInteger(numeric) || numeric < 1 || numeric > 5) {
      return res.status(400).json({ error: "Проверите ученике и оцене. Свака оцена мора бити цео број од 1 до 5." });
    }
    seen.add(studentId);
    const actualClassId = await getStudentClassId(studentId);
    if (!actualClassId || String(actualClassId) !== classId) {
      return res.status(400).json({ error: "Један или више ученика не припадају изабраном одељењу." });
    }
    rows.push({
      student_id: studentId,
      subject_id: subjectId,
      teacher_id: req.user.id,
      month_key: (["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"][Math.max(1, Math.min(12, Number(String(grade_date || todayIso()).split("-")[1]) || 12)) - 1]),
      value: numeric,
      grade_date: grade_date || todayIso(),
      grade_type: String(grade_type || "активност на часу").slice(0, 80),
      note: String(item?.note ?? note ?? "").slice(0, 1000)
    });
  }

  const { data, error } = await supabase.from("grades").insert(rows).select();
  if (error) {
    console.error("Bulk grade insert error:", error);
    return res.status(400).json({ error: "Групни унос није сачуван. Проверите податке и покушајте поново." });
  }
  return res.status(201).json({ success: true, inserted: data?.length || rows.length, grades: data || [] });
});

app.post("/api/absences/bulk", requireUser, async (req, res) => {
  const {
    class_id, student_ids, school_year, absence_date, subject_name,
    lesson_number, lesson_topic, status, note
  } = req.body || {};
  const classId = String(class_id || "").trim();
  const ids = Array.isArray(student_ids) ? [...new Set(student_ids.map(x => String(x || "").trim()).filter(Boolean))] : [];

  if (!classId || !ids.length || ids.length > 60) {
    return res.status(400).json({ error: "Изаберите одељење и најмање једног ученика (највише 60)." });
  }
  if (!(await canAccessClass(req.user, classId))) {
    return res.status(403).json({ error: "Немате приступ овом одељењу." });
  }

  const rows = [];
  for (const studentId of ids) {
    const actualClassId = await getStudentClassId(studentId);
    if (!actualClassId || String(actualClassId) !== classId) {
      return res.status(400).json({ error: "Један или више ученика не припадају изабраном одељењу." });
    }
    rows.push({
      student_id: studentId,
      class_id: classId,
      school_year: String(school_year || "2026/2027").slice(0, 20),
      absence_date: absence_date || todayIso(),
      subject_name: String(subject_name || "Предмет").slice(0, 120),
      lesson_number: Math.max(1, Math.min(12, Number(lesson_number) || 1)),
      lesson_topic: String(lesson_topic || "Редовна настава").slice(0, 200),
      teacher_name: req.user.full_name || req.user.username,
      status: String(status || "нерегулисан").slice(0, 40),
      note: String(note || "").slice(0, 1000),
      source_key: null
    });
  }

  const { data, error } = await supabase.from("absences").insert(rows).select();
  if (error) {
    console.error("Bulk absence insert error:", error);
    return res.status(400).json({ error: "Групни унос изостанака није сачуван. Проверите податке и покушајте поново." });
  }
  return res.status(201).json({ success: true, inserted: data?.length || rows.length, absences: data || [] });
});


// ============================================================================
// PROVERE ZNANJA (ASSESSMENTS)
// ============================================================================
const ASSESSMENT_TYPES = new Set([
  "писмени задатак", "контролни задатак", "тестирање", "блиц тест",
  "усмено одговарање", "квиз"
]);

async function syncAssessmentEntriesToStudentState(assessment, entries, mode, teacherName, teacherId) {
  const studentIds = entries.map(x => String(x.student_id));
  const { data: saved, error: readError } = await supabase
    .from("student_states").select("student_id,state").in("student_id", studentIds);
  if (readError) throw readError;
  const savedByStudent = new Map((saved || []).map(x => [String(x.student_id), x.state || {}]));
  const monthKey = ["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII"][
    Math.max(1, Math.min(12, Number(String(assessment.assessment_date).split("-")[1]) || 1)) - 1
  ];
  const typesLabel = (assessment.types || []).join(", ");
  const rows = entries.map(item => {
    const studentId = String(item.student_id);
    const state = savedByStudent.get(studentId) || {};
    if (!state.bySubject || typeof state.bySubject !== "object") {
      const hasLegacy = Object.values(state.gradesByMonth || {}).some(a => Array.isArray(a) && a.length)
        || (state.activities || []).length
        || Object.values(state.concluded || {}).some(x => x && x.grade && x.grade !== "-");
      state.bySubject = {};
      if (hasLegacy) state.legacy = {
        gradesByMonth: state.gradesByMonth || {},
        activities: state.activities || [],
        concluded: state.concluded || {}
      };
    }
    const subjectKey = String(assessment.subject_id);
    if (state.legacy && !state.bySubject[subjectKey]) {
      state.bySubject[subjectKey] = state.legacy;
      delete state.legacy;
    }
    const subjectState = state.bySubject[subjectKey] || {};
    if (!subjectState.gradesByMonth || typeof subjectState.gradesByMonth !== "object") subjectState.gradesByMonth = {};
    if (!Array.isArray(subjectState.activities)) subjectState.activities = [];
    if (mode === "numeric") {
      const monthGrades = Array.isArray(subjectState.gradesByMonth[monthKey]) ? subjectState.gradesByMonth[monthKey] : [];
      subjectState.gradesByMonth[monthKey] = monthGrades.filter(g =>
        String(g?.assessmentId || g?.assessment_id || "") !== String(assessment.id)
      );
      subjectState.gradesByMonth[monthKey].push({
        value: Number(item.value), date: assessment.assessment_date, type: [...(assessment.types || [])],
        note: String(item.note || ""), assessmentId: assessment.id,
        assessmentContent: String(assessment.content || ""), teacher: teacherName || "—"
      });
    } else {
      subjectState.activities = subjectState.activities.filter(a =>
        String(a?.assessmentId || a?.assessment_id || "") !== String(assessment.id)
      );
      subjectState.activities.push({
        mood: item.mood, date: assessment.assessment_date, note: String(item.note || ""),
        teacher: teacherName || "—", assessmentId: assessment.id
      });
    }
    state.bySubject[String(assessment.subject_id)] = subjectState;
    if (mode === "numeric") {
      if (!state.gradesBySubject || typeof state.gradesBySubject !== "object") state.gradesBySubject = {};
      state.gradesBySubject[String(assessment.subject_id)] = Object.values(subjectState.gradesByMonth)
        .flatMap(list => Array.isArray(list) ? list.map(g => Number(g?.value)).filter(Number.isFinite) : []);
    }
    return { student_id: studentId, state, updated_by: teacherId, updated_at: new Date().toISOString() };
  });
  const { error: writeError } = await supabase.from("student_states").upsert(rows, { onConflict: "student_id" });
  if (writeError) throw writeError;
}

app.get("/api/assessments", requireUser, async (req, res) => {
  const subjectId = String(req.query.subject_id || "").trim();
  const { data, error } = await supabase.from("assessments").select("*").order("assessment_date", { ascending: false }).order("created_at", { ascending: false }).limit(500);
  if (error) return res.status(503).json({ error: "Провере знања нису учитане. Проверите да ли је SQL миграција примењена." });
  const visible = [];
  for (const item of (data || [])) {
    if (subjectId && String(item.subject_id) !== subjectId) continue;
    if (await canAccessClass(req.user, item.class_id)) visible.push(item);
  }
  const subjectIds = [...new Set(visible.map(x => String(x.subject_id)))];
  const teacherIds = [...new Set(visible.map(x => String(x.teacher_id)))];
  const classIds = [...new Set(visible.map(x => String(x.class_id)))];
  const [subjectsRes, teachersRes, classesRes] = await Promise.all([
    subjectIds.length ? supabase.from("subjects").select("id,name").in("id", subjectIds) : Promise.resolve({ data: [] }),
    teacherIds.length ? supabase.from("profiles").select("id,full_name,username").in("id", teacherIds) : Promise.resolve({ data: [] }),
    classIds.length ? supabase.from("classes").select("id,name").in("id", classIds) : Promise.resolve({ data: [] })
  ]);
  const byId = rows => new Map((rows || []).map(x => [String(x.id), x]));
  const subjects = byId(subjectsRes.data), teachers = byId(teachersRes.data), classes = byId(classesRes.data);
  return res.json({ assessments: visible.map(x => ({
    ...x, subject_name: subjects.get(String(x.subject_id))?.name || "Предмет",
    teacher_name: teachers.get(String(x.teacher_id))?.full_name || teachers.get(String(x.teacher_id))?.username || "Наставник",
    class_name: classes.get(String(x.class_id))?.name || "Одељење",
    is_owner: String(x.teacher_id) === String(req.user.id)
  })) });
});

app.post("/api/assessments", requireUser, async (req, res) => {
  const classId = String(req.body?.class_id || "").trim();
  const subjectId = String(req.body?.subject_id || "").trim();
  const content = String(req.body?.content || "").trim();
  const date = String(req.body?.assessment_date || "").trim();
  const types = Array.isArray(req.body?.types) ? [...new Set(req.body.types.map(x => String(x).trim()).filter(x => ASSESSMENT_TYPES.has(x)))] : [];
  if (!classId || !subjectId || !content || content.length > 10000 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !types.length) {
    return res.status(400).json({ error: "Попуните предмет, садржај, врсту провере и исправан датум." });
  }
  if (!(await canTeachSubject(req.user, classId, subjectId))) return res.status(403).json({ error: "Немате дозволу да додајете провере за овај предмет и одељење." });
  const { data, error } = await supabase.from("assessments").insert([{
    class_id: classId, subject_id: subjectId, teacher_id: req.user.id,
    content, types, assessment_date: date,
    grading_mode: req.body?.grading_mode === "formative" ? "formative" : "numeric"
  }]).select().single();
  if (error) return res.status(400).json({ error: "Провера није сачувана: " + error.message });
  return res.status(201).json({ assessment: { ...data, is_owner: true } });
});

async function removeAssessmentEntriesFromStudentState(assessment, studentIds) {
  const ids = [...new Set((studentIds || []).map(String).filter(Boolean))];
  if (!ids.length) return;
  const { data: saved, error: readError } = await supabase
    .from("student_states").select("student_id,state").in("student_id", ids);
  if (readError) throw readError;
  const subjectKey = String(assessment.subject_id);
  const rows = (saved || []).map(row => {
    const state = row.state || {};
    const subjectState = state.bySubject?.[subjectKey];
    if (!subjectState) return null;
    if (subjectState.gradesByMonth && typeof subjectState.gradesByMonth === "object") {
      for (const month of Object.keys(subjectState.gradesByMonth)) {
        const list = subjectState.gradesByMonth[month];
        if (Array.isArray(list)) {
          subjectState.gradesByMonth[month] = list.filter(g =>
            String(g?.assessmentId || g?.assessment_id || "") !== String(assessment.id)
          );
        }
      }
    }
    if (Array.isArray(subjectState.activities)) {
      subjectState.activities = subjectState.activities.filter(a =>
        String(a?.assessmentId || a?.assessment_id || "") !== String(assessment.id)
      );
    }
    if (state.gradesBySubject && typeof state.gradesBySubject === "object") {
      state.gradesBySubject[subjectKey] = Object.values(subjectState.gradesByMonth || {})
        .flatMap(list => Array.isArray(list) ? list.map(g => Number(g?.value)).filter(Number.isFinite) : []);
    }
    return { student_id: String(row.student_id), state, updated_by: assessment.teacher_id, updated_at: new Date().toISOString() };
  }).filter(Boolean);
  if (!rows.length) return;
  const { error: writeError } = await supabase.from("student_states").upsert(rows, { onConflict: "student_id" });
  if (writeError) throw writeError;
}

app.delete("/api/assessments/:assessmentId", requireUser, async (req, res) => {
  const { data: assessment, error: findError } = await supabase.from("assessments").select("*").eq("id", req.params.assessmentId).maybeSingle();
  if (findError) return res.status(503).json({ error: findError.message });
  if (!assessment) return res.status(404).json({ error: "Провера није пронађена." });
  if (String(assessment.teacher_id) !== String(req.user.id)) return res.status(403).json({ error: "Можете обрисати само провере које сте ви унели." });
  if (!(await canTeachSubject(req.user, assessment.class_id, assessment.subject_id))) return res.status(403).json({ error: "Немате приступ овом предмету." });
  const [{ data: linkedGrades, error: gradesReadError }, { data: linkedActivities, error: activitiesReadError }] = await Promise.all([
    supabase.from("grades").select("student_id").eq("assessment_id", assessment.id),
    supabase.from("student_activities").select("student_id").eq("assessment_id", assessment.id)
  ]);
  if (gradesReadError || activitiesReadError) {
    return res.status(503).json({ error: "Повезане оцене и активности нису могле да се провере. Провера није обрисана." });
  }
  const affectedStudents = [...(linkedGrades || []), ...(linkedActivities || [])].map(x => x.student_id);
  const { error } = await supabase.from("assessments").delete().eq("id", assessment.id).eq("teacher_id", req.user.id);
  if (error) return res.status(400).json({ error: "Провера није обрисана: " + error.message });
  try {
    await removeAssessmentEntriesFromStudentState(assessment, affectedStudents);
  } catch (cleanupError) {
    console.error("Assessment state cleanup failed after deletion:", cleanupError);
    return res.status(503).json({ error: "Провера и њене оцене су обрисане, али приказ у досијеима није освежен. Потребно је поновити синхронизацију." });
  }
  return res.json({ success: true, deleted_grades: linkedGrades?.length || 0, deleted_activities: linkedActivities?.length || 0 });
});

app.get("/api/assessments/:assessmentId/entry", requireUser, async (req, res) => {
  const { data: assessment, error } = await supabase.from("assessments").select("*").eq("id", req.params.assessmentId).maybeSingle();
  if (error) return res.status(503).json({ error: error.message });
  if (!assessment) return res.status(404).json({ error: "Провера није пронађена." });
  if (String(assessment.teacher_id) !== String(req.user.id)) return res.status(403).json({ error: "Оцењивање је доступно само наставнику који је унео проверу." });
  if (!(await canTeachSubject(req.user, assessment.class_id, assessment.subject_id))) return res.status(403).json({ error: "Немате приступ овом предмету." });
  const { data: students, error: studentsError } = await supabase.from("students").select("*").eq("class_id", assessment.class_id).order("full_name");
  if (studentsError) return res.status(503).json({ error: studentsError.message });
  const { data: subject } = await supabase.from("subjects").select("id,name").eq("id", assessment.subject_id).maybeSingle();
  const { data: existingGrades } = await supabase.from("grades").select("student_id,value,note").eq("assessment_id", assessment.id);
  const { data: existingActivities } = await supabase.from("student_activities").select("student_id,mood,note").eq("assessment_id", assessment.id);
  return res.json({ assessment: { ...assessment, subject_name: subject?.name || "Предмет" }, students: students || [], entries: existingGrades || [], activities: existingActivities || [] });
});

app.post("/api/assessments/:assessmentId/entries", requireUser, async (req, res) => {
  const { data: assessment, error: findError } = await supabase.from("assessments").select("*").eq("id", req.params.assessmentId).maybeSingle();
  if (findError) return res.status(503).json({ error: findError.message });
  if (!assessment) return res.status(404).json({ error: "Провера није пронађена." });
  if (String(assessment.teacher_id) !== String(req.user.id)) return res.status(403).json({ error: "Само наставник који је унео проверу може да оцењује." });
  if (!(await canTeachSubject(req.user, assessment.class_id, assessment.subject_id))) return res.status(403).json({ error: "Немате приступ овом предмету." });
  if (assessment.grading_mode === "numeric") {
    const sharedNote = String(req.body?.shared_note || "").slice(0, 1000);
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    if (!entries.length || entries.length > 60) return res.status(400).json({ error: "Нема ученика за упис." });
    const rows = [];
    const seen = new Set();
    for (const item of entries) {
      const studentId = String(item?.student_id || "").trim();
      const value = Number(item?.value);
      if (!studentId || seen.has(studentId) || !Number.isInteger(value) || value < 1 || value > 5) return res.status(400).json({ error: "Проверите оцене ученика (1–5)." });
      seen.add(studentId);
      if (String(await getStudentClassId(studentId)) !== String(assessment.class_id)) return res.status(400).json({ error: "Ученик не припада одељењу ове провере." });
      rows.push({
        student_id: studentId, subject_id: assessment.subject_id, teacher_id: req.user.id,
        month_key: (["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII"][Math.max(1, Math.min(12, Number(String(assessment.assessment_date).split("-")[1]) || 1)) - 1]),
        value, grade_date: assessment.assessment_date, grade_type: (() => { const t = assessment.types || []; if (t.includes("усмено одговарање")) return "усмени одговор"; if (t.includes("контролни задатак")) return "контролни рад"; if (t.includes("писмени задатак")) return "писмени задатак"; return "писмени задатак"; })(),
        note: String(item?.note || sharedNote).slice(0, 1000), assessment_id: assessment.id
      });
    }
    const { data, error } = await supabase.from("grades").upsert(rows, { onConflict: "assessment_id,student_id" }).select();
    if (error) return res.status(400).json({ error: "Оцене нису сачуване: " + error.message });
    try {
      await syncAssessmentEntriesToStudentState(assessment, rows.map((row, index) => ({
        student_id: row.student_id, value: row.value, note: row.note
      })), "numeric", req.user.full_name || req.user.username, req.user.id);
    } catch (syncError) {
      console.error("Assessment student state sync failed:", syncError);
      return res.status(503).json({ error: "Оцене су уписане у базу, али приказ у досијеима није освежен. Поновите чување да би се синхронизација довршила." });
    }
    await supabase.from("assessments").update({ graded_at: new Date().toISOString() }).eq("id", assessment.id);
    return res.status(201).json({ success: true, inserted: data?.length || rows.length });
  }
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
  if (!entries.length || entries.length > 60) return res.status(400).json({ error: "Нема ученика за упис." });
  const rows = [], seen = new Set();
  for (const item of entries) {
    const studentId = String(item?.student_id || "").trim();
    const mood = String(item?.mood || "");
    if (!studentId || seen.has(studentId) || !["позитивна","неутрална","негативна"].includes(mood)) return res.status(400).json({ error: "Изаберите активност за сваког ученика." });
    seen.add(studentId);
    if (String(await getStudentClassId(studentId)) !== String(assessment.class_id)) return res.status(400).json({ error: "Ученик не припада одељењу ове провере." });
    rows.push({ student_id: studentId, subject_id: assessment.subject_id, mood, activity_date: assessment.assessment_date, note: String(item?.note || req.body?.shared_note || "").slice(0, 1000), assessment_id: assessment.id });
  }
  const { data, error } = await supabase.from("student_activities").upsert(rows, { onConflict: "assessment_id,student_id" }).select();
  if (error) return res.status(400).json({ error: "Формативне активности нису сачуване: " + error.message });
  try {
    await syncAssessmentEntriesToStudentState(assessment, rows.map(row => ({
      student_id: row.student_id, mood: row.mood, note: row.note
    })), "formative", req.user.full_name || req.user.username, req.user.id);
  } catch (syncError) {
    console.error("Formative assessment state sync failed:", syncError);
    return res.status(503).json({ error: "Активности су уписане у базу, али приказ у досијеима није освежен. Поновите чување." });
  }
  await supabase.from("assessments").update({ graded_at: new Date().toISOString() }).eq("id", assessment.id);
  return res.status(201).json({ success: true, inserted: data?.length || rows.length });
});

app.post("/api/grades", requireUser, async (req, res) => {
  const { student_id, subject_id, month_key, value, grade_date, grade_type, note } = req.body;
  const classId = await getStudentClassId(student_id);

  if (!classId || !subject_id) {
    return res.status(400).json({ error: "Неисправан ученик или предмет." });
  }

  const numeric = Number(value);
  if (!Number.isInteger(numeric) || numeric < 1 || numeric > 5) {
    return res.status(400).json({ error: "Оцена мора бити број од 1 до 5." });
  }

  if (!(await canTeachSubject(req.user, classId, subject_id))) {
    return res.status(403).json({ error: "Немате дозволу за упис оцене из овог предмета у овом одељењу." });
  }

  const { data, error } = await supabase
    .from("grades")
    .insert([{
      student_id,
      subject_id,
      teacher_id: req.user.id,
      month_key,
      value: numeric,
      grade_date: grade_date || todayIso(),
      grade_type: grade_type || "активност на часу",
      note: note || ""
    }])
    .select()
    .single();

  if (error) return res.status(400).json({ error: error.message });
  return res.status(201).json({ grade: data });
});

app.delete("/api/grades/:gradeId", requireUser, async (req, res) => {
  const { gradeId } = req.params;
  const { data: existing } = await supabase
    .from("grades")
    .select("id, student_id, subject_id")
    .eq("id", gradeId)
    .maybeSingle();

  if (!existing) return res.status(404).json({ error: "Оцена није пронађена." });

  const classId = await getStudentClassId(existing.student_id);
  if (!(await canTeachSubject(req.user, classId, existing.subject_id))) {
    return res.status(403).json({ error: "Немате дозволу за брисање ове оцене." });
  }

  const { error } = await supabase.from("grades").delete().eq("id", gradeId);
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ success: true });
});

app.post("/api/concluded-grades", requireUser, async (req, res) => {
  const { student_id, subject_id, period_key, grade, concluded_date, note } = req.body;
  const classId = await getStudentClassId(student_id);

  if (!classId || !subject_id || !period_key) {
    return res.status(400).json({ error: "Неисправан ученик, предмет или период." });
  }

  if (!(await canTeachSubject(req.user, classId, subject_id))) {
    return res.status(403).json({ error: "Немате дозволу за закључивање оцене из овог предмета." });
  }

  const { data, error } = await supabase
    .from("concluded_grades")
    .upsert([{
      student_id,
      subject_id,
      period_key,
      grade: String(grade),
      concluded_date: concluded_date || todayIso(),
      note: note || ""
    }], { onConflict: "student_id,subject_id,period_key" })
    .select()
    .single();

  if (error) return res.status(400).json({ error: error.message });
  return res.json({ concluded_grade: data });
});

app.post("/api/activities", requireUser, async (req, res) => {
  const { student_id, subject_id, mood, activity_date, note } = req.body;
  const classId = await getStudentClassId(student_id);

  if (!classId || !subject_id) {
    return res.status(400).json({ error: "Неисправан ученик или предмет." });
  }

  if (!(await canTeachSubject(req.user, classId, subject_id))) {
    return res.status(403).json({ error: "Немате дозволу за унос активности из овог предмета." });
  }

  const { data, error } = await supabase
    .from("student_activities")
    .insert([{
      student_id,
      subject_id,
      mood,
      activity_date: activity_date || todayIso(),
      note
    }])
    .select()
    .single();

  if (error) return res.status(400).json({ error: error.message });
  return res.status(201).json({ activity: data });
});

app.post("/api/absences", requireUser, async (req, res) => {
  const {
    student_id, school_year, absence_date, subject_name,
    lesson_number, lesson_topic, status, note, source_key
  } = req.body;

  const studentClassId = await getStudentClassId(student_id);
  if (!studentClassId) {
    return res.status(400).json({ error: "Неисправан ученик." });
  }
  // Одељење се увек узима из ученикових података (class_id из захтева се игнорише)
  const resolvedClassId = studentClassId;

  if (!(await canAccessClass(req.user, resolvedClassId))) {
    return res.status(403).json({ error: "Немате приступ овом одељењу." });
  }

  const { data, error } = await supabase
    .from("absences")
    .insert([{
      student_id,
      class_id: resolvedClassId,
      school_year: school_year || "2026/2027",
      absence_date: absence_date || todayIso(),
      subject_name: subject_name || "Предмет",
      lesson_number: lesson_number || 1,
      lesson_topic: lesson_topic || "Редовна настава",
      teacher_name: req.user.full_name || req.user.username,
      status: status || "нерегулисан",
      note: note || "",
      source_key: source_key || null
    }])
    .select()
    .single();

  if (error) return res.status(400).json({ error: error.message });
  return res.status(201).json({ absence: data });
});

app.patch("/api/absences/:absenceId", requireUser, async (req, res) => {
  const { absenceId } = req.params;
  const { status, note, lesson_number, lesson_topic, subject_name, absence_date } = req.body;

  const { data: existing } = await supabase
    .from("absences")
    .select("id, student_id, class_id")
    .eq("id", absenceId)
    .maybeSingle();

  if (!existing) return res.status(404).json({ error: "Изостанак није пронађен." });

  const classId = existing.class_id || (await getStudentClassId(existing.student_id));
  if (!(await isHomeroomTeacher(req.user, classId))) {
    return res.status(403).json({ error: "Само одељењски старешина може да регулише статус изостанка." });
  }

  const updates = { status, note: note ?? "" };
  if (lesson_number !== undefined) updates.lesson_number = Number(lesson_number);
  if (lesson_topic !== undefined) updates.lesson_topic = String(lesson_topic || "");
  if (subject_name !== undefined) updates.subject_name = String(subject_name || "");
  if (absence_date !== undefined) updates.absence_date = absence_date;
  const { data, error } = await supabase
    .from("absences")
    .update(updates)
    .eq("id", absenceId)
    .select()
    .single();

  if (error) return res.status(400).json({ error: error.message });
  return res.json({ absence: data });
});

app.delete("/api/absences/:absenceId", requireUser, async (req, res) => {
  const { absenceId } = req.params;
  const { data: existing } = await supabase.from("absences").select("id, student_id, class_id").eq("id", absenceId).maybeSingle();
  if (!existing) return res.status(404).json({ error: "Изостанак није пронађен." });
  const classId = existing.class_id || await getStudentClassId(existing.student_id);
  if (!(await isHomeroomTeacher(req.user, classId))) return res.status(403).json({ error: "Само одељењски старешина може да обрише изостанак." });
  const { error } = await supabase.from("absences").delete().eq("id", absenceId);
  if (error) return res.status(400).json({ error: error.message });
  return res.json({ success: true });
});

// Администратор: додавање одељења и предмета
app.post("/api/admin/classes", requireUser, requireAdmin, async (req, res) => {
  const name = String(req.body.name || "").trim();
  const schoolId = req.body.school_id;
  const yearId = req.body.school_year_id || null;
  if (!name || !schoolId) return res.status(400).json({ error: "Унесите назив одељења и школу." });

  const row = { name, school_id: schoolId };
  if (yearId) row.school_year_id = yearId;
  const { data, error } = await supabase.from("classes").insert([row]).select().single();
  if (error) return res.status(400).json({ error: error.message });
  invalidateAccessCaches();
  return res.status(201).json({ class: data });
});

// Предмет се води по одељењу (један ред у subjects за свако изабрано одељење)
app.post("/api/admin/subjects", requireUser, requireAdmin, async (req, res) => {
  const name = String(req.body.name || "").trim();
  const schoolId = req.body.school_id;
  const classIds = [...new Set((Array.isArray(req.body.class_ids) ? req.body.class_ids : []).map(String))];
  if (!name || !schoolId || !classIds.length) {
    return res.status(400).json({ error: "Унесите назив предмета, школу и бар једно одељење." });
  }
  const { data: classRows, error: classError } = await supabase
    .from("classes").select("id, school_id").in("id", classIds);
  if (classError) return res.status(500).json({ error: classError.message });
  if ((classRows || []).length !== classIds.length || classRows.some((c) => String(c.school_id) !== String(schoolId))) {
    return res.status(400).json({ error: "Нека од одељења не припадају изабраној школи." });
  }
  const { data: existing } = await supabase
    .from("subjects").select("class_id").eq("name", name).in("class_id", classIds);
  const already = new Set((existing || []).map((r) => String(r.class_id)));
  const rows = classIds.filter((id) => !already.has(id)).map((id) => ({ name, school_id: schoolId, class_id: id }));
  if (!rows.length) return res.status(409).json({ error: "Овај предмет већ постоји у свим изабраним одељењима." });
  const { data, error } = await supabase.from("subjects").insert(rows).select();
  if (error) return res.status(400).json({ error: error.message });
  invalidateAccessCaches();
  return res.status(201).json({ subjects: data, skipped: already.size });
});

// Sinhronizacija izostanaka iz Dnevnika (čas -> tabela absences).
// Svaki odsutni učenik na času dobija jedan red sa source_key = lesson:<odeljenje>:<čas>:<učenik>.
// Ponovno snimanje časa ne pravi duplikate, uklonjeni učenici se brišu, a status/napomena koje je
// razredni starešina već uneo ostaju netaknuti.
app.put("/api/lessons/absences", requireUser, async (req, res) => {
  const classId = String(req.body.class_id || "");
  const lessonId = String(req.body.lesson_id || "");
  const studentIds = [...new Set((Array.isArray(req.body.student_ids) ? req.body.student_ids : []).map(String))];
  if (!classId || !lessonId) return res.status(400).json({ error: "Недостаје одељење или час." });
  if (!(await canAccessClass(req.user, classId))) {
    return res.status(403).json({ error: "Немате приступ овом одељењу." });
  }

  const prefix = `lesson:${classId}:${lessonId}:`;
  const { data: existing, error: existingError } = await supabase
    .from("absences").select("id, student_id, source_key").like("source_key", prefix + "%");
  if (existingError) return res.status(500).json({ error: existingError.message });

  // Само ученици из тог одељења
  let validIds = [];
  if (studentIds.length) {
    const { data: members, error: membersError } = await supabase
      .from("students").select("id").eq("class_id", classId).in("id", studentIds);
    if (membersError) return res.status(500).json({ error: membersError.message });
    validIds = (members || []).map((m) => String(m.id));
  }

  const keep = new Set(validIds);
  const have = new Map((existing || []).map((row) => [String(row.student_id), row]));
  const toDelete = (existing || []).filter((row) => !keep.has(String(row.student_id))).map((row) => row.id);
  const toInsert = validIds.filter((id) => !have.has(id));
  const toUpdate = validIds.filter((id) => have.has(id));

  const fields = {
    school_year: String(req.body.school_year || "2026/2027"),
    absence_date: String(req.body.date || todayIso()),
    subject_name: String(req.body.subject_name || "Предмет"),
    lesson_number: Number(req.body.lesson_number) || 1,
    lesson_topic: String(req.body.lesson_topic || "Редовна настава")
  };

  if (toDelete.length) {
    const { error } = await supabase.from("absences").delete().in("id", toDelete);
    if (error) return res.status(500).json({ error: error.message });
  }
  if (toInsert.length) {
    const rows = toInsert.map((studentId) => ({
      student_id: studentId,
      class_id: classId,
      ...fields,
      teacher_name: req.user.full_name || req.user.username,
      status: "нерегулисан",
      note: "",
      source_key: prefix + studentId
    }));
    const { error } = await supabase.from("absences").insert(rows);
    if (error) return res.status(400).json({ error: error.message });
  }
  if (toUpdate.length) {
    const { error } = await supabase.from("absences").update(fields)
      .in("id", toUpdate.map((id) => have.get(id).id));
    if (error) return res.status(500).json({ error: error.message });
  }
  return res.json({ success: true, inserted: toInsert.length, removed: toDelete.length, kept: toUpdate.length });
});

app.post("/api/behavior/grades", requireUser, async (req, res) => {
  const { student_id, grade, grade_date, reason, note } = req.body;
  const classId = await getStudentClassId(student_id);

  if (!(await isHomeroomTeacher(req.user, classId))) {
    return res.status(403).json({ error: "Само одељењски старешина уноси оцену из владања." });
  }

  const numeric = Number(grade);
  if (!Number.isInteger(numeric) || numeric < 1 || numeric > 5) {
    return res.status(400).json({ error: "Оцена из владања мора бити од 1 до 5." });
  }

  const { data, error } = await supabase
    .from("behavior_grades")
    .insert([{
      student_id,
      grade: numeric,
      grade_date: grade_date || todayIso(),
      reason: reason || "",
      note: note || ""
    }])
    .select()
    .single();

  if (error) return res.status(400).json({ error: error.message });
  return res.status(201).json({ behavior_grade: data });
});

app.post("/api/behavior/measures", requireUser, async (req, res) => {
  const { student_id, measure_type, consequence, measure_date, note } = req.body;
  const classId = await getStudentClassId(student_id);

  if (!(await isHomeroomTeacher(req.user, classId))) {
    return res.status(403).json({ error: "Само одељењски старешина уноси васпитне мере." });
  }

  const { data, error } = await supabase
    .from("behavior_measures")
    .insert([{
      student_id,
      measure_type,
      consequence: consequence || "нема последице",
      measure_date: measure_date || todayIso(),
      note
    }])
    .select()
    .single();

  if (error) return res.status(400).json({ error: error.message });
  return res.status(201).json({ behavior_measure: data });
});

app.post("/api/behavior/notes", requireUser, async (req, res) => {
  const { student_id, subject_name, last_lesson_number, note_date, note_text } = req.body;
  const classId = await getStudentClassId(student_id);

  if (!classId) {
    return res.status(400).json({ error: "Неисправан ученик." });
  }
  if (!(await canAccessClass(req.user, classId))) {
    return res.status(403).json({ error: "Немате приступ овом одељењу." });
  }
  if (!String(note_text || "").trim()) {
    return res.status(400).json({ error: "Унесите текст белешке." });
  }

  const { data, error } = await supabase
    .from("behavior_notes")
    .insert([{
      student_id,
      subject_name: subject_name || "Предмет",
      last_lesson_number: String(last_lesson_number || "1"),
      note_date: note_date || todayIso(),
      entered_date: todayIso(),
      note_text
    }])
    .select()
    .single();

  if (error) return res.status(400).json({ error: error.message });
  return res.status(201).json({ behavior_note: data });
});

// ============================================================================
// 4. WORKBOOK (PREGLED AKTIVNOSTI, IZOSTANAKA I NAPOMENA PO ODELJENJU/PREDMETU)
// ============================================================================


// ============================================================================
// IZVEŠTAJI (za odeljenskog starešinu / administratora)
// ============================================================================
app.get("/api/reports/class", requireUser, async (req, res) => {
  const classId = String(req.query.classId || "").trim();
  if (!classId) return res.status(400).json({ error: "Параметар classId је обавезан." });

  const admin = isAdmin(req.user);
  const homeroom = await isClassHomeroomOnly(req.user, classId);
  if (!admin && !homeroom) {
    return res.status(403).json({ error: "Извештај могу да виде само одељенски старешина изабраног одељења или администратор." });
  }
  if (!(await canAccessClass(req.user, classId))) {
    return res.status(403).json({ error: "Немате приступ овом одељењу." });
  }

  const { data: cls } = await supabase.from("classes").select("id, name, school_id").eq("id", classId).maybeSingle();
  if (!cls) return res.status(404).json({ error: "Одељење није пронађено." });

  const { data: students, error: stErr } = await supabase
    .from("students")
    .select("id, full_name, note, gender")
    .eq("class_id", classId)
    .order("full_name", { ascending: true });
  if (stErr) return res.status(500).json({ error: stErr.message });

  const studentIds = (students || []).map((s) => s.id);
  const { data: subjects } = await supabase
    .from("subjects")
    .select("id, name")
    .eq("class_id", classId)
    .order("name");

  if (!studentIds.length) {
    return res.json({
      class: cls,
      subjects: subjects || [],
      students: [],
      grades: [],
      concluded_grades: [],
      activities: [],
      absences: [],
      behavior_grades: [],
      behavior_measures: [],
      behavior_notes: []
    });
  }

  const [
    gradesRes, concludedRes, activitiesRes, absencesRes,
    behaviorGradesRes, behaviorMeasuresRes, behaviorNotesRes
  ] = await Promise.all([
    supabase.from("grades").select("*").in("student_id", studentIds).order("grade_date", { ascending: true }),
    supabase.from("concluded_grades").select("*").in("student_id", studentIds),
    supabase.from("student_activities").select("*").in("student_id", studentIds).order("activity_date", { ascending: false }),
    supabase.from("absences").select("*").eq("class_id", classId).order("absence_date", { ascending: false }),
    supabase.from("behavior_grades").select("*").in("student_id", studentIds).order("grade_date", { ascending: false }),
    supabase.from("behavior_measures").select("*").in("student_id", studentIds).order("measure_date", { ascending: false }),
    supabase.from("behavior_notes").select("*").in("student_id", studentIds).order("note_date", { ascending: false })
  ]);

  return res.json({
    class: cls,
    subjects: subjects || [],
    students: students || [],
    grades: gradesRes.data || [],
    concluded_grades: concludedRes.data || [],
    activities: activitiesRes.data || [],
    absences: absencesRes.data || [],
    behavior_grades: behaviorGradesRes.data || [],
    behavior_measures: behaviorMeasuresRes.data || [],
    behavior_notes: behaviorNotesRes.data || []
  });
});

app.get("/api/workbook", requireUser, async (req, res) => {
  const { classId, subjectId } = req.query;
  if (!classId) {
    return res.status(400).json({ error: "Параметар classId је обавезан." });
  }
  if (!(await canAccessClass(req.user, classId))) {
    return res.status(403).json({ error: "Немате приступ овом одељењу." });
  }

  const { data: students, error: stErr } = await supabase
    .from("students")
    .select("id, full_name, note")
    .eq("class_id", classId)
    .order("full_name", { ascending: true });

  if (stErr) return res.status(500).json({ error: stErr.message });

  const studentIds = (students || []).map((s) => s.id);
  if (!studentIds.length) {
    return res.json({ students: [], activities: [], absences: [], behavior_notes: [] });
  }

  let actQuery = supabase
    .from("student_activities")
    .select("*")
    .in("student_id", studentIds)
    .order("activity_date", { ascending: false });

  if (subjectId) actQuery = actQuery.eq("subject_id", subjectId);

  const [actRes, absRes, notesRes] = await Promise.all([
    actQuery,
    supabase.from("absences").select("*").eq("class_id", classId).order("absence_date", { ascending: false }),
    supabase.from("behavior_notes").select("*").in("student_id", studentIds).order("note_date", { ascending: false })
  ]);

  return res.json({
    students: students || [],
    activities: actRes.data || [],
    absences: absRes.data || [],
    behavior_notes: notesRes.data || []
  });
});

// ============================================================================
// 5. SUPPORT (PRIJAVA PROBLEMA / UPIT PODRŠCI)
// ============================================================================

// Podrška radi kao "tiketi": korisnik otvara razgovor, osoblje podrške (administrator) odgovara u aplikaciji.
// Osoblje = АДМИНИСТРАТОР; ako je postavljena SUPPORT_STAFF_USERNAMES (lista korisničkih imena odvojena zarezom),
// samo ta imena mogu da vide sve tikete i odgovaraju.
// Opciono: RESEND_API_KEY + SUPPORT_NOTIFY_EMAIL (+ SUPPORT_FROM_EMAIL) šalje imejl obaveštenje o svakoj novoj poruci.
function isSupportStaff(user) {
  if (!isAdmin(user)) return false;
  const list = String(process.env.SUPPORT_STAFF_USERNAMES || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  return !list.length || list.includes(String(user.username || "").toLowerCase());
}

async function notifySupportByEmail(subject, text) {
  const key = process.env.RESEND_API_KEY;
  const to = process.env.SUPPORT_NOTIFY_EMAIL;
  if (!key || !to) return;
  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ from: process.env.SUPPORT_FROM_EMAIL || "elDnevnik <onboarding@resend.dev>", to: [to], subject, text })
    });
  } catch (err) {
    console.warn("Imejl obaveštenje nije poslato:", err.message || err);
  }
}

async function loadTicketForUser(req, res) {
  const { data: ticket, error } = await supabase.from("support_tickets").select("*").eq("id", req.params.ticketId).maybeSingle();
  if (error) { res.status(500).json({ error: error.message + " (покрените SQL за подршку из supabase-migracija.sql)" }); return null; }
  if (!ticket || (!isSupportStaff(req.user) && String(ticket.user_id) !== String(req.user.id))) {
    res.status(404).json({ error: "Разговор није пронађен." });
    return null;
  }
  return ticket;
}

// Novi razgovor
app.post("/api/support", requireUser, async (req, res) => {
  const subject = String(req.body.subject || "").trim().slice(0, 150);
  const message = String(req.body.message || "").trim().slice(0, 4000);
  if (!subject || !message) {
    return res.status(400).json({ error: "Унесите наслов и текст поруке за подршку." });
  }

  const { data: ticket, error } = await supabase
    .from("support_tickets")
    .insert([{ user_id: req.user.id, subject, status: "отворен", staff_unread: true, user_unread: false }])
    .select().single();
  if (error) {
    return res.status(500).json({ error: "Порука није сачувана: " + error.message + " (покрените SQL за подршку из supabase-migracija.sql)" });
  }
  const { error: msgError } = await supabase
    .from("support_messages").insert([{ ticket_id: ticket.id, sender_id: req.user.id, is_staff: false, body: message }]);
  if (msgError) return res.status(500).json({ error: msgError.message });

  notifySupportByEmail(`[elDnevnik podrška] ${subject}`, `${req.user.full_name || req.user.username} (${req.user.role}):\n\n${message}`);
  return res.status(201).json({ success: true, ticket });
});

// Lista razgovora (osoblje vidi sve, ostali samo svoje)
app.get("/api/support/tickets", requireUser, async (req, res) => {
  let query = supabase.from("support_tickets").select("*").order("updated_at", { ascending: false }).limit(200);
  const staff = isSupportStaff(req.user);
  if (!staff) query = query.eq("user_id", req.user.id);
  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message + " (покрените SQL за подршку из supabase-migracija.sql)" });

  let names = new Map();
  if (staff && data?.length) {
    const ids = [...new Set(data.map((t) => t.user_id))];
    const { data: people } = await supabase.from("profiles").select("id, full_name, username, role").in("id", ids);
    names = new Map((people || []).map((p) => [String(p.id), p]));
  }
  const tickets = (data || []).map((t) => ({
    ...t,
    unread: staff ? Boolean(t.staff_unread) : Boolean(t.user_unread),
    author: staff ? (names.get(String(t.user_id)) || null) : null
  }));
  return res.json({ tickets, is_staff: staff });
});

app.get("/api/support/unread", requireUser, async (req, res) => {
  const staff = isSupportStaff(req.user);
  let query = supabase.from("support_tickets").select("id", { count: "exact", head: true });
  query = staff ? query.eq("staff_unread", true) : query.eq("user_id", req.user.id).eq("user_unread", true);
  const { count, error } = await query;
  if (error) return res.json({ unread: 0 });
  return res.json({ unread: count || 0 });
});

// Jedan razgovor sa porukama (otvaranje ga označava kao pročitan)
app.get("/api/support/tickets/:ticketId", requireUser, async (req, res) => {
  const ticket = await loadTicketForUser(req, res);
  if (!ticket) return;
  const staff = isSupportStaff(req.user);
  const { data: messages, error } = await supabase
    .from("support_messages").select("*").eq("ticket_id", ticket.id).order("created_at", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });

  const flag = staff ? "staff_unread" : "user_unread";
  if (ticket[flag]) await supabase.from("support_tickets").update({ [flag]: false }).eq("id", ticket.id);

  const { data: author } = await supabase.from("profiles").select("id, full_name, username, role").eq("id", ticket.user_id).maybeSingle();
  return res.json({ ticket: { ...ticket, [flag]: false }, author, messages: messages || [], is_staff: staff });
});

// Odgovor / nova poruka u razgovoru
app.post("/api/support/tickets/:ticketId/messages", requireUser, async (req, res) => {
  const ticket = await loadTicketForUser(req, res);
  if (!ticket) return;
  const body = String(req.body.message || "").trim().slice(0, 4000);
  if (!body) return res.status(400).json({ error: "Унесите поруку." });
  const staff = isSupportStaff(req.user);

  const { data: message, error } = await supabase
    .from("support_messages")
    .insert([{ ticket_id: ticket.id, sender_id: req.user.id, is_staff: staff, body }])
    .select().single();
  if (error) return res.status(500).json({ error: error.message });

  await supabase.from("support_tickets").update({
    updated_at: new Date().toISOString(),
    status: staff ? "одговорен" : "отворен",
    staff_unread: !staff,
    user_unread: staff
  }).eq("id", ticket.id);

  if (!staff) notifySupportByEmail(`[elDnevnik podrška] Нова порука: ${ticket.subject}`, `${req.user.full_name || req.user.username}:\n\n${body}`);
  return res.status(201).json({ message });
});

// Zatvaranje / ponovno otvaranje
app.patch("/api/support/tickets/:ticketId", requireUser, async (req, res) => {
  const ticket = await loadTicketForUser(req, res);
  if (!ticket) return;
  const status = req.body.status === "затворен" ? "затворен" : "отворен";
  const { data, error } = await supabase.from("support_tickets").update({ status, updated_at: new Date().toISOString() }).eq("id", ticket.id).select().single();
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ ticket: data });
});

// ============================================================================
// GREŠKE I POKRETANJE
// ============================================================================

app.use("/api", (req, res) => res.status(404).json({ error: "Рута не постоји." }));

// Sve nepoznate web stranice vode na prilagođenu 404 stranicu.
app.use((req, res, next) => {
  if ((req.method === "GET" || req.method === "HEAD") && req.accepts("html")) {
    return res.redirect(302, "/404/");
  }
  return res.status(404).end();
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error("Neobrađena greška:", err);
  if (res.headersSent) return;
  const status = err.type === "entity.parse.failed" ? 400 : err.status || 500;
  res.status(status).json({ error: status === 400 ? "Неисправан захтев." : "Грешка на серверу." });
});

process.on("unhandledRejection", (reason) => console.error("unhandledRejection:", reason));

// Lokalno (npm start) pokreće server; na Vercel-u se samo izvozi Express aplikacija.
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`elDnevnik server aktivan na http://localhost:${PORT}`);
  });
}

module.exports = app;
