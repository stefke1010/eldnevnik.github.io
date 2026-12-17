// Runtime 2FA patch: preuzima originalni server.js iz git istorije i ubacuje 2FA
const https = require("https");
const Module = require("module");
const path = require("path");
const fs = require("fs");

const ORIGINAL_SHA = "f59d1233660b81891707067187e4a7feeb2815b7";
const RAW_URL =
  "https://raw.githubusercontent.com/stefke1010/eldnevnik.github.io/" +
  ORIGINAL_SHA +
  "/server.js";

function fetchText(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return resolve(fetchText(res.headers.location));
        }
        if (res.statusCode !== 200) {
          reject(new Error("HTTP " + res.statusCode + " za " + url));
          res.resume();
          return;
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      })
      .on("error", reject);
  });
}

function apply2faPatch(src) {
  // 1) requires
  const reqNeedle = 'const { createClient } = require("@supabase/supabase-js");';
  if (!src.includes(reqNeedle)) throw new Error("require marker missing");
  if (!src.includes('require("./totp")')) {
    src = src.replace(
      reqNeedle,
      reqNeedle +
        '\nconst { generateTotpSecret, verifyTotp, createTempTokenHelpers } = require("./totp");\n' +
        'const { register2fa, maybeRequire2fa } = require("./routes-2fa");'
    );
  }

  // 2) temp token helpers after SESSION_SECRET check
  if (!src.includes("signTemp2faToken")) {
    const secretEnd = "process.exit(1);\n}";
    const idx = src.indexOf("if (SESSION_SECRET.length < 32)");
    if (idx < 0) throw new Error("SESSION_SECRET check missing");
    const end = src.indexOf(secretEnd, idx);
    if (end < 0) throw new Error("SESSION_SECRET exit missing");
    const insertAt = end + secretEnd.length;
    src =
      src.slice(0, insertAt) +
      '\n\nconst { signTemp2faToken, verifyTemp2faToken } = createTempTokenHelpers(SESSION_SECRET);\n' +
      src.slice(insertAt);
  }

  // 3) login 2FA gate before loadPermissions (password login only — first occurrence)
  const loginGate =
    "    // 2FA: ako je uključena, traži kod umesto pune sesije\n" +
    "    if (await maybeRequire2fa(user, res, { supabase, signTemp2faToken })) return;\n\n";
  if (!src.includes("maybeRequire2fa(user, res")) {
    const marker =
      '    const { permissions, error: permError } = await loadPermissions(user.id);\n' +
      '    if (permError) {\n' +
      '      return res.status(500).json({ error: "Грешка при учитавању дозвола." });\n' +
      '    }\n\n' +
      '    const { password_hash, ...safeUser } = user;\n' +
      '    return res.json({ user: await attachGender(safeUser), permissions, token: signToken(user.id) });\n' +
      '  } catch (err) {\n' +
      '    console.error("Login error:", err);\n' +
      '    return res.status(500).json({ error: "Грешка на серверу при пријави." });\n' +
      '  }\n});';
    if (!src.includes(marker)) throw new Error("login success block missing");
    src = src.replace(
      marker,
      loginGate +
        '    const { permissions, error: permError } = await loadPermissions(user.id);\n' +
        '    if (permError) {\n' +
        '      return res.status(500).json({ error: "Грешка при учитавању дозвола." });\n' +
        '    }\n\n' +
        '    const { password_hash, ...safeUser } = user;\n' +
        '    return res.json({ user: await attachGender(safeUser), permissions, token: signToken(user.id) });\n' +
        '  } catch (err) {\n' +
        '    console.error("Login error:", err);\n' +
        '    return res.status(500).json({ error: "Грешка на серверу при пријави." });\n' +
        '  }\n});'
    );
  }

  // 4) register 2FA routes before API 404
  const notFound = 'app.use("/api", (req, res) => res.status(404).json({ error: "Рута не постоји." }));';
  if (!src.includes("register2fa(app")) {
    if (!src.includes(notFound)) throw new Error("API 404 marker missing");
    const reg =
      "// 2FA endpoints\n" +
      "register2fa(app, {\n" +
      "  supabase,\n" +
      "  requireUser,\n" +
      "  authRateLimit,\n" +
      "  loadPermissions,\n" +
      "  attachGender,\n" +
      "  signToken,\n" +
      "  normalizeHash,\n" +
      "  signTemp2faToken,\n" +
      "  verifyTemp2faToken,\n" +
      "  generateTotpSecret,\n" +
      "  verifyTotp\n" +
      "});\n\n";
    src = src.replace(notFound, reg + notFound);
  }

  return src;
}

async function main() {
  const cachePath = path.join("/tmp", "eldnevnik-server-" + ORIGINAL_SHA + ".js");
  let original;
  try {
    original = fs.readFileSync(cachePath, "utf8");
  } catch (_) {
    original = await fetchText(RAW_URL);
    try {
      fs.writeFileSync(cachePath, original);
    } catch (_) {}
  }
  const patched = apply2faPatch(original);
  const filename = path.join(__dirname, "server-assembled.js");
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(__dirname);
  m._compile(patched, filename);
}

main().catch((err) => {
  console.error("2FA bootstrap failed:", err);
  process.exit(1);
});
