-- ============================================================
-- 082_menu_stock.sql: stock counts for products
--
-- menu_items.stock_qty  NULL = stock not tracked (the default, so nothing
--                       changes for existing menus). 0 = sold out: the
--                       WhatsApp bot stops offering it.
-- orders.stock_taken    set when an order's items were taken from stock.
--
-- A trigger keeps stock right on every path: when a basket becomes an
-- order (awaiting payment or placed) its quantities come off the shelf;
-- when a counted order is cancelled they go back. The chat checks stock
-- before placing, so the floor at 0 only matters in a rare race.
-- Idempotent: safe to run more than once.
-- ============================================================

ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS stock_qty integer;
ALTER TABLE menu_items DROP CONSTRAINT IF EXISTS menu_items_stock_qty_check;
ALTER TABLE menu_items ADD CONSTRAINT menu_items_stock_qty_check CHECK (stock_qty IS NULL OR stock_qty BETWEEN 0 AND 1000000);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_taken boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.orders_move_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'cart' AND NEW.status IN ('awaiting_payment', 'placed') AND NOT OLD.stock_taken THEN
    UPDATE menu_items m
       SET stock_qty = GREATEST(m.stock_qty - t.qty, 0)
      FROM (SELECT menu_item_id, sum(quantity)::integer AS qty
              FROM order_items
             WHERE order_id = NEW.id AND menu_item_id IS NOT NULL
             GROUP BY menu_item_id) t
     WHERE m.id = t.menu_item_id
       AND m.account_id = NEW.account_id
       AND m.stock_qty IS NOT NULL;
    NEW.stock_taken := true;
  ELSIF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' AND OLD.stock_taken THEN
    UPDATE menu_items m
       SET stock_qty = LEAST(m.stock_qty + t.qty, 1000000)
      FROM (SELECT menu_item_id, sum(quantity)::integer AS qty
              FROM order_items
             WHERE order_id = NEW.id AND menu_item_id IS NOT NULL
             GROUP BY menu_item_id) t
     WHERE m.id = t.menu_item_id
       AND m.account_id = NEW.account_id
       AND m.stock_qty IS NOT NULL;
    NEW.stock_taken := false;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.orders_move_stock() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS orders_move_stock ON orders;
CREATE TRIGGER orders_move_stock BEFORE UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION public.orders_move_stock();
