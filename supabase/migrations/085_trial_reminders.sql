-- ============================================================
-- 085_trial_reminders.sql: remember which trial email was sent
--
-- trial_notice_sent holds '<kind>:<trial_ends_at>' for the last trial
-- email (kind = soon | ended). Keyed to the trial end, so extending a
-- trial from the platform console lets the reminders go out again.
-- The billing cron claims a notice by updating this column only while
-- it still holds the value it read, so two runs never send twice.
-- Idempotent: safe to run more than once.
-- ============================================================

ALTER TABLE account_plans ADD COLUMN IF NOT EXISTS trial_notice_sent text
  CHECK (trial_notice_sent IS NULL OR char_length(trial_notice_sent) <= 80);
