-- ============================================================
-- 086: receipts and order printing
--
-- ordering_settings
--   business_phone, business_address  printed at the top of bills and
--                                     receipts, and in WhatsApp receipts.
--   receipt_footer                    one line under the total, e.g.
--                                     "Thank you for ordering".
--   receipt_whatsapp                  send the customer a receipt on
--                                     WhatsApp once the order is paid
--                                     (online) or completed (cash).
--
-- orders
--   receipt_sent_at     set once when the WhatsApp receipt goes out, so a
--                       retry or a second tap never sends it twice.
--   receipt_printed_at  first time a receipt was printed. A later print
--                       of the same receipt is marked COPY.
--
-- Receipts are not tax invoices: VAT-registered businesses in Ghana issue
-- VAT invoices through GRA E-VAT. Every receipt says so.
--
-- Idempotent: safe to run more than once.
-- ============================================================

ALTER TABLE ordering_settings ADD COLUMN IF NOT EXISTS business_phone   text    NOT NULL DEFAULT '';
ALTER TABLE ordering_settings ADD COLUMN IF NOT EXISTS business_address text    NOT NULL DEFAULT '';
ALTER TABLE ordering_settings ADD COLUMN IF NOT EXISTS receipt_footer   text    NOT NULL DEFAULT '';
ALTER TABLE ordering_settings ADD COLUMN IF NOT EXISTS receipt_whatsapp boolean NOT NULL DEFAULT true;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ordering_settings_business_phone_len') THEN
    ALTER TABLE ordering_settings ADD CONSTRAINT ordering_settings_business_phone_len CHECK (char_length(business_phone) <= 30);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ordering_settings_business_address_len') THEN
    ALTER TABLE ordering_settings ADD CONSTRAINT ordering_settings_business_address_len CHECK (char_length(business_address) <= 200);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ordering_settings_receipt_footer_len') THEN
    ALTER TABLE ordering_settings ADD CONSTRAINT ordering_settings_receipt_footer_len CHECK (char_length(receipt_footer) <= 200);
  END IF;
END $$;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS receipt_sent_at    timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS receipt_printed_at timestamptz;
