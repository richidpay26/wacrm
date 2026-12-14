import type { SupabaseClient } from '@supabase/supabase-js'
import type { FlowTemplate } from './templates'

/**
 * Create a draft flow from a starter template, nodes included. Used by
 * the Flows gallery and when a new business is set up from a preset.
 * A failed node insert removes the half-made flow.
 */
export async function cloneFlowTemplate(
  admin: SupabaseClient,
  a: { userId: string; accountId: string; template: FlowTemplate; name?: string },
): Promise<{ flow: Record<string, unknown> } | { error: string }> {
  const { template } = a
  const { data: flow, error: flowErr } = await admin
    .from('flows')
    .insert({
      user_id: a.userId,
      account_id: a.accountId,
      name: a.name?.trim() || template.name,
      description: template.description,
      status: 'draft',
      trigger_type: template.trigger_type,
      trigger_config: template.trigger_config,
      entry_node_id: template.entry_node_id,
    })
    .select()
    .single()
  if (flowErr || !flow) return { error: flowErr?.message ?? 'insert failed' }
  if (template.nodes.length > 0) {
    const { error: nodesErr } = await admin.from('flow_nodes').insert(
      template.nodes.map((n) => ({ flow_id: flow.id, node_key: n.node_key, node_type: n.node_type, config: n.config })),
    )
    if (nodesErr) {
      await admin.from('flows').delete().eq('id', flow.id)
      return { error: nodesErr.message }
    }
  }
  return { flow }
}
