/**
 * Warning state for a WhatsApp token that Meta will expire (Embedded
 * Signup tokens last 60 days; see migration 077). Admins are warned
 * from WARN_DAYS before the date so they can press Reconnect in time.
 */
export const TOKEN_WARN_DAYS = 10

export type TokenExpiryState =
  | { kind: 'ok' }
  | { kind: 'soon'; daysLeft: number }
  | { kind: 'expired' }

export function tokenExpiryState(
  expiresAt: string | null | undefined,
  nowMs: number,
  warnDays = TOKEN_WARN_DAYS,
): TokenExpiryState {
  if (!expiresAt) return { kind: 'ok' }
  const at = Date.parse(expiresAt)
  if (!Number.isFinite(at)) return { kind: 'ok' }
  const msLeft = at - nowMs
  if (msLeft <= 0) return { kind: 'expired' }
  const daysLeft = Math.ceil(msLeft / 86_400_000)
  return daysLeft <= warnDays ? { kind: 'soon', daysLeft } : { kind: 'ok' }
}
