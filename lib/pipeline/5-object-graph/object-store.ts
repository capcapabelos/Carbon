/**
 * L5: Object Graph — The Digital Twin
 * 
 * Stores resolved objects and their relationships.
 * Provides graph queries: neighbors, paths, clusters.
 * Tracks data lineage for every piece of information.
 * 
 * @module lib/pipeline/5-object-graph/object-store
 */

import supabaseAdmin from '@/lib/db/client';
import type { ResolvedEntity } from '../4-resolution/resolver';
import type { ExtractedRelationship } from '../3-extraction/entity-extractor';

// ============================================================================
// TYPES
// ============================================================================

export interface GraphObject {
  id: string;
  user_id: string;
  type_id: string;
  name: string;
  confidence: number;
  first_seen_at: string;
  last_seen_at: string;
  properties: Record<string, string>;
  tags: string[];
  link_count: number;
}

export interface GraphLink {
  id: string;
  source_object_id: string;
  source_name: string;
  source_type: string;
  target_object_id: string;
  target_name: string;
  target_type: string;
  relationship: string;
  strength: number;
}

// ============================================================================
// STORE RELATIONSHIPS
// ============================================================================

/**
 * Store extracted relationships as object_links.
 * Requires entities to already be resolved (have object_ids).
 */
export async function storeRelationships(
  userId: string,
  relationships: ExtractedRelationship[],
  resolvedEntities: ResolvedEntity[],
  signalId: string,
): Promise<number> {
  let stored = 0;

  // Build name→objectId lookup
  const nameToId = new Map<string, string>();
  for (const re of resolvedEntities) {
    nameToId.set(`${re.type}:${re.name.toLowerCase()}`, re.object_id);
  }

  for (const rel of relationships) {
    const sourceKey = `${rel.source_type}:${rel.source_name.toLowerCase()}`;
    const targetKey = `${rel.target_type}:${rel.target_name.toLowerCase()}`;
    const sourceObjectId = nameToId.get(sourceKey);
    const targetObjectId = nameToId.get(targetKey);

    if (!sourceObjectId || !targetObjectId || sourceObjectId === targetObjectId) continue;

    // Upsert: increment strength if exists
    const { data: existing } = await supabaseAdmin
      .from('object_links')
      .select('id, strength, evidence_signal_ids')
      .eq('user_id', userId)
      .eq('source_object_id', sourceObjectId)
      .eq('target_object_id', targetObjectId)
      .eq('relationship', rel.relationship)
      .single();

    if (existing) {
      const signals = existing.evidence_signal_ids || [];
      if (!signals.includes(signalId)) signals.push(signalId);

      await supabaseAdmin
        .from('object_links')
        .update({
          strength: existing.strength + 1,
          last_seen_at: new Date().toISOString(),
          evidence_signal_ids: signals,
        })
        .eq('id', existing.id);
    } else {
      try {
        await supabaseAdmin
          .from('object_links')
          .insert({
            user_id: userId,
            source_object_id: sourceObjectId,
            target_object_id: targetObjectId,
            relationship: rel.relationship,
            strength: 1,
            evidence_signal_ids: [signalId],
          });
      } catch {
        // Ignore constraint violations
      }
    }

    stored++;
  }

  return stored;
}

// ============================================================================
// TIMELINE
// ============================================================================

/**
 * Record a timeline event for an object.
 */
export async function recordTimelineEvent(
  userId: string,
  objectId: string,
  eventType: string,
  summary: string,
  signalId: string,
  occurredAt?: string,
): Promise<void> {
  await supabaseAdmin.from('object_timeline').insert({
    user_id: userId,
    object_id: objectId,
    event_type: eventType,
    event_summary: summary,
    source_signal_id: signalId,
    occurred_at: occurredAt || new Date().toISOString(),
  });
}

// ============================================================================
// GRAPH QUERIES
// ============================================================================

/**
 * Get all objects for a user, with properties and link counts.
 */
export async function getObjects(
  userId: string,
  options: { type?: string; limit?: number; offset?: number } = {},
): Promise<GraphObject[]> {
  let query = supabaseAdmin
    .from('objects')
    .select('*, object_properties(*), object_tags(*)')
    .eq('user_id', userId)
    .order('last_seen_at', { ascending: false })
    .limit(options.limit || 100);

  if (options.type) query = query.eq('type_id', options.type);
  if (options.offset) query = query.range(options.offset, options.offset + (options.limit || 100) - 1);

  const { data, error } = await query;
  if (error || !data) return [];

  // Count links for each object
  const objectIds = data.map(d => d.id);
  const { data: linkCounts } = await supabaseAdmin
    .from('object_links')
    .select('source_object_id, target_object_id')
    .or(`source_object_id.in.(${objectIds.join(',')}),target_object_id.in.(${objectIds.join(',')})`)
    .eq('user_id', userId);

  const countMap = new Map<string, number>();
  for (const link of linkCounts || []) {
    countMap.set(link.source_object_id, (countMap.get(link.source_object_id) || 0) + 1);
    countMap.set(link.target_object_id, (countMap.get(link.target_object_id) || 0) + 1);
  }

  return data.map(obj => ({
    id: obj.id,
    user_id: obj.user_id,
    type_id: obj.type_id,
    name: obj.name,
    confidence: obj.confidence,
    first_seen_at: obj.first_seen_at,
    last_seen_at: obj.last_seen_at,
    properties: Object.fromEntries(
      (obj.object_properties || []).map((p: any) => [p.property_name, p.property_value])
    ),
    tags: (obj.object_tags || []).map((t: any) => t.tag),
    link_count: countMap.get(obj.id) || 0,
  }));
}

/**
 * Get all links for a user (or for specific objects).
 */
export async function getLinks(
  userId: string,
  objectIds?: string[],
): Promise<GraphLink[]> {
  let query = supabaseAdmin
    .from('object_links')
    .select(`
      id, relationship, strength,
      source:source_object_id(id, name, type_id),
      target:target_object_id(id, name, type_id)
    `)
    .eq('user_id', userId)
    .order('strength', { ascending: false })
    .limit(500);

  if (objectIds && objectIds.length > 0) {
    query = query.or(
      `source_object_id.in.(${objectIds.join(',')}),target_object_id.in.(${objectIds.join(',')})`
    );
  }

  const { data, error } = await query;
  if (error || !data) return [];

  return data.map((link: any) => ({
    id: link.id,
    source_object_id: link.source.id,
    source_name: link.source.name,
    source_type: link.source.type_id,
    target_object_id: link.target.id,
    target_name: link.target.name,
    target_type: link.target.type_id,
    relationship: link.relationship,
    strength: link.strength,
  }));
}

/**
 * Get neighbors of an object (directly connected objects).
 */
export async function getNeighbors(userId: string, objectId: string): Promise<GraphObject[]> {
  const links = await getLinks(userId, [objectId]);
  const neighborIds = new Set<string>();

  for (const link of links) {
    if (link.source_object_id === objectId) neighborIds.add(link.target_object_id);
    else neighborIds.add(link.source_object_id);
  }

  if (neighborIds.size === 0) return [];

  const { data } = await supabaseAdmin
    .from('objects')
    .select('*, object_properties(*), object_tags(*)')
    .eq('user_id', userId)
    .in('id', Array.from(neighborIds));

  return (data || []).map(obj => ({
    id: obj.id,
    user_id: obj.user_id,
    type_id: obj.type_id,
    name: obj.name,
    confidence: obj.confidence,
    first_seen_at: obj.first_seen_at,
    last_seen_at: obj.last_seen_at,
    properties: Object.fromEntries(
      (obj.object_properties || []).map((p: any) => [p.property_name, p.property_value])
    ),
    tags: (obj.object_tags || []).map((t: any) => t.tag),
    link_count: 0,
  }));
}