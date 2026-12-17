-- Pokreni u Supabase SQL Editoru (jednom)
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS totp_secret text,
  ADD COLUMN IF NOT EXISTS totp_enabled boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN profiles.totp_secret IS 'Base32 TOTP secret (Google Authenticator)';
COMMENT ON COLUMN profiles.totp_enabled IS 'Da li je 2FA aktivna za nalog';
