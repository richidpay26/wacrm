-- ============================================================
-- 075: Platform console (businesses, commission invoices)
--
-- * platform_admins: who runs the platform. Only the server (service
--   role) reads it; every /platform page and /api/platform route checks
--   it and answers 404 to anyone else.
-- * account_plans: one row per business the platform manages. Kind of
--   business (restaurant: ordering-first menu, or the full CRM) and the
--   commission rate in basis points (500 = 5%). Members can read their
--   own plan; only the server writes it.
-- * commission_invoices: one per business, month and currency.
--   Commission = rate x food total of the month's completed orders
--   (delivery fees excluded). Account admins can read their own; only
--   the server writes.
--
-- After running this file, make yourself the platform admin (use the
-- email you sign in to the CRM with):
--
--   INSERT INTO platform_admins (user_id)
--   SELECT id FROM auth.users WHERE email = 'you@example.com'
--   ON CONFLICT DO NOTHING;
--
-- Idempotent: safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS platform_admins (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE platform_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON platform_admins FROM anon, authenticated;
GRANT ALL ON platform_admins TO service_role;

CREATE TABLE IF NOT EXISTS account_plans (
  account_id     uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  business_type  text NOT NULL DEFAULT 'crm' CHECK (business_type IN ('crm', 'restaurant')),
  commission_bps integer NOT NULL DEFAULT 0 CHECK (commission_bps BETWEEN 0 AND 5000),
  created_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE account_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members read their plan" ON account_plans;
CREATE POLICY "Members read their plan" ON account_plans
  FOR SELECT USING (is_account_member(account_id));
REVOKE ALL ON account_plans FROM anon;
REVOKE INSERT, UPDATE, DELETE ON account_plans FROM authenticated;
GRANT SELECT ON account_plans TO authenticated;
GRANT ALL ON account_plans TO service_role;
DROP TRIGGER IF EXISTS set_updated_at ON account_plans;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON account_plans
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE SEQUENCE IF NOT EXISTS commission_invoice_seq;
GRANT USAGE ON SEQUENCE commission_invoice_seq TO service_role;

CREATE TABLE IF NOT EXISTS commission_invoices (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  number             text NOT NULL UNIQUE
                       DEFAULT ('INV-' || lpad(nextval('commission_invoice_seq')::text, 5, '0')),
  period             date NOT NULL CHECK (extract(day FROM period) = 1),
  currency           text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  orders_count       integer NOT NULL CHECK (orders_count >= 0),
  base_minor         bigint NOT NULL CHECK (base_minor >= 0),
  rate_bps           integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 5000),
  amount_minor       bigint NOT NULL CHECK (amount_minor >= 0),
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'void')),
  due_on             date NOT NULL,
  paid_at            timestamptz,
  paid_method        text CHECK (paid_method IN ('paystack', 'manual')),
  paid_note          text CHECK (char_length(paid_note) <= 200),
  paystack_reference text UNIQUE,
  created_by         uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, period, currency)
);
CREATE INDEX IF NOT EXISTS commission_invoices_account_idx ON commission_invoices (account_id, period DESC);
CREATE INDEX IF NOT EXISTS commission_invoices_open_idx ON commission_invoices (status) WHERE status = 'open';
ALTER TABLE commission_invoices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read their invoices" ON commission_invoices;
CREATE POLICY "Admins read their invoices" ON commission_invoices
  FOR SELECT USING (is_account_member(account_id, 'admin'));
REVOKE ALL ON commission_invoices FROM anon;
REVOKE INSERT, UPDATE, DELETE ON commission_invoices FROM authenticated;
GRANT SELECT ON commission_invoices TO authenticated;
GRANT ALL ON commission_invoices TO service_role;
DROP TRIGGER IF EXISTS set_updated_at ON commission_invoices;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON commission_invoices
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Joining another account deletes the old one: refuse while it still
-- has a plan or invoices, like every other table.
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
