-- ============================================================
-- 071_ordering.sql — WhatsApp food ordering (menu, cart, kitchen)
--
-- ordering_settings  one row per account: on/off, the words that open
--                    the menu, delivery fee, which fulfilment and payment
--                    options are offered, the suggested add-on, the review
--                    link and the order-number counter.
-- menu_categories    up to 10 shown in WhatsApp (a list message cap).
-- menu_items         name, description, price (minor units), photo.
-- orders             one row per basket. status 'cart' is the basket the
--                    customer is still building in chat; the rest is the
--                    kitchen's life cycle. chat_step/chat_item_id remember
--                    which question the bot is waiting on.
-- order_items        snapshot of name and price at the time of ordering,
--                    so editing the menu never rewrites past orders.
--
-- Access: any account member may read (the kitchen board and the menu
-- editor list them). Every write goes through server routes that check
-- the caller's role and then use the service role, same as payments.
--
-- Amounts are bigint minor units (cents, pesewas, kobo).
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS ordering_settings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id            uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  is_enabled            boolean NOT NULL DEFAULT false,
  business_name         text NOT NULL DEFAULT '' CHECK (char_length(business_name) <= 60),
  welcome_text          text NOT NULL DEFAULT '' CHECK (char_length(welcome_text) <= 600),
  trigger_keywords      text[] NOT NULL DEFAULT ARRAY['hi','hello','menu','order']::text[],
  currency              text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  delivery_enabled      boolean NOT NULL DEFAULT true,
  pickup_enabled        boolean NOT NULL DEFAULT true,
  delivery_fee_minor    bigint NOT NULL DEFAULT 0 CHECK (delivery_fee_minor >= 0),
  cash_enabled          boolean NOT NULL DEFAULT true,
  online_enabled        boolean NOT NULL DEFAULT false,
  upsell_item_id        uuid,
  upsell_text           text NOT NULL DEFAULT '' CHECK (char_length(upsell_text) <= 300),
  review_url            text NOT NULL DEFAULT '' CHECK (char_length(review_url) <= 500),
  default_ready_minutes integer NOT NULL DEFAULT 25 CHECK (default_ready_minutes BETWEEN 1 AND 240),
  last_order_number     integer NOT NULL DEFAULT 0,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS menu_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 24),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 72),
  sort_order  integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS menu_categories_account_idx ON menu_categories (account_id, sort_order);

CREATE TABLE IF NOT EXISTS menu_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES menu_categories(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 24),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 60),
  price_minor bigint NOT NULL CHECK (price_minor > 0),
  image_url   text,
  sort_order  integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS menu_items_category_idx ON menu_items (category_id, sort_order);
CREATE INDEX IF NOT EXISTS menu_items_account_idx ON menu_items (account_id);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ordering_settings_upsell_item_fk') THEN
    ALTER TABLE ordering_settings
      ADD CONSTRAINT ordering_settings_upsell_item_fk
      FOREIGN KEY (upsell_item_id) REFERENCES menu_items(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  order_number        integer,
  contact_id          uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id     uuid REFERENCES conversations(id) ON DELETE SET NULL,
  status              text NOT NULL DEFAULT 'cart'
                      CHECK (status IN ('cart','awaiting_payment','placed','accepted','ready','out_for_delivery','completed','cancelled')),
  chat_step           text NOT NULL DEFAULT 'browsing'
                      CHECK (chat_step IN ('browsing','quantity','upsell','fulfilment','address','payment','done')),
  chat_item_id        uuid REFERENCES menu_items(id) ON DELETE SET NULL,
  upsell_offered      boolean NOT NULL DEFAULT false,
  fulfilment          text CHECK (fulfilment IN ('delivery','pickup')),
  address             text CHECK (char_length(address) <= 300),
  payment_method      text CHECK (payment_method IN ('online','cash')),
  payment_status      text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','paid')),
  payment_request_id  uuid REFERENCES payment_requests(id) ON DELETE SET NULL,
  note                text CHECK (char_length(note) <= 300),
  currency            text NOT NULL,
  subtotal_minor      bigint NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  delivery_fee_minor  bigint NOT NULL DEFAULT 0 CHECK (delivery_fee_minor >= 0),
  total_minor         bigint NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  ready_minutes       integer CHECK (ready_minutes BETWEEN 1 AND 240),
  placed_at           timestamptz,
  accepted_at         timestamptz,
  ready_at            timestamptz,
  dispatched_at       timestamptz,
  completed_at        timestamptz,
  cancelled_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
-- One basket in progress per conversation.
CREATE UNIQUE INDEX IF NOT EXISTS orders_one_cart_per_conversation
  ON orders (conversation_id) WHERE status = 'cart';
CREATE UNIQUE INDEX IF NOT EXISTS orders_account_number_uniq
  ON orders (account_id, order_number) WHERE order_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_board_idx ON orders (account_id, status, placed_at);
CREATE INDEX IF NOT EXISTS orders_contact_idx ON orders (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_payment_request_idx ON orders (payment_request_id) WHERE payment_request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS order_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id         uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  menu_item_id     uuid REFERENCES menu_items(id) ON DELETE SET NULL,
  name             text NOT NULL,
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor > 0),
  quantity         integer NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);
CREATE UNIQUE INDEX IF NOT EXISTS order_items_one_line_per_item
  ON order_items (order_id, menu_item_id) WHERE menu_item_id IS NOT NULL;

-- updated_at
DROP TRIGGER IF EXISTS set_updated_at ON ordering_settings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON ordering_settings FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON menu_categories;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON menu_categories FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON menu_items;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON menu_items FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON orders;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Access: members read, server writes.
ALTER TABLE ordering_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE menu_categories   ENABLE ROW LEVEL SECURITY;
ALTER TABLE menu_items        ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders            ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items       ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ordering_settings_select ON ordering_settings;
CREATE POLICY ordering_settings_select ON ordering_settings FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS menu_categories_select ON menu_categories;
CREATE POLICY menu_categories_select ON menu_categories FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS menu_items_select ON menu_items;
CREATE POLICY menu_items_select ON menu_items FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS orders_select ON orders;
CREATE POLICY orders_select ON orders FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS order_items_select ON order_items;
CREATE POLICY order_items_select ON order_items FOR SELECT USING (is_account_member(account_id));

REVOKE ALL ON ordering_settings, menu_categories, menu_items, orders, order_items FROM anon;
REVOKE INSERT, UPDATE, DELETE ON ordering_settings, menu_categories, menu_items, orders, order_items FROM authenticated;
GRANT SELECT ON ordering_settings, menu_categories, menu_items, orders, order_items TO authenticated;
GRANT ALL ON ordering_settings, menu_categories, menu_items, orders, order_items TO service_role;

-- Next order number for an account, atomically. Creates the settings
-- row if it is missing. Service role only.
CREATE OR REPLACE FUNCTION public.next_order_number(p_account_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next integer;
BEGIN
  INSERT INTO ordering_settings (account_id) VALUES (p_account_id)
  ON CONFLICT (account_id) DO NOTHING;
  UPDATE ordering_settings
     SET last_order_number = last_order_number + 1
   WHERE account_id = p_account_id
  RETURNING last_order_number INTO v_next;
  RETURN v_next;
END;
$$;
REVOKE ALL ON FUNCTION public.next_order_number(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_order_number(uuid) TO service_role;

-- Live kitchen board.
ALTER TABLE orders REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'orders'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE orders;
  END IF;
END $$;

-- ============================================================
-- redeem_invitation: also refuse to drop an old account that holds
-- ordering data (copied from 070, +5 tables).
-- ============================================================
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
