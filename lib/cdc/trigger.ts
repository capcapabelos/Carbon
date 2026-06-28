// lib/cdc/trigger.ts
// Server-side helper to activate a CDC sync: seed a cdc_sync_runs row (queued),
// flip the sync to 'snapshotting', and enqueue the activation job. Shared by the
// create endpoint (auto-activate on save) and the explicit /run endpoint
// (re-activate after a failure). Idempotent — a sync that already has a live run
// returns that run instead of starting a second one. Must run inside
// withRLSContext (uses the request-scoped supabaseRLS client).

import { supabaseRLS } from '@/lib/db/supabase-rls';
import { getCDCSyncQueue } from '@/lib/queues/definitions';

export type TriggerResult =
  | { ok: true; runId: string; alreadyActive: boolean }
  | { ok: false; error: string; status: number };

export async function triggerCdcActivation(syncId: string, workspaceId: string, userId: string): Promise<TriggerResult> {
  const { data: sync, error } = await supabaseRLS
    .from('cdc_syncs')
    .select('id, slot_name, publication_name, output_dataset_name, state')
    .eq('id', syncId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message, status: 500 };
  if (!sync || sync.state !== 'active') return { ok: false, error: 'cdc_sync_not_found', status: 404 };

  // Already activating / streaming → return the existing run (idempotent).
  const { data: liveRows } = await supabaseRLS
    .from('cdc_sync_runs')
    .select('id')
    .eq('cdc_sync_id', syncId)
    .in('status', ['queued', 'snapshotting', 'streaming'])
    .order('created_at', { ascending: false })
    .limit(1);
  const live = (liveRows ?? [])[0];
  if (live) return { ok: true, runId: live.id, alreadyActive: true };

  const { data: run, error: runErr } = await supabaseRLS
    .from('cdc_sync_runs')
    .insert({
      cdc_sync_id: syncId,
      workspace_id: workspaceId,
      status: 'queued',
      slot_name: sync.slot_name,
      publication_name: sync.publication_name,
      dataset_name: sync.output_dataset_name,
      triggered_by: userId,
    })
    .select('id')
    .single();
  if (runErr) return { ok: false, error: runErr.message, status: 500 };

  await supabaseRLS.from('cdc_syncs').update({ stream_state: 'snapshotting', last_error: null }).eq('id', syncId);

  try {
    const queue = getCDCSyncQueue();
    await queue.add('activate', { op: 'activate', runId: run.id, syncId }, { jobId: run.id });
  } catch (e: any) {
    await supabaseRLS
      .from('cdc_sync_runs')
      .update({ status: 'failed', error_code: 'enqueue_failed', error_message: e?.message ?? 'Failed to enqueue', finished_at: new Date().toISOString() })
      .eq('id', run.id);
    await supabaseRLS.from('cdc_syncs').update({ stream_state: 'failed', last_error: e?.message ?? 'Failed to enqueue' }).eq('id', syncId);
    return { ok: false, error: 'enqueue_failed', status: 500 };
  }

  return { ok: true, runId: run.id, alreadyActive: false };
}
