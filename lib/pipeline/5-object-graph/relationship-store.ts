/**
 * L5: Relationship Store
 * 
 * CRUD operations for relationships (object_links) between objects.
 * Handles strength accumulation, evidence tracking, and bidirectional queries.
 * 
 * @module lib/pipeline/5-object-graph/relationship-store
 */

import supabaseAdmin from '@/lib/db/client';
import { inferRelationship } from '../2-ontology/relationships';

// ============================================================================
// TYPES
// ============================================================================

export interface LinkInput {
  user_id: string;
  source_object_id: string;
  source_type: string;
  target_object_id: string;
  target_type: string;
  relationship?: string;
  signal_id: string;
  context?: string;
}

export interface ObjectLink {
  id: string;
  source_object_id: string;
  target_object_id: string;
  relationship: string;
  strength: number;
  first_seen_at: string;
  last_seen_at: string;
  evidence_signal_ids: string[];
}

// ============================================================================
// CREATE / UPDATE
// ============================================================================

/**
 * Create or strengthen a link between two objects.
 * If the link exists, increments strength and adds signal to evidence.
 */
export async function upsertLink(input: LinkInput): Promise<ObjectLink | null> {
  const relationship = input.relationship || inferRelationship(
    input.source_type,
    input.target_type,
    input.context,
  );

  // Check for existing
  const { data: existing } = await supabaseAdmin
    .from('object_links')
    .select('*')
    .eq('user_id', input.user_id)
    .eq('source_object_id', input.source_object_id)
    .eq('target_object_id', input.target_object_id)
    .eq('relationship', relationship)
    .single();

  if (existing) {
    const signals = existing.evidence_signal_ids || [];
    if (!signals.includes(input.signal_id)) signals.push(input.signal_id);

    const { data: updated } = await supabaseAdmin
      .from('object_links')
      .update({
        strength: existing.strength + 1,
        last_seen_at: new Date().toISOString(),
        evidence_signal_ids: signals,
      })
      .eq('id', existing.id)
      .select('*')
      .single();

    return updated;
  }

  // Create new
  const { data: created, error } = await supabaseAdmin
    .from('object_links')
    .insert({
      user_id: input.user_id,
      source_object_id: input.source_object_id,
      target_object_id: input.target_object_id,
      relationship,
      strength: 1,
      evidence_signal_ids: [input.signal_id],
    })
    .select('*')
    .single();

  if (error) {
    console.error('[RelationshipStore] Error creating link:', error.message);
    return null;
  }

  return created;
}

/**
 * Get all links for a specific object (both as source and target).
 */
export async function getLinksForObject(
  userId: string,
  objectId: string,
): Promise<ObjectLink[]> {
  const { data } = await supabaseAdmin
    .from('object_links')
    .select('*')
    .eq('user_id', userId)
    .or(`source_object_id.eq.${objectId},target_object_id.eq.${objectId}`)
    .order('strength', { ascending: false });

  return data || [];
}

/**
 * Get the strongest links in the entire graph.
 */
export async function getStrongestLinks(
  userId: string,
  limit: number = 50,
): Promise<ObjectLink[]> {
  const { data } = await supabaseAdmin
    .from('object_links')
    .select('*')
    .eq('user_id', userId)
    .order('strength', { ascending: false })
    .limit(limit);

  return data || [];
}

/**
 * Remove a link.
 */
export async function removeLink(linkId: string): Promise<void> {
  await supabaseAdmin.from('object_links').delete().eq('id', linkId);
}