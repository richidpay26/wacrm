-- ============================================================
-- 076: WhatsApp Embedded Signup + coexistence
--
-- A business can now connect its number with Meta's "Connect
-- WhatsApp" popup instead of pasting IDs and a token. These columns
-- record how the number was connected and, for numbers that stay on
-- the WhatsApp Business app at the same time ("coexistence"), the
-- one-time contacts and chat-history import.
--
--   connected_via        manual | embedded_signup
--   meta_business_id     the customer's Meta business portfolio id
--   two_step_pin         the PIN we set when registering the number,
--                        AES-256-GCM encrypted like access_token
--   is_coexistence       number is also live in the WhatsApp Business app
--   es_onboarded_at      first Embedded Signup completion (Meta caps new
--                        businesses per rolling 7 days; the platform
--                        console counts these)
--   contacts_sync_requested_at / history_sync_requested_at
--                        when we asked Meta for the one-time imports
--                        (allowed once each, within 24h of onboarding)
--   history_sync_status  pending | importing | done | declined | failed
--
-- Server-only writes, like the rest of the table (migration 067).
-- Idempotent.
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS connected_via text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS meta_business_id text,
  ADD COLUMN IF NOT EXISTS two_step_pin text,
  ADD COLUMN IF NOT EXISTS is_coexistence boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS es_onboarded_at timestamptz,
  ADD COLUMN IF NOT EXISTS contacts_sync_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS history_sync_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS history_sync_status text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_config_connected_via_check') THEN
    ALTER TABLE whatsapp_config ADD CONSTRAINT whatsapp_config_connected_via_check
      CHECK (connected_via IN ('manual', 'embedded_signup'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_config_history_sync_status_check') THEN
    ALTER TABLE whatsapp_config ADD CONSTRAINT whatsapp_config_history_sync_status_check
      CHECK (history_sync_status IS NULL OR history_sync_status IN ('pending', 'importing', 'done', 'declined', 'failed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS whatsapp_config_es_onboarded_idx
  ON whatsapp_config (es_onboarded_at) WHERE es_onboarded_at IS NOT NULL;
