/**
 * 2FA routes + login helper
 */
const bcrypt = require("bcryptjs");

async function maybeRequire2fa(user, res, { supabase, signTemp2faToken }) {
  try {
    const { data: totpRow, error } = await supabase
      .from("profiles")
      .select("totp_enabled, totp_secret")
      .eq("id", user.id)
      .maybeSingle();
    if (error) {
      console.warn("2FA check:", error.message);
      return false;
    }
    if (totpRow && totpRow.totp_enabled && totpRow.totp_secret) {
      res.json({ requires2fa: true, tempToken: signTemp2faToken(user.id) });
      return true;
    }
  } catch (e) {
    console.warn("2FA check skipped:", e.message);
  }
  return false;
}

function register2fa(app, deps) {
  const {
    supabase,
    requireUser,
    authRateLimit,
    loadPermissions,
    attachGender,
    signToken,
    normalizeHash,
    signTemp2faToken,
    verifyTemp2faToken,
    generateTotpSecret,
    verifyTotp
  } = deps;

  app.post("/api/login/2fa", authRateLimit({ max: 12 }), async (req, res) => {
    try {
      const tempToken = String(req.body.tempToken || "");
      const code = String(req.body.code || "").trim();
      const userId = verifyTemp2faToken(tempToken);
      if (!userId) {
        return res.status(401).json({ error: "Сесија за 2FA је истекла. Пријавите се поново." });
      }
      if (!/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: "Унесите 6-цифрени код." });
      }

      const { data: user, error } = await supabase
        .from("profiles")
        .select("id, username, full_name, role, avatar_url, is_active, totp_secret, totp_enabled")
        .eq("id", userId)
        .maybeSingle();

      if (error || !user || !user.is_active || !user.totp_enabled || !user.totp_secret) {
        return res.status(401).json({ error: "2FA није доступна за овај налог." });
      }
      if (!verifyTotp(user.totp_secret, code)) {
        return res.status(401).json({ error: "Неисправан или истекао код." });
      }

      const { permissions, error: permError } = await loadPermissions(user.id);
      if (permError) {
        return res.status(500).json({ error: "Грешка при учитавању дозвола." });
      }

      const safeUser = {
        id: user.id,
        username: user.username,
        full_name: user.full_name,
        role: user.role,
        avatar_url: user.avatar_url,
        is_active: user.is_active
      };
      return res.json({ user: await attachGender(safeUser), permissions, token: signToken(user.id) });
    } catch (err) {
      console.error("2FA login error:", err);
      return res.status(500).json({ error: "Грешка на серверу при 2FA пријави." });
    }
  });

  app.get("/api/settings/2fa", requireUser, async (req, res) => {
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("totp_enabled")
        .eq("id", req.user.id)
        .maybeSingle();
      if (error) {
        return res.json({ enabled: false, available: false, error: error.message });
      }
      return res.json({ enabled: Boolean(data && data.totp_enabled), available: true });
    } catch (err) {
      return res.json({ enabled: false, available: false });
    }
  });

  app.post("/api/settings/2fa/setup", requireUser, async (req, res) => {
    try {
      const secret = generateTotpSecret();
      const { error } = await supabase
        .from("profiles")
        .update({ totp_secret: secret, totp_enabled: false })
        .eq("id", req.user.id);
      if (error) {
        return res.status(500).json({
          error: "Не могу да сачувам 2FA тајну. Покрените SQL миграцију (totp_secret, totp_enabled).",
          detail: error.message
        });
      }
      const label = encodeURIComponent(req.user.username || req.user.full_name || "user");
      const issuer = encodeURIComponent("elDnevnik");
      const otpauth = `otpauth://totp/${issuer}:${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
      return res.json({ secret, otpauth });
    } catch (err) {
      console.error("2FA setup error:", err);
      return res.status(500).json({ error: "Грешка при подешавању 2FA." });
    }
  });

  app.post("/api/settings/2fa/confirm", requireUser, async (req, res) => {
    try {
      const code = String(req.body.code || "").trim();
      const { data: user, error } = await supabase
        .from("profiles")
        .select("totp_secret, totp_enabled")
        .eq("id", req.user.id)
        .maybeSingle();
      if (error || !user || !user.totp_secret) {
        return res.status(400).json({ error: "Прво покрените подешавање 2FA." });
      }
      if (!verifyTotp(user.totp_secret, code)) {
        return res.status(401).json({ error: "Неисправан код. Проверите апликацију и време на уређају." });
      }
      const { error: upErr } = await supabase
        .from("profiles")
        .update({ totp_enabled: true })
        .eq("id", req.user.id);
      if (upErr) return res.status(500).json({ error: upErr.message });
      return res.json({ enabled: true });
    } catch (err) {
      console.error("2FA confirm error:", err);
      return res.status(500).json({ error: "Грешка при потврди 2FA." });
    }
  });

  app.post("/api/settings/2fa/disable", requireUser, async (req, res) => {
    try {
      const password = String(req.body.password || "");
      const code = String(req.body.code || "").trim();
      const { data: user, error } = await supabase
        .from("profiles")
        .select("password_hash, totp_secret, totp_enabled")
        .eq("id", req.user.id)
        .maybeSingle();
      if (error || !user) return res.status(404).json({ error: "Корисник није пронађен." });
      if (!user.totp_enabled) return res.json({ enabled: false });

      if (!user.password_hash || !(await bcrypt.compare(password, normalizeHash(user.password_hash)))) {
        return res.status(401).json({ error: "Погрешна лозинка." });
      }
      if (!verifyTotp(user.totp_secret, code)) {
        return res.status(401).json({ error: "Неисправан 2FA код." });
      }
      const { error: upErr } = await supabase
        .from("profiles")
        .update({ totp_enabled: false, totp_secret: null })
        .eq("id", req.user.id);
      if (upErr) return res.status(500).json({ error: upErr.message });
      return res.json({ enabled: false });
    } catch (err) {
      console.error("2FA disable error:", err);
      return res.status(500).json({ error: "Грешка при искључивању 2FA." });
    }
  });
}

module.exports = { register2fa, maybeRequire2fa };
