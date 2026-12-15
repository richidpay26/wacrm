-- ============================================================
-- 084_subscriptions.sql: monthly subscription with a free trial
--
-- account_plans gains:
--   billing_mode   'managed' (default; businesses the platform created
--                  by hand keep their commission invoices and are never
--                  asked to subscribe) or 'subscription' (self sign-ups).
--   trial_ends_at  end of the free trial.
--   paid_until     end of the last paid month.
--   auto_renew     charge the saved card when paid_until comes round.
-- Access runs to the later of trial_ends_at and paid_until, then 3 days
-- of grace; after that the WhatsApp bots stop (the app decides, nothing
-- here deletes data).
--
-- billing_cards          the reusable Paystack card authorisation per
--                        business, encrypted by the app. Server only.
-- subscription_payments  every checkout and renewal attempt. Members
--                        can read their own.
-- extend_subscription()  marks a payment paid and adds one month in a
--                        single locked step, so two confirmations can
--                        never both extend or lose a month.
--
-- Existing account_plans rows become 'managed': nothing changes for them.
-- Idempotent: safe to run more than once.
-- ============================================================

ALTER TABLE account_plans ADD COLUMN IF NOT EXISTS billing_mode text NOT NULL DEFAULT 'managed';
ALTER TABLE account_plans DROP CONSTRAINT IF EXISTS account_plans_billing_mode_check;
ALTER TABLE account_plans ADD CONSTRAINT account_plans_billing_mode_check CHECK (billing_mode IN ('managed', 'subscription'));
ALTER TABLE account_plans ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz;
ALTER TABLE account_plans ADD COLUMN IF NOT EXISTS paid_until timestamptz;
ALTER TABLE account_plans ADD COLUMN IF NOT EXISTS auto_renew boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS account_plans_renewal_idx
  ON account_plans (paid_until) WHERE billing_mode = 'subscription';

CREATE TABLE IF NOT EXISTS billing_cards (
  account_id        uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  authorization_enc text NOT NULL,
  email             text NOT NULL CHECK (char_length(email) <= 320),
  last4             text CHECK (last4 ~ '^[0-9]{4}$'),
  brand             text CHECK (char_length(brand) <= 40),
  exp_month         text CHECK (char_length(exp_month) <= 2),
  exp_year          text CHECK (char_length(exp_year) <= 4),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE billing_cards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing_cards FROM anon, authenticated;
GRANT ALL ON billing_cards TO service_role;
DROP TRIGGER IF EXISTS set_updated_at ON billing_cards;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON billing_cards
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TABLE IF NOT EXISTS subscription_payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  reference    text NOT NULL UNIQUE CHECK (reference ~ '^wcs_[a-f0-9]{18}$'),
  kind         text NOT NULL CHECK (kind IN ('checkout', 'renewal')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency     text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  renews_from  timestamptz,
  attempt      integer NOT NULL DEFAULT 1 CHECK (attempt BETWEEN 1 AND 10),
  period_start timestamptz,
  period_end   timestamptz,
  failure      text CHECK (char_length(failure) <= 300),
  paid_at      timestamptz,
  created_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS subscription_payments_account_idx ON subscription_payments (account_id, created_at DESC);
-- One renewal attempt per number per paid_until: a second cron run at
-- the same moment cannot charge the card twice.
CREATE UNIQUE INDEX IF NOT EXISTS subscription_payments_renewal_once
  ON subscription_payments (account_id, renews_from, attempt) WHERE kind = 'renewal';
ALTER TABLE subscription_payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members read their subscription payments" ON subscription_payments;
CREATE POLICY "Members read their subscription payments" ON subscription_payments
  FOR SELECT USING (is_account_member(account_id));
REVOKE ALL ON subscription_payments FROM anon;
REVOKE INSERT, UPDATE, DELETE ON subscription_payments FROM authenticated;
GRANT SELECT ON subscription_payments TO authenticated;
GRANT ALL ON subscription_payments TO service_role;

CREATE OR REPLACE FUNCTION public.extend_subscription(p_payment uuid)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account uuid;
  v_until timestamptz;
BEGIN
  UPDATE subscription_payments
     SET status = 'paid', paid_at = now(), failure = NULL
   WHERE id = p_payment AND status IN ('pending', 'failed')
  RETURNING account_id INTO v_account;
  IF v_account IS NULL THEN
    RETURN NULL;
  END IF;

  -- A month paid during the trial starts when the trial ends; a late
  -- payment starts today, so the grace days are not charged for.
  UPDATE account_plans
     SET paid_until = greatest(now(), coalesce(paid_until, '-infinity'), coalesce(trial_ends_at, '-infinity')) + interval '1 month'
   WHERE account_id = v_account
  RETURNING paid_until INTO v_until;

  UPDATE subscription_payments
     SET period_start = v_until - interval '1 month', period_end = v_until
   WHERE id = p_payment;
  RETURN v_until;
END;
$$;
REVOKE ALL ON FUNCTION public.extend_subscription(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.extend_subscription(uuid) TO service_role;

-- Joining another account by invitation is refused while the old account
-- still holds data: add billing_cards and subscription_payments.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM payment_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM payment_requests WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ordering_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM menu_categories WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM menu_items WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM orders WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM order_items WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM riders WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM expenses WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM account_plans WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM commission_invoices WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM booking_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM booking_services WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM bookings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM booking_chats WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM booking_staff WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM billing_cards WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM subscription_payments WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
