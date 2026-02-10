/**
 * L5: Data Lineage Tracker
 * 
 * Records the full provenance chain for every object, property, and link.
 * Answers: "Where did this data come from? What pipeline step created it?
 * Which signal was the original source?"
 * 
 * @module lib/pipeline/5-object-graph/lineage-tracker
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface LineageEntry {
  id: string;
  target_table: string;
  target_id: string;
  source_signal_id: string | null;
  source_table: string | null;
  pipeline_layer: string;
  transformation: string | null;
  created_at: string;
}

export type PipelineLayer = 'ingestion' | 'extraction' | 'resolution' | 'enrichment' | 'semantic' | 'kinetic' | 'pattern';

// ============================================================================
// RECORD LINEAGE
// ============================================================================

/**
 * Record a lineage entry for a created/modified record.
 */
export async function recordLineage(
  userId: string,
  targetTable: string,
  targetId: string,
  layer: PipelineLayer,
  opts: {
    sourceSignalId?: string;
    sourceTable?: string;
    transformation?: string;
  } = {},
): Promise<void> {
  await supabaseAdmin.from('data_lineage').insert({
    user_id: userId,
    target_table: targetTable,
    target_id: targetId,
    source_signal_id: opts.sourceSignalId || null,
    source_table: opts.sourceTable || null,
    pipeline_layer: layer,
    transformation: opts.transformation || null,
  });
}

/**
 * Record lineage for a batch of records.
 */
export async function recordBatchLineage(
  userId: string,
  entries: Array<{
    targetTable: string;
    targetId: string;
    layer: PipelineLayer;
    sourceSignalId?: string;
    sourceTable?: string;
    transformation?: string;
  }>,
): Promise<void> {
  if (entries.length === 0) return;

  const records = entries.map(e => ({
    user_id: userId,
    target_table: e.targetTable,
    target_id: e.targetId,
    source_signal_id: e.sourceSignalId || null,
    source_table: e.sourceTable || null,
    pipeline_layer: e.layer,
    transformation: e.transformation || null,
  }));

  // Batch insert in chunks of 100
  for (let i = 0; i < records.length; i += 100) {
    const batch = records.slice(i, i + 100);
    await supabaseAdmin.from('data_lineage').insert(batch);
  }
}

// ============================================================================
// QUERY LINEAGE
// ============================================================================

/**
 * Get the full lineage chain for a specific record.
 * Traces back to the original data_signal.
 */
export async function getLineage(
  targetTable: string,
  targetId: string,
): Promise<LineageEntry[]> {
  const { data } = await supabaseAdmin
    .from('data_lineage')
    .select('*')
    .eq('target_table', targetTable)
    .eq('target_id', targetId)
    .order('created_at', { ascending: true });

  return data || [];
}

/**
 * Get all records derived from a specific signal.
 * "What did this email end up creating in the system?"
 */
export async function getSignalImpact(signalId: string): Promise<LineageEntry[]> {
  const { data } = await supabaseAdmin
    .from('data_lineage')
    .select('*')
    .eq('source_signal_id', signalId)
    .order('created_at', { ascending: true });

  return data || [];
}

/**
 * Get all records created by a specific pipeline layer.
 */
export async function getLayerOutput(
  userId: string,
  layer: PipelineLayer,
  limit: number = 100,
): Promise<LineageEntry[]> {
  const { data } = await supabaseAdmin
    .from('data_lineage')
    .select('*')
    .eq('user_id', userId)
    .eq('pipeline_layer', layer)
    .order('created_at', { ascending: false })
    .limit(limit);

  return data || [];
}