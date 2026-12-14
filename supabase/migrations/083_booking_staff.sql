-- ============================================================
-- 083_booking_staff.sql: staff and rooms for bookings
--
-- booking_staff  the people (or rooms, chairs) who take appointments.
--                Each sees one customer at a time. work_days limits the
--                days they take bookings (inside the business's opening
--                hours); service_ids limits which services they do
--                (empty = all services).
-- bookings       staff_id + staff_name (copied in, like service_name).
-- booking_chats  staff_pick: the customer's choice in the chat, a staff
--                id or 'any'.
--
-- With no staff added, booking works exactly as before (the shared
-- "appointments at the same time" capacity). Once staff exist,
-- book_staff_slot books the first free person from the candidates under
-- the same per-account lock as book_slot. Bookings made before staff
-- existed (no staff_id) still take one person's place.
-- Idempotent: safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS booking_staff (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  work_days    text[] NOT NULL DEFAULT ARRAY['mon','tue','wed','thu','fri','sat','sun']::text[]
               CHECK (work_days <@ ARRAY['mon','tue','wed','thu','fri','sat','sun']::text[]),
  service_ids  uuid[] NOT NULL DEFAULT '{}'::uuid[],
  is_active    boolean NOT NULL DEFAULT true,
  sort_order   integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_staff_account_idx ON booking_staff (account_id, sort_order);

DROP TRIGGER IF EXISTS set_updated_at ON booking_staff;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON booking_staff FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE booking_staff ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS booking_staff_select ON booking_staff;
CREATE POLICY booking_staff_select ON booking_staff FOR SELECT USING (is_account_member(account_id));
REVOKE ALL ON booking_staff FROM anon;
REVOKE INSERT, UPDATE, DELETE ON booking_staff FROM authenticated;
GRANT SELECT ON booking_staff TO authenticated;
GRANT ALL ON booking_staff TO service_role;

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS staff_id uuid REFERENCES booking_staff(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS staff_name text NOT NULL DEFAULT '';
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_staff_name_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_staff_name_check CHECK (char_length(staff_name) <= 40);
CREATE INDEX IF NOT EXISTS bookings_staff_idx ON bookings (staff_id, starts_at) WHERE staff_id IS NOT NULL;

ALTER TABLE booking_chats ADD COLUMN IF NOT EXISTS staff_pick text;
ALTER TABLE booking_chats DROP CONSTRAINT IF EXISTS booking_chats_staff_pick_check;
ALTER TABLE booking_chats ADD CONSTRAINT booking_chats_staff_pick_check CHECK (staff_pick IS NULL OR char_length(staff_pick) <= 36);

-- Is this person free over [p_start, p_end)? Counts live bookings only.
CREATE OR REPLACE FUNCTION public.booking_staff_free(
  p_account_id uuid, p_staff_id uuid, p_start timestamptz, p_end timestamptz, p_except uuid
) RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM bookings
     WHERE account_id = p_account_id
       AND staff_id = p_staff_id
       AND (p_except IS NULL OR id <> p_except)
       AND (status IN ('pending','confirmed') OR (status = 'awaiting_deposit' AND hold_expires_at > now()))
       AND starts_at < p_end
       AND ends_at > p_start
  );
$$;

-- People with room over [p_start, p_end): free active staff minus live
-- bookings that have no staff (made before staff existed).
CREATE OR REPLACE FUNCTION public.booking_staff_room(
  p_account_id uuid, p_start timestamptz, p_end timestamptz, p_except uuid
) RETURNS integer
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT
    (SELECT count(*)::integer FROM booking_staff s
      WHERE s.account_id = p_account_id AND s.is_active
        AND booking_staff_free(p_account_id, s.id, p_start, p_end, p_except))
    -
    (SELECT count(*)::integer FROM bookings
      WHERE account_id = p_account_id
        AND staff_id IS NULL
        AND (p_except IS NULL OR id <> p_except)
        AND (status IN ('pending','confirmed') OR (status = 'awaiting_deposit' AND hold_expires_at > now()))
        AND starts_at < p_end
        AND ends_at > p_start);
$$;
REVOKE ALL ON FUNCTION public.booking_staff_free(uuid, uuid, timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.booking_staff_room(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.booking_staff_free(uuid, uuid, timestamptz, timestamptz, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.booking_staff_room(uuid, timestamptz, timestamptz, uuid) TO service_role;

-- Book the first free person from p_staff_ids (in order). Returns the
-- booking id, or NULL when none of them is free any more.
CREATE OR REPLACE FUNCTION public.book_staff_slot(
  p_account_id uuid,
  p_contact_id uuid,
  p_conversation_id uuid,
  p_service_id uuid,
  p_service_name text,
  p_duration integer,
  p_starts_at timestamptz,
  p_status text,
  p_customer_name text,
  p_customer_phone text,
  p_note text,
  p_source text,
  p_staff_ids uuid[],
  p_deposit_minor bigint,
  p_hold_minutes integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ends timestamptz := p_starts_at + make_interval(mins => p_duration);
  v_staff booking_staff%ROWTYPE;
  v_pick uuid;
  v_number integer;
  v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('book_slot:' || p_account_id::text, 0));
  IF booking_staff_room(p_account_id, p_starts_at, v_ends, NULL) < 1 THEN
    RETURN NULL;
  END IF;
  FOREACH v_pick IN ARRAY coalesce(p_staff_ids, '{}'::uuid[]) LOOP
    SELECT * INTO v_staff FROM booking_staff
     WHERE id = v_pick AND account_id = p_account_id AND is_active;
    IF FOUND AND booking_staff_free(p_account_id, v_staff.id, p_starts_at, v_ends, NULL) THEN
      INSERT INTO booking_settings (account_id) VALUES (p_account_id)
      ON CONFLICT (account_id) DO NOTHING;
      UPDATE booking_settings
         SET last_booking_number = last_booking_number + 1
       WHERE account_id = p_account_id
      RETURNING last_booking_number INTO v_number;
      INSERT INTO bookings (account_id, booking_number, contact_id, conversation_id, service_id, service_name,
                            duration_minutes, starts_at, ends_at, status, customer_name, customer_phone, note, source,
                            deposit_minor, hold_expires_at, staff_id, staff_name)
      VALUES (p_account_id, v_number, p_contact_id, p_conversation_id, p_service_id, p_service_name,
              p_duration, p_starts_at, v_ends, p_status, coalesce(p_customer_name, ''), coalesce(p_customer_phone, ''),
              coalesce(p_note, ''), p_source, GREATEST(coalesce(p_deposit_minor, 0), 0),
              CASE WHEN p_status = 'awaiting_deposit'
                   THEN now() + make_interval(mins => GREATEST(coalesce(p_hold_minutes, 30), 1)) END,
              v_staff.id, left(v_staff.name, 40))
      RETURNING id INTO v_id;
      RETURN v_id;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.book_staff_slot(uuid, uuid, uuid, uuid, text, integer, timestamptz, text, text, text, text, text, uuid[], bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.book_staff_slot(uuid, uuid, uuid, uuid, text, integer, timestamptz, text, text, text, text, text, uuid[], bigint, integer) TO service_role;

-- 081's deposit confirmation, now checking the booked person's own
-- diary when a late payment tries to take the time back.
CREATE OR REPLACE FUNCTION public.confirm_booking_deposit(
  p_account_id uuid,
  p_payment_request_id uuid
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
   WHERE account_id = p_account_id AND payment_request_id = p_payment_request_id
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
REVOKE ALL ON FUNCTION public.confirm_booking_deposit(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_booking_deposit(uuid, uuid) TO service_role;

-- Joining another account by invitation is refused while the old account
-- still holds data: add booking_staff to that guard.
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
