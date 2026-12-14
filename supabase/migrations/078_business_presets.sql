-- 078: more kinds of business (presets).
--
-- account_plans.business_type picks the preset a business runs on:
--   crm           general business (inbox, contacts, pipelines)
--   restaurant    food ordering (menu, kitchen, riders)
--   shop          product ordering (catalogue, delivery or pickup)
--   pharmacy      non-medicine product orders + prescription photos
--   appointments  clinics, dentists, salons: appointment requests
-- The list lives in src/lib/platform/presets.ts; keep the two in step.

ALTER TABLE account_plans DROP CONSTRAINT IF EXISTS account_plans_business_type_check;
ALTER TABLE account_plans
  ADD CONSTRAINT account_plans_business_type_check
  CHECK (business_type IN ('crm', 'restaurant', 'shop', 'pharmacy', 'appointments'));
