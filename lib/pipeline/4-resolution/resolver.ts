/**
 * L4: Entity Resolution
 * 
 * The critical layer that answers: "Is 'John Smith' in the email the same
 * as 'J. Smith' in the database?"
 * 
 * Strategy:
 * 1. Exact match on identifier properties (email, phone, SKU, domain)
 * 2. Fuzzy match on names within same type
 * 3. Cross-source boost: same name in different sources = higher confidence
 * 
 * Output: identity_cluster_id for each entity, or create new cluster.
 * 
 * @module lib/pipeline/4-resolution/resolver
 */

import supabaseAdmin from '@/lib/db/client';
import type { ExtractedEntity } from '../3-extraction/entity-extractor';
import type { CoreObjectType } from '../2-ontology/schema';

// ============================================================================
// TYPES
// ============================================================================

export interface ResolvedEntity extends ExtractedEntity {
  /** The resolved object ID (existing or new) */
  object_id: string;
  /** The identity cluster this belongs to */
  cluster_id: string;
  /** Whether this was matched to existing or newly created */
  resolution: 'matched' | 'created';
  /** Match confidence */
  match_confidence: number;
}

export interface ResolutionResult {
  resolved: ResolvedEntity[];
  new_clusters: number;
  matched_existing: number;
  duration_ms: number;
}

// ============================================================================
// CONFIGURATION
// ============================================================================

const EXACT_MATCH_THRESHOLD = 0.95;
const FUZZY_MATCH_THRESHOLD = 0.75;
const MIN_NAME_LENGTH = 2;

// ============================================================================
// MAIN RESOLVER
// ============================================================================

/**
 * Resolve a batch of extracted entities against the existing object graph.
 * For each entity: find existing match or create new object + cluster.
 */
export async function resolveEntities(
  userId: string,
  entities: ExtractedEntity[],
  signalId: string,
): Promise<ResolutionResult> {
  const start = Date.now();
  const resolved: ResolvedEntity[] = [];
  let newClusters = 0;
  let matchedExisting = 0;

  for (const entity of entities) {
    if (!entity.name || entity.name.length < MIN_NAME_LENGTH) continue;

    // 1. Try exact match by identifier properties (email, phone, etc.)
    let match = await findByIdentifier(userId, entity);

    // 2. Try fuzzy name match within same type
    if (!match) {
      match = await findByName(userId, entity);
    }

    if (match) {
      // Existing entity — update last_seen and add alias if needed
      await updateExistingObject(match.object_id, match.cluster_id, entity, signalId);
      resolved.push({
        ...entity,
        object_id: match.object_id,
        cluster_id: match.cluster_id,
        resolution: 'matched',
        match_confidence: match.confidence,
      });
      matchedExisting++;
    } else {
      // New entity — create object + cluster
      const created = await createNewObject(userId, entity, signalId);
      if (created) {
        resolved.push({
          ...entity,
          object_id: created.object_id,
          cluster_id: created.cluster_id,
          resolution: 'created',
          match_confidence: 1.0,
        });
        newClusters++;
      }
    }
  }

  return {
    resolved,
    new_clusters: newClusters,
    matched_existing: matchedExisting,
    duration_ms: Date.now() - start,
  };
}

// ============================================================================
// MATCHING STRATEGIES
// ============================================================================

interface MatchResult {
  object_id: string;
  cluster_id: string;
  confidence: number;
}

/**
 * Strategy 1: Exact match on identifier properties.
 * If entity has email → find object with same email.
 * If entity has SKU → find object with same SKU.
 */
async function findByIdentifier(
  userId: string,
  entity: ExtractedEntity,
): Promise<MatchResult | null> {
  const identifierKeys = ['email', 'phone', 'sku', 'domain', 'reference'];

  for (const key of identifierKeys) {
    const value = entity.properties[key];
    if (!value || typeof value !== 'string') continue;

    const { data } = await supabaseAdmin
      .from('object_properties')
      .select('object_id, objects!inner(id, identity_cluster_id, user_id, type_id)')
      .eq('property_name', key)
      .eq('property_value', value.toLowerCase().trim())
      .limit(1)
      .single();

    if (data?.object_id) {
      const obj = data.objects as any;
      if (obj.user_id === userId && obj.type_id === entity.type) {
        return {
          object_id: data.object_id,
          cluster_id: obj.identity_cluster_id,
          confidence: EXACT_MATCH_THRESHOLD,
        };
      }
    }
  }

  return null;
}

/**
 * Strategy 2: Fuzzy name match within same type.
 * Uses normalized name comparison + Levenshtein-like scoring.
 */
async function findByName(
  userId: string,
  entity: ExtractedEntity,
): Promise<MatchResult | null> {
  const normalizedName = normalizeName(entity.name);
  if (!normalizedName || normalizedName.length < MIN_NAME_LENGTH) return null;

  // First try exact normalized name match
  const { data: exactMatch } = await supabaseAdmin
    .from('objects')
    .select('id, identity_cluster_id')
    .eq('user_id', userId)
    .eq('type_id', entity.type)
    .ilike('name', normalizedName)
    .limit(1)
    .single();

  if (exactMatch) {
    return {
      object_id: exactMatch.id,
      cluster_id: exactMatch.identity_cluster_id,
      confidence: 0.9,
    };
  }

  // Then try alias match in identity_clusters
  const { data: aliasMatch } = await supabaseAdmin
    .from('identity_clusters')
    .select('id, canonical_name')
    .eq('user_id', userId)
    .eq('object_type', entity.type)
    .contains('aliases', [normalizedName])
    .limit(1)
    .single();

  if (aliasMatch) {
    // Find the object linked to this cluster
    const { data: obj } = await supabaseAdmin
      .from('objects')
      .select('id')
      .eq('identity_cluster_id', aliasMatch.id)
      .limit(1)
      .single();

    if (obj) {
      return {
        object_id: obj.id,
        cluster_id: aliasMatch.id,
        confidence: 0.8,
      };
    }
  }

  // Fuzzy: fetch candidates and compare in-memory
  const { data: candidates } = await supabaseAdmin
    .from('objects')
    .select('id, name, identity_cluster_id')
    .eq('user_id', userId)
    .eq('type_id', entity.type)
    .limit(100);

  if (candidates && candidates.length > 0) {
    let bestMatch: MatchResult | null = null;
    let bestScore = 0;

    for (const candidate of candidates) {
      const score = similarityScore(normalizedName, normalizeName(candidate.name));
      if (score > FUZZY_MATCH_THRESHOLD && score > bestScore) {
        bestScore = score;
        bestMatch = {
          object_id: candidate.id,
          cluster_id: candidate.identity_cluster_id,
          confidence: score,
        };
      }
    }

    return bestMatch;
  }

  return null;
}

// ============================================================================
// CREATE / UPDATE
// ============================================================================

async function createNewObject(
  userId: string,
  entity: ExtractedEntity,
  signalId: string,
): Promise<{ object_id: string; cluster_id: string } | null> {
  try {
    // 1. Create identity cluster
    const { data: cluster, error: clusterErr } = await supabaseAdmin
      .from('identity_clusters')
      .insert({
        user_id: userId,
        canonical_name: entity.name,
        object_type: entity.type,
        aliases: [normalizeName(entity.name)],
        merge_confidence: entity.confidence,
        source_signal_ids: [signalId],
      })
      .select('id')
      .single();

    if (clusterErr || !cluster) {
      // Might be a race condition — try upsert
      const { data: existing } = await supabaseAdmin
        .from('identity_clusters')
        .select('id')
        .eq('user_id', userId)
        .eq('canonical_name', entity.name)
        .eq('object_type', entity.type)
        .single();

      if (existing) {
        // Find or create the object
        return await findOrCreateObject(userId, entity, existing.id, signalId);
      }
      return null;
    }

    // 2. Create object
    const { data: obj, error: objErr } = await supabaseAdmin
      .from('objects')
      .insert({
        user_id: userId,
        type_id: entity.type,
        name: entity.name,
        identity_cluster_id: cluster.id,
        confidence: entity.confidence,
      })
      .select('id')
      .single();

    if (objErr || !obj) return null;

    // 3. Store properties
    await storeProperties(obj.id, entity.properties, signalId);

    // 4. Track lineage
    await supabaseAdmin.from('data_lineage').insert({
      user_id: userId,
      target_table: 'objects',
      target_id: obj.id,
      source_signal_id: signalId,
      pipeline_layer: 'extraction',
      transformation: `Created ${entity.type} "${entity.name}" from ${entity.source_field}`,
    });

    return { object_id: obj.id, cluster_id: cluster.id };
  } catch (err: any) {
    console.error('[Resolution] Error creating object:', err.message);
    return null;
  }
}

async function findOrCreateObject(
  userId: string,
  entity: ExtractedEntity,
  clusterId: string,
  signalId: string,
): Promise<{ object_id: string; cluster_id: string } | null> {
  const { data: existing } = await supabaseAdmin
    .from('objects')
    .select('id')
    .eq('identity_cluster_id', clusterId)
    .limit(1)
    .single();

  if (existing) {
    await updateExistingObject(existing.id, clusterId, entity, signalId);
    return { object_id: existing.id, cluster_id: clusterId };
  }

  const { data: obj } = await supabaseAdmin
    .from('objects')
    .insert({
      user_id: userId,
      type_id: entity.type,
      name: entity.name,
      identity_cluster_id: clusterId,
      confidence: entity.confidence,
    })
    .select('id')
    .single();

  if (!obj) return null;
  await storeProperties(obj.id, entity.properties, signalId);
  return { object_id: obj.id, cluster_id: clusterId };
}

async function updateExistingObject(
  objectId: string,
  clusterId: string,
  entity: ExtractedEntity,
  signalId: string,
): Promise<void> {
  // Update last_seen
  await supabaseAdmin
    .from('objects')
    .update({ last_seen_at: new Date().toISOString() })
    .eq('id', objectId);

  // Add alias to cluster if new
  const normalized = normalizeName(entity.name);
  try {
    await supabaseAdmin.rpc('array_append_unique', {
      table_name: 'identity_clusters',
      column_name: 'aliases',
      row_id: clusterId,
      new_value: normalized,
    });
  } catch {
    // RPC might not exist — fallback
    try {
      const { data } = await supabaseAdmin
        .from('identity_clusters')
        .select('aliases, source_signal_ids')
        .eq('id', clusterId)
        .single();

      if (data && !data.aliases.includes(normalized)) {
        await supabaseAdmin
          .from('identity_clusters')
          .update({
            aliases: [...data.aliases, normalized],
            source_signal_ids: [...(data.source_signal_ids || []), signalId],
          })
          .eq('id', clusterId);
      }
    } catch {
      // Silently ignore if fallback also fails
    }
  }

  // Store any new properties
  await storeProperties(objectId, entity.properties, signalId);
}

async function storeProperties(
  objectId: string,
  properties: Record<string, string | number | boolean>,
  signalId: string | null,
): Promise<void> {
  const records = Object.entries(properties)
    .filter(([_, v]) => v !== undefined && v !== null && v !== '')
    .map(([name, value]) => ({
      object_id: objectId,
      property_name: name,
      property_value: String(value),
      source_signal_id: signalId,
    }));

  if (records.length === 0) return;

  // Upsert to avoid duplicates
  for (const record of records) {
    try {
      await supabaseAdmin
        .from('object_properties')
        .upsert(record, { onConflict: 'object_id,property_name,property_value' });
    } catch {
      // Ignore constraint violations
    }
  }
}

// ============================================================================
// STRING MATCHING
// ============================================================================

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-záéíóúñü0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Simple similarity score between two strings.
 * Combines token overlap + character-level similarity.
 */
function similarityScore(a: string, b: string): number {
  if (a === b) return 1.0;
  if (!a || !b) return 0;

  // Token overlap (Jaccard)
  const tokensA = new Set(a.split(' '));
  const tokensB = new Set(b.split(' '));
  const intersection = new Set([...tokensA].filter(t => tokensB.has(t)));
  const union = new Set([...tokensA, ...tokensB]);
  const jaccard = intersection.size / union.size;

  // Character-level: one contains the other
  const containsBonus = a.includes(b) || b.includes(a) ? 0.2 : 0;

  // Length similarity
  const lengthRatio = Math.min(a.length, b.length) / Math.max(a.length, b.length);

  return Math.min(1.0, jaccard * 0.6 + containsBonus + lengthRatio * 0.2);
}