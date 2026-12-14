-- ============================================================
-- 079_bookings.sql: WhatsApp appointment booking
--
-- booking_settings  one row per account: on/off, the words that open the
--                   booking menu, timezone, opening hours, slot step, how
--                   many appointments can run at once, notice and how far
--                   ahead people may book, auto-confirm, reminders.
-- booking_services  what can be booked: name, length, optional price.
-- bookings          one row per appointment. service name and length are
--                   copied in, so editing a service never rewrites the past.
-- booking_chats     where a customer is in the booking chat (one per
--                   contact): the service and day they picked.
--
-- Access: any account member may read. Every write goes through server
-- routes that check the caller's role and then use the service role.
-- book_slot() takes a per-account lock, so two customers can never both
-- get the last place at the same time.
-- Idempotent: safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS booking_settings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id            uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  is_enabled            boolean NOT NULL DEFAULT false,
  business_name         text NOT NULL DEFAULT '' CHECK (char_length(business_name) <= 60),
  welcome_text          text NOT NULL DEFAULT '' CHECK (char_length(welcome_text) <= 600),
  trigger_keywords      text[] NOT NULL DEFAULT ARRAY['book','appointment','booking']::text[],
  timezone              text NOT NULL DEFAULT 'UTC' CHECK (char_length(timezone) <= 64),
  opening_hours         jsonb NOT NULL DEFAULT '{"mon":[["09:00","17:00"]],"tue":[["09:00","17:00"]],"wed":[["09:00","17:00"]],"thu":[["09:00","17:00"]],"fri":[["09:00","17:00"]]}'::jsonb,
  slot_step_minutes     integer NOT NULL DEFAULT 30 CHECK (slot_step_minutes BETWEEN 5 AND 240),
  capacity              integer NOT NULL DEFAULT 1 CHECK (capacity BETWEEN 1 AND 50),
  min_notice_minutes    integer NOT NULL DEFAULT 120 CHECK (min_notice_minutes BETWEEN 0 AND 10080),
  max_days_ahead        integer NOT NULL DEFAULT 14 CHECK (max_days_ahead BETWEEN 1 AND 90),
  auto_confirm          boolean NOT NULL DEFAULT true,
  currency              text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  reminder_hours        integer NOT NULL DEFAULT 24 CHECK (reminder_hours BETWEEN 0 AND 168),
  reminder_template     text NOT NULL DEFAULT '' CHECK (char_length(reminder_template) <= 512),
  reminder_language     text NOT NULL DEFAULT 'en' CHECK (char_length(reminder_language) <= 15),
  last_booking_number   integer NOT NULL DEFAULT 0,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS booking_services (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  description       text NOT NULL DEFAULT '' CHECK (char_length(description) <= 200),
  duration_minutes  integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 480),
  price_minor       bigint CHECK (price_minor IS NULL OR price_minor >= 0),
  is_active         boolean NOT NULL DEFAULT true,
  sort_order        integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_services_account_idx ON booking_services (account_id, sort_order);

CREATE TABLE IF NOT EXISTS bookings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  booking_number    integer NOT NULL,
  contact_id        uuid REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id   uuid REFERENCES conversations(id) ON DELETE SET NULL,
  service_id        uuid REFERENCES booking_services(id) ON DELETE SET NULL,
  service_name      text NOT NULL CHECK (char_length(service_name) <= 60),
  duration_minutes  integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 480),
  starts_at         timestamptz NOT NULL,
  ends_at           timestamptz NOT NULL CHECK (ends_at > starts_at),
  status            text NOT NULL DEFAULT 'confirmed'
                    CHECK (status IN ('pending','confirmed','cancelled','completed','no_show')),
  customer_name     text NOT NULL DEFAULT '' CHECK (char_length(customer_name) <= 120),
  customer_phone    text NOT NULL DEFAULT '' CHECK (char_length(customer_phone) <= 32),
  note              text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  source            text NOT NULL DEFAULT 'whatsapp' CHECK (source IN ('whatsapp','staff')),
  cancelled_by      text CHECK (cancelled_by IN ('customer','staff')),
  reminder_status   text CHECK (reminder_status IN ('sent','skipped','failed')),
  reminder_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, booking_number)
);
CREATE INDEX IF NOT EXISTS bookings_schedule_idx ON bookings (account_id, starts_at);
CREATE INDEX IF NOT EXISTS bookings_contact_idx ON bookings (contact_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS bookings_reminder_idx ON bookings (starts_at)
  WHERE reminder_status IS NULL AND status IN ('pending','confirmed');

CREATE TABLE IF NOT EXISTS booking_chats (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id    uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  service_id    uuid REFERENCES booking_services(id) ON DELETE SET NULL,
  day           date,
  starts_at     timestamptz,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, contact_id)
);

DROP TRIGGER IF EXISTS set_updated_at ON booking_settings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON booking_settings FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON booking_services;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON booking_services FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON bookings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE booking_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings         ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_chats    ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS booking_settings_select ON booking_settings;
CREATE POLICY booking_settings_select ON booking_settings FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS booking_services_select ON booking_services;
CREATE POLICY booking_services_select ON booking_services FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS bookings_select ON bookings;
CREATE POLICY bookings_select ON bookings FOR SELECT USING (is_account_member(account_id));
-- booking_chats: no member policy; only the server reads it.

REVOKE ALL ON booking_settings, booking_services, bookings, booking_chats FROM anon;
REVOKE INSERT, UPDATE, DELETE ON booking_settings, booking_services, bookings, booking_chats FROM authenticated;
REVOKE SELECT ON booking_chats FROM authenticated;
GRANT SELECT ON booking_settings, booking_services, bookings TO authenticated;
GRANT ALL ON booking_settings, booking_services, bookings, booking_chats TO service_role;

-- Book a time if there is still room. Returns the new booking's id, or
-- NULL when the slot filled up. Overlap counts pending and confirmed
-- bookings. Service role only.
CREATE OR REPLACE FUNCTION public.book_slot(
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
  p_capacity integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ends timestamptz := p_starts_at + make_interval(mins => p_duration);
  v_taken integer;
  v_number integer;
  v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('book_slot:' || p_account_id::text, 0));
  SELECT count(*) INTO v_taken
    FROM bookings
   WHERE account_id = p_account_id
     AND status IN ('pending','confirmed')
     AND starts_at < v_ends
     AND ends_at > p_starts_at;
  IF v_taken >= GREATEST(p_capacity, 1) THEN
    RETURN NULL;
  END IF;
  INSERT INTO booking_settings (account_id) VALUES (p_account_id)
  ON CONFLICT (account_id) DO NOTHING;
  UPDATE booking_settings
     SET last_booking_number = last_booking_number + 1
   WHERE account_id = p_account_id
  RETURNING last_booking_number INTO v_number;
  INSERT INTO bookings (account_id, booking_number, contact_id, conversation_id, service_id, service_name,
                        duration_minutes, starts_at, ends_at, status, customer_name, customer_phone, note, source)
  VALUES (p_account_id, v_number, p_contact_id, p_conversation_id, p_service_id, p_service_name,
          p_duration, p_starts_at, v_ends, p_status, coalesce(p_customer_name, ''), coalesce(p_customer_phone, ''),
          coalesce(p_note, ''), p_source)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.book_slot(uuid, uuid, uuid, uuid, text, integer, timestamptz, text, text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.book_slot(uuid, uuid, uuid, uuid, text, integer, timestamptz, text, text, text, text, text, integer) TO service_role;

-- Live schedule.
ALTER TABLE bookings REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'bookings'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE bookings;
  END IF;
END $$;

-- Joining another account by invitation is refused while the old account
-- still holds data. Same function as 075, with the booking tables added.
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
