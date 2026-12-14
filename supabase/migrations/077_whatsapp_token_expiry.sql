-- 077: when the stored WhatsApp access token stops working.
--
-- Embedded Signup gives each business a system-user token that Meta
-- expires after 60 days (the expiry is fixed by the signup
-- configuration and cannot be set to "never"). The CRM stores the
-- expiry so admins are warned in time to press Reconnect, instead of
-- replies quietly failing. NULL means the token does not expire or
-- the expiry is unknown (manual connections with a permanent token).

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS token_expires_at timestamptz;
