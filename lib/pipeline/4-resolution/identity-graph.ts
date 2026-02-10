/**
 * L4: Identity Graph
 * 
 * Manages identity_clusters — the record of which names/IDs map
 * to the same real-world entity.
 * 
 * When entity resolution merges "J. Smith" with "John Smith", this
 * module updates the cluster to record both aliases and all source signals.
 * 
 * @module lib/pipeline/4-resolution/identity-graph
 */

import supabaseAdmin from '@/lib/db/client';
import { selectCanonicalName } from './merge-strategy';

// ============================================================================
// TYPES
// ============================================================================

export interface IdentityCluster {
  id: string;
  user_id: string;
  canonical_name: string;
  object_type: string;
  aliases: string[];
  merge_confidence: number;
  source_signal_ids: string[];
}

// ============================================================================
// CLUSTER OPERATIONS
// ============================================================================

/**
 * Get or create an identity cluster for an entity.
 */
export async function getOrCreateCluster(
  userId: string,
  name: string,
  objectType: string,
  signalId: string,
): Promise<IdentityCluster> {
  const normalized = name.toLowerCase().trim();

  // 1. Try exact match on canonical_name
  const { data: exact } = await supabaseAdmin
    .from('identity_clusters')
    .select('*')
    .eq('user_id', userId)
    .eq('object_type', objectType)
    .ilike('canonical_name', normalized)
    .single();

  if (exact) {
    await addSignalToCluster(exact.id, signalId);
    return exact;
  }

  // 2. Try alias match
  const { data: aliased } = await supabaseAdmin
    .from('identity_clusters')
    .select('*')
    .eq('user_id', userId)
    .eq('object_type', objectType)
    .contains('aliases', [normalized])
    .limit(1)
    .single();

  if (aliased) {
    await addSignalToCluster(aliased.id, signalId);
    return aliased;
  }

  // 3. Create new cluster
  const { data: created, error } = await supabaseAdmin
    .from('identity_clusters')
    .insert({
      user_id: userId,
      canonical_name: name,
      object_type: objectType,
      aliases: [normalized],
      merge_confidence: 1.0,
      source_signal_ids: [signalId],
    })
    .select('*')
    .single();

  if (error) throw new Error(`Failed to create identity cluster: ${error.message}`);
  return created;
}

/**
 * Merge two clusters into one.
 * Keeps the one with more evidence (more source_signal_ids).
 */
export async function mergeClusters(
  clusterId1: string,
  clusterId2: string,
  confidence: number,
): Promise<string> {
  const { data: c1 } = await supabaseAdmin
    .from('identity_clusters')
    .select('*')
    .eq('id', clusterId1)
    .single();

  const { data: c2 } = await supabaseAdmin
    .from('identity_clusters')
    .select('*')
    .eq('id', clusterId2)
    .single();

  if (!c1 || !c2) throw new Error('Cluster not found');

  // Determine which cluster survives
  const survivorSignals = c1.source_signal_ids?.length || 0;
  const victimSignals = c2.source_signal_ids?.length || 0;
  const [survivor, victim] = survivorSignals >= victimSignals ? [c1, c2] : [c2, c1];

  // Merge aliases
  const mergedAliases = [...new Set([...(survivor.aliases || []), ...(victim.aliases || [])])];

  // Merge signal IDs
  const mergedSignals = [...new Set([...(survivor.source_signal_ids || []), ...(victim.source_signal_ids || [])])];

  // Choose canonical name
  const canonicalName = selectCanonicalName(
    survivor.canonical_name,
    'merged',
    victim.canonical_name,
    'merged',
  );

  // Update survivor
  await supabaseAdmin
    .from('identity_clusters')
    .update({
      canonical_name: canonicalName,
      aliases: mergedAliases,
      source_signal_ids: mergedSignals,
      merge_confidence: Math.min(survivor.merge_confidence, confidence),
    })
    .eq('id', survivor.id);

  // Re-point objects from victim to survivor
  await supabaseAdmin
    .from('objects')
    .update({ identity_cluster_id: survivor.id })
    .eq('identity_cluster_id', victim.id);

  // Delete victim cluster
  await supabaseAdmin
    .from('identity_clusters')
    .delete()
    .eq('id', victim.id);

  return survivor.id;
}

/**
 * Add an alias to a cluster if not already present.
 */
export async function addAlias(clusterId: string, alias: string): Promise<void> {
  const normalized = alias.toLowerCase().trim();
  const { data } = await supabaseAdmin
    .from('identity_clusters')
    .select('aliases')
    .eq('id', clusterId)
    .single();

  if (data && !data.aliases.includes(normalized)) {
    await supabaseAdmin
      .from('identity_clusters')
      .update({ aliases: [...data.aliases, normalized] })
      .eq('id', clusterId);
  }
}

/**
 * Get all clusters for a user, optionally filtered by type.
 */
export async function getClusters(
  userId: string,
  objectType?: string,
): Promise<IdentityCluster[]> {
  let query = supabaseAdmin
    .from('identity_clusters')
    .select('*')
    .eq('user_id', userId);

  if (objectType) query = query.eq('object_type', objectType);

  const { data } = await query.order('canonical_name');
  return data || [];
}

// ============================================================================
// HELPERS
// ============================================================================

async function addSignalToCluster(clusterId: string, signalId: string): Promise<void> {
  const { data } = await supabaseAdmin
    .from('identity_clusters')
    .select('source_signal_ids')
    .eq('id', clusterId)
    .single();

  if (data) {
    const signals = data.source_signal_ids || [];
    if (!signals.includes(signalId)) {
      await supabaseAdmin
        .from('identity_clusters')
        .update({ source_signal_ids: [...signals, signalId] })
        .eq('id', clusterId);
    }
  }
}