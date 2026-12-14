-- 080: mark a product as a medicine.
--
-- WhatsApp does not allow selling medicines (prescription or over the
-- counter). A product marked as a medicine stays in the list for the
-- team but is never offered in WhatsApp: the check below makes that a
-- database rule, so no screen or route can switch it on by mistake.
-- Idempotent: safe to run more than once.

ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS is_medicine boolean NOT NULL DEFAULT false;

ALTER TABLE menu_items DROP CONSTRAINT IF EXISTS menu_items_medicine_not_offered;
ALTER TABLE menu_items
  ADD CONSTRAINT menu_items_medicine_not_offered CHECK (NOT (is_medicine AND is_active));
