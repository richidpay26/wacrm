-- ============================================================
-- 072_menu_item_options.sql — choices on menu items (e.g. protein)
--
-- menu_items.options   null, or {"label": "Choose your protein",
--                      "choices": [{"name": "Chicken", "extra_minor": 0},
--                                  {"name": "Tilapia", "extra_minor": 600}]}
--                      Validated by the API (1-10 choices, names <= 20
--                      chars so they fit a WhatsApp button).
-- order_items.option_name  the choice the customer picked. The line's
--                      unit_price_minor already includes its extra and
--                      the name snapshot reads "Waakye (Tilapia)".
-- orders.chat_option   choice picked, waiting for the quantity.
-- orders.chat_step     gains 'option'.
-- One cart line per item AND choice, so Waakye (Chicken) and
-- Waakye (Goat) are separate lines.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE menu_items  ADD COLUMN IF NOT EXISTS options jsonb;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS option_name text;
ALTER TABLE orders      ADD COLUMN IF NOT EXISTS chat_option text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_items_options_shape') THEN
    ALTER TABLE menu_items ADD CONSTRAINT menu_items_options_shape
      CHECK (options IS NULL OR (jsonb_typeof(options) = 'object' AND jsonb_typeof(options->'choices') = 'array'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_option_name_len') THEN
    ALTER TABLE order_items ADD CONSTRAINT order_items_option_name_len CHECK (char_length(option_name) <= 40);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_chat_option_len') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_chat_option_len CHECK (char_length(chat_option) <= 40);
  END IF;
END $$;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_chat_step_check;
ALTER TABLE orders ADD CONSTRAINT orders_chat_step_check
  CHECK (chat_step IN ('browsing','option','quantity','upsell','fulfilment','address','payment','done'));

DROP INDEX IF EXISTS order_items_one_line_per_item;
CREATE UNIQUE INDEX IF NOT EXISTS order_items_one_line_per_item_option
  ON order_items (order_id, menu_item_id, coalesce(option_name, ''))
  WHERE menu_item_id IS NOT NULL;
