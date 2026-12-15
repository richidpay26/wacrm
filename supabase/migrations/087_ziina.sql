-- ============================================================
-- 087: Ziina as a second payment gateway
--
-- Each business connects ONE gateway in Settings, Payments: Paystack
-- (Ghana, Nigeria, Kenya, South Africa...) or Ziina (UAE, AED). Every
-- payment link, order checkout and booking deposit then goes through it.
--
-- payment_configs.provider        'paystack' or 'ziina'.
-- payment_configs.webhook_secret  Ziina webhook signing secret (AES-256-GCM
--                                 encrypted, like secret_key). Optional:
--                                 payments are also confirmed by the
--                                 customer's return page and the re-check.
-- payment_configs.test_mode       Ziina has no test keys: a flag on each
--                                 payment instead. On while a business tries
--                                 it out; no money moves.
-- payment_requests.provider       which gateway the link was made with, so a
--                                 link is never checked against the other
--                                 gateway after a business switches.
-- payment_requests.provider_ref   the gateway's own id for the checkout
--                                 (Ziina payment intent id). Paystack uses
--                                 our reference, so it stays null there.
--
-- Idempotent: safe to run more than once.
-- ============================================================

ALTER TABLE payment_configs DROP CONSTRAINT IF EXISTS payment_configs_provider_check;
ALTER TABLE payment_configs ADD CONSTRAINT payment_configs_provider_check CHECK (provider IN ('paystack', 'ziina'));
ALTER TABLE payment_configs ADD COLUMN IF NOT EXISTS webhook_secret text;
ALTER TABLE payment_configs ADD COLUMN IF NOT EXISTS test_mode boolean NOT NULL DEFAULT false;

ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS provider_ref text;
CREATE INDEX IF NOT EXISTS payment_requests_provider_ref_idx
  ON payment_requests (provider, provider_ref) WHERE provider_ref IS NOT NULL;
