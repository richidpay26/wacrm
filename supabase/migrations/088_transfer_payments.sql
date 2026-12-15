-- ============================================================
-- 088_transfer_payments.sql: card or bank transfer, chosen in the chat
--
-- payment_options   one row per account. transfer_enabled + transfer_details:
--                   the bank details the bot sends when a customer picks
--                   bank transfer. card_link_by_staff: when true, a customer
--                   who picks card waits on the dashboard until the team
--                   taps "Send card link"; when false the bot sends the
--                   link itself (the old behaviour).
-- orders            payment_method may now be 'transfer'. A transfer order
--                   waits as awaiting_payment until the team marks it paid.
-- bookings          deposit_method: how the customer chose to pay the
--                   deposit ('card' or 'transfer').
--
-- mark_booking_deposit_paid: the team saw the transfer arrive. Same rule as
-- confirm_booking_deposit (083), found by booking id instead of payment.
-- Idempotent: safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS payment_options (
  account_id          uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  transfer_enabled    boolean NOT NULL DEFAULT false,
  transfer_details    text NOT NULL DEFAULT '',
  card_link_by_staff  boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE payment_options DROP CONSTRAINT IF EXISTS payment_options_details_check;
ALTER TABLE payment_options ADD CONSTRAINT payment_options_details_check CHECK (char_length(transfer_details) <= 600);

DROP TRIGGER IF EXISTS set_updated_at ON payment_options;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON payment_options FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE payment_options ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payment_options_select ON payment_options;
CREATE POLICY payment_options_select ON payment_options FOR SELECT USING (is_account_member(account_id));

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_method_check
  CHECK (payment_method IN ('online', 'cash', 'transfer'));

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS deposit_method text;
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_deposit_method_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_deposit_method_check
  CHECK (deposit_method IS NULL OR deposit_method IN ('card', 'transfer'));

CREATE OR REPLACE FUNCTION public.mark_booking_deposit_paid(
  p_account_id uuid,
  p_booking_id uuid
)
RETURNS TABLE (booking_id uuid, outcome text, new_status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_b bookings%ROWTYPE;
  v_status text;
  v_capacity integer;
  v_room boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('book_slot:' || p_account_id::text, 0));
  SELECT * INTO v_b FROM bookings
   WHERE account_id = p_account_id AND id = p_booking_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT CASE WHEN auto_confirm THEN 'confirmed' ELSE 'pending' END, capacity
    INTO v_status, v_capacity
    FROM booking_settings WHERE account_id = p_account_id;
  v_status := coalesce(v_status, 'confirmed');

  IF v_b.deposit_paid_at IS NULL THEN
    UPDATE bookings SET deposit_paid_at = now() WHERE id = v_b.id;
  END IF;

  IF v_b.status IN ('pending','confirmed','completed') THEN
    RETURN QUERY SELECT v_b.id, 'booked'::text, v_b.status;
    RETURN;
  END IF;

  IF v_b.staff_id IS NOT NULL THEN
    v_room := booking_staff_free(p_account_id, v_b.staff_id, v_b.starts_at, v_b.ends_at, v_b.id)
              AND booking_staff_room(p_account_id, v_b.starts_at, v_b.ends_at, v_b.id) >= 1;
  ELSE
    v_room := booking_places_taken(p_account_id, v_b.starts_at, v_b.ends_at, v_b.id) < GREATEST(coalesce(v_capacity, 1), 1);
  END IF;

  IF v_b.status = 'awaiting_deposit' OR (v_b.status = 'expired' AND v_b.starts_at > now() AND v_room) THEN
    UPDATE bookings SET status = v_status, hold_expires_at = NULL WHERE id = v_b.id;
    RETURN QUERY SELECT v_b.id, 'booked'::text, v_status;
    RETURN;
  END IF;

  RETURN QUERY SELECT v_b.id, 'late'::text, v_b.status;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_booking_deposit_paid(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_booking_deposit_paid(uuid, uuid) TO service_role;

-- Joining another account by invitation is refused while the old account
-- still holds data: add payment_options to that guard (latest body: 084).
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
    UNION ALL SELECT 1 FROM payment_options WHERE account_id = v_old_account_id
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
