-- ============================================================
-- 081_booking_deposits.sql: pay a deposit to confirm a booking
--
-- booking_settings  deposit_kind: none, percent (of the service price) or
--                   fixed (one amount for every paid service);
--                   deposit_hold_minutes: how long a time is held while
--                   the customer pays.
-- bookings          awaiting_deposit: the time is held until
--                   hold_expires_at. expired: the hold ran out unpaid.
--                   deposit_minor, deposit_paid_at, payment_request_id
--                   link the booking to its Paystack checkout.
--
-- book_slot counts a held time as taken only while its hold lasts, so an
-- unpaid hold frees itself without any job running. The old 13-argument
-- book_slot keeps working (same rule) so code deployed before this
-- migration is unaffected.
--
-- confirm_booking_deposit runs when Paystack says the deposit is paid.
-- Under the same lock it confirms the held time, or, if the hold already
-- ran out, books it again when there is still room. Otherwise it records
-- the payment and reports 'late' so the team can refund or rebook.
-- Idempotent: safe to run more than once.
-- ============================================================

ALTER TABLE booking_settings
  ADD COLUMN IF NOT EXISTS deposit_kind text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS deposit_percent integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deposit_fixed_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deposit_hold_minutes integer NOT NULL DEFAULT 30;

ALTER TABLE booking_settings DROP CONSTRAINT IF EXISTS booking_settings_deposit_check;
ALTER TABLE booking_settings ADD CONSTRAINT booking_settings_deposit_check CHECK (
  deposit_kind IN ('none', 'percent', 'fixed')
  AND deposit_percent BETWEEN 0 AND 100
  AND deposit_fixed_minor >= 0
  AND deposit_hold_minutes BETWEEN 10 AND 1440
);

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS deposit_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deposit_paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS payment_request_id uuid REFERENCES payment_requests(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS hold_expires_at timestamptz;

ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_deposit_minor_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_deposit_minor_check CHECK (deposit_minor >= 0);

ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check
  CHECK (status IN ('pending','confirmed','cancelled','completed','no_show','awaiting_deposit','expired'));

CREATE INDEX IF NOT EXISTS bookings_payment_request_idx ON bookings (payment_request_id) WHERE payment_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS bookings_hold_idx ON bookings (hold_expires_at) WHERE status = 'awaiting_deposit';

-- Taken places overlapping [p_start, p_end), excluding one booking.
CREATE OR REPLACE FUNCTION public.booking_places_taken(
  p_account_id uuid, p_start timestamptz, p_end timestamptz, p_except uuid
) RETURNS integer
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT count(*)::integer
    FROM bookings
   WHERE account_id = p_account_id
     AND (p_except IS NULL OR id <> p_except)
     AND (status IN ('pending','confirmed') OR (status = 'awaiting_deposit' AND hold_expires_at > now()))
     AND starts_at < p_end
     AND ends_at > p_start;
$$;
REVOKE ALL ON FUNCTION public.booking_places_taken(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.booking_places_taken(uuid, timestamptz, timestamptz, uuid) TO service_role;

-- Book a time if there is still room (with an optional deposit hold).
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
  p_capacity integer,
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
  v_number integer;
  v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('book_slot:' || p_account_id::text, 0));
  IF booking_places_taken(p_account_id, p_starts_at, v_ends, NULL) >= GREATEST(p_capacity, 1) THEN
    RETURN NULL;
  END IF;
  INSERT INTO booking_settings (account_id) VALUES (p_account_id)
  ON CONFLICT (account_id) DO NOTHING;
  UPDATE booking_settings
     SET last_booking_number = last_booking_number + 1
   WHERE account_id = p_account_id
  RETURNING last_booking_number INTO v_number;
  INSERT INTO bookings (account_id, booking_number, contact_id, conversation_id, service_id, service_name,
                        duration_minutes, starts_at, ends_at, status, customer_name, customer_phone, note, source,
                        deposit_minor, hold_expires_at)
  VALUES (p_account_id, v_number, p_contact_id, p_conversation_id, p_service_id, p_service_name,
          p_duration, p_starts_at, v_ends, p_status, coalesce(p_customer_name, ''), coalesce(p_customer_phone, ''),
          coalesce(p_note, ''), p_source, GREATEST(coalesce(p_deposit_minor, 0), 0),
          CASE WHEN p_status = 'awaiting_deposit'
               THEN now() + make_interval(mins => GREATEST(coalesce(p_hold_minutes, 30), 1)) END)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.book_slot(uuid, uuid, uuid, uuid, text, integer, timestamptz, text, text, text, text, text, integer, bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.book_slot(uuid, uuid, uuid, uuid, text, integer, timestamptz, text, text, text, text, text, integer, bigint, integer) TO service_role;

-- The 13-argument version from 079, now also respecting live holds.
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
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.book_slot(p_account_id, p_contact_id, p_conversation_id, p_service_id, p_service_name, p_duration,
                          p_starts_at, p_status, p_customer_name, p_customer_phone, p_note, p_source, p_capacity,
                          0::bigint, NULL::integer);
$$;
REVOKE ALL ON FUNCTION public.book_slot(uuid, uuid, uuid, uuid, text, integer, timestamptz, text, text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.book_slot(uuid, uuid, uuid, uuid, text, integer, timestamptz, text, text, text, text, text, integer) TO service_role;

-- A deposit was paid. outcome: 'booked' (the time is theirs), 'late'
-- (paid, but the time is gone or the booking was cancelled), or no row
-- when no booking uses this payment.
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

  IF v_b.status = 'awaiting_deposit'
     OR (v_b.status = 'expired'
         AND v_b.starts_at > now()
         AND booking_places_taken(p_account_id, v_b.starts_at, v_b.ends_at, v_b.id) < GREATEST(coalesce(v_capacity, 1), 1)) THEN
    UPDATE bookings SET status = v_status, hold_expires_at = NULL WHERE id = v_b.id;
    RETURN QUERY SELECT v_b.id, 'booked'::text, v_status;
    RETURN;
  END IF;

  RETURN QUERY SELECT v_b.id, 'late'::text, v_b.status;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_booking_deposit(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_booking_deposit(uuid, uuid) TO service_role;
