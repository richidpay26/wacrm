import { supabaseAdmin } from '@/lib/automations/admin-client'

export const STAFF_COLUMNS = 'id, name, work_days, service_ids, is_active, sort_order'

/** Services must belong to this account; unknown ids are dropped. */
export async function ownServiceIds(accountId: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return []
  const { data } = await supabaseAdmin().from('booking_services').select('id').eq('account_id', accountId).in('id', ids)
  const mine = new Set((data ?? []).map((r) => r.id as string))
  return ids.filter((id) => mine.has(id))
}
