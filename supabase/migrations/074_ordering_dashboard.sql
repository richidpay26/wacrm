-- ============================================================
-- 074: business dashboard for ordering.
--
--   ordering_settings.timezone       IANA zone ("Asia/Dubai"): "today",
--                                    daily reports and opening hours use it.
--   ordering_settings.opening_hours  null = always open, else
--                                    {"mon":[["09:00","22:00"]], ...}; a day
--                                    missing or [] is closed; "18:00"-"02:00"
--                                    runs past midnight.
--   ordering_settings.closed_message what customers are told when closed.
--   orders.cash_settled_at/_by       a rider's cash for this order was
--                                    handed in (Accounting).
--   expenses                         money out, for a simple profit line.
--   ordering_customers()             per-customer totals for the Customers page.
-- ============================================================

ALTER TABLE ordering_settings
  ADD COLUMN IF NOT EXISTS timezone       text NOT NULL DEFAULT 'UTC' CHECK (char_length(timezone) BETWEEN 1 AND 64),
  ADD COLUMN IF NOT EXISTS opening_hours  jsonb CHECK (opening_hours IS NULL OR jsonb_typeof(opening_hours) = 'object'),
  ADD COLUMN IF NOT EXISTS closed_message text NOT NULL DEFAULT '' CHECK (char_length(closed_message) <= 300);

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS cash_settled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cash_settled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

-- Reports read an account's orders by when they were placed.
CREATE INDEX IF NOT EXISTS orders_account_placed_idx ON orders (account_id, placed_at) WHERE placed_at IS NOT NULL;
-- Cash still with riders.
CREATE INDEX IF NOT EXISTS orders_unsettled_cash_idx ON orders (account_id, rider_id)
  WHERE status = 'completed' AND payment_method = 'cash' AND cash_settled_at IS NULL AND rider_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS expenses (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  spent_on      date NOT NULL,
  category      text NOT NULL CHECK (category IN ('ingredients','packaging','rider','staff','rent','utilities','marketing','other')),
  description   text NOT NULL DEFAULT '' CHECK (char_length(description) <= 200),
  amount_minor  bigint NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 100000000000),
  currency      text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS expenses_account_day_idx ON expenses (account_id, spent_on);

ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expenses_select ON expenses;
CREATE POLICY expenses_select ON expenses FOR SELECT USING (is_account_member(account_id));
REVOKE ALL ON expenses FROM anon;
REVOKE INSERT, UPDATE, DELETE ON expenses FROM authenticated;
GRANT SELECT ON expenses TO authenticated;
GRANT ALL ON expenses TO service_role;

-- Per-customer totals. SECURITY INVOKER: row-level security on orders
-- and contacts still applies, so a member only ever sees their account.
-- Spend counts placed orders that were not cancelled.
CREATE OR REPLACE FUNCTION public.ordering_customers(
  p_account_id uuid,
  p_search     text DEFAULT '',
  p_sort       text DEFAULT 'spend',
  p_limit      integer DEFAULT 50,
  p_offset     integer DEFAULT 0
)
RETURNS TABLE (
  contact_id      uuid,
  name            text,
  phone           text,
  orders_count    bigint,
  spend_minor     bigint,
  first_order_at  timestamptz,
  last_order_at   timestamptz,
  conversation_id uuid,
  total_count     bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH agg AS (
    SELECT o.contact_id,
           count(*)                    AS orders_count,
           sum(o.total_minor)::bigint  AS spend_minor,
           min(o.placed_at)            AS first_order_at,
           max(o.placed_at)            AS last_order_at,
           (array_agg(o.conversation_id ORDER BY o.placed_at DESC))[1] AS conversation_id
    FROM orders o
    WHERE o.account_id = p_account_id
      AND o.placed_at IS NOT NULL
      AND o.status <> 'cancelled'
    GROUP BY o.contact_id
  ),
  rows AS (
    SELECT a.*, c.name, c.phone
    FROM agg a
    JOIN contacts c ON c.id = a.contact_id AND c.account_id = p_account_id
    WHERE coalesce(p_search, '') = ''
       OR c.name ILIKE '%' || p_search || '%'
       OR regexp_replace(c.phone, '\D', '', 'g') LIKE '%' || regexp_replace(p_search, '\D', '', 'g') || '%'
         AND regexp_replace(p_search, '\D', '', 'g') <> ''
  )
  SELECT r.contact_id, r.name, r.phone, r.orders_count, r.spend_minor, r.first_order_at, r.last_order_at,
         r.conversation_id, count(*) OVER () AS total_count
  FROM rows r
  ORDER BY
    CASE WHEN p_sort = 'orders' THEN r.orders_count END DESC NULLS LAST,
    CASE WHEN p_sort = 'recent' THEN r.last_order_at END DESC NULLS LAST,
    CASE WHEN p_sort = 'spend' THEN r.spend_minor END DESC NULLS LAST,
    r.last_order_at DESC
  LIMIT least(greatest(p_limit, 1), 200)
  OFFSET greatest(p_offset, 0);
$$;
REVOKE ALL ON FUNCTION public.ordering_customers(uuid, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ordering_customers(uuid, text, text, integer, integer) TO authenticated, service_role;

-- Joining another account deletes the old one: refuse while it still
-- has expenses, like every other table.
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
