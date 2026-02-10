// lib/pipeline/6-semantic/enricher.ts
/**
 * L6: Semantic Enricher
 * 
 * Enriches objects with derived context from their properties,
 * relationships, and timeline. Adds computed fields that make
 * objects more useful for pattern detection and UI display.
 * 
 * Examples:
 * - A person with 5+ links to a company → "Key contact at {company}"
 * - A product mentioned in 10+ signals → "High-visibility product"
 * - A company with transactions → "Active customer" vs "Prospect"
 * 
 * Runs AFTER resolution (L4) and object graph (L5).
 * Writes to: object_tags, object_properties (computed)
 */

import supabaseAdmin from '@/lib/db/client';
import type { CoreObjectType } from '../2-ontology/schema';

// ============================================================================
// TYPES
// ============================================================================

export interface EnrichmentResult {
  object_id: string;
  tags_added: string[];
  properties_added: string[];
  enrichment_type: string;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Enrich a single object with derived context.
 */
export async function enrichObject(
  userId: string,
  objectId: string,
): Promise<EnrichmentResult> {
  const result: EnrichmentResult = {
    object_id: objectId,
    tags_added: [],
    properties_added: [],
    enrichment_type: 'full',
  };

  // Load object with properties, links, timeline
  const { data: obj } = await supabaseAdmin
    .from('objects')
    .select('id, type_id, name, first_seen_at, last_seen_at')
    .eq('id', objectId)
    .single();

  if (!obj) return result;

  // Load relationships
  const { data: links } = await supabaseAdmin
    .from('object_links')
    .select('source_object_id, target_object_id, relationship, strength')
    .or(`source_object_id.eq.${objectId},target_object_id.eq.${objectId}`)
    .eq('user_id', userId);

  // Load timeline count
  const { count: timelineCount } = await supabaseAdmin
    .from('object_timeline')
    .select('id', { count: 'exact', head: true })
    .eq('object_id', objectId);

  // ── Compute enrichments by type ──
  const enrichments = computeEnrichments(obj, links || [], timelineCount || 0);

  // ── Persist tags ──
  for (const tag of enrichments.tags) {
    const { error } = await supabaseAdmin
      .from('object_tags')
      .upsert({
        object_id: objectId,
        tag: tag.tag,
        category: tag.category,
        confidence: tag.confidence,
        source: 'system',
      }, { onConflict: 'object_id,tag' });

    if (!error) result.tags_added.push(tag.tag);
  }

  // ── Persist computed properties ──
  for (const prop of enrichments.properties) {
    const { error } = await supabaseAdmin
      .from('object_properties')
      .upsert({
        object_id: objectId,
        property_name: prop.name,
        property_value: prop.value,
        confidence: 0.9,
        source_signal_id: null,
      }, { onConflict: 'object_id,property_name,property_value' });

    if (!error) result.properties_added.push(prop.name);
  }

  return result;
}

/**
 * Enrich all objects for a user that haven't been enriched recently.
 */
export async function enrichAll(
  userId: string,
  options: { limit?: number; olderThanHours?: number } = {},
): Promise<{ enriched: number; tags_total: number }> {
  const limit = options.limit || 100;

  const { data: objects } = await supabaseAdmin
    .from('objects')
    .select('id')
    .eq('user_id', userId)
    .order('updated_at', { ascending: true })
    .limit(limit);

  let totalTags = 0;
  let enriched = 0;

  for (const obj of objects || []) {
    const result = await enrichObject(userId, obj.id);
    totalTags += result.tags_added.length;
    if (result.tags_added.length > 0 || result.properties_added.length > 0) enriched++;
  }

  return { enriched, tags_total: totalTags };
}

// ============================================================================
// ENRICHMENT LOGIC
// ============================================================================

interface ComputedTag {
  tag: string;
  category: string;
  confidence: number;
}

interface ComputedProperty {
  name: string;
  value: string;
}

function computeEnrichments(
  obj: { id: string; type_id: string; name: string; first_seen_at: string; last_seen_at: string },
  links: Array<{ source_object_id: string; target_object_id: string; relationship: string; strength: number }>,
  timelineCount: number,
): { tags: ComputedTag[]; properties: ComputedProperty[] } {
  const tags: ComputedTag[] = [];
  const properties: ComputedProperty[] = [];

  const totalLinks = links.length;
  const totalStrength = links.reduce((sum, l) => sum + l.strength, 0);

  // ── Activity level ──
  if (timelineCount >= 20) {
    tags.push({ tag: 'highly_active', category: 'activity', confidence: 0.9 });
  } else if (timelineCount >= 5) {
    tags.push({ tag: 'active', category: 'activity', confidence: 0.8 });
  } else if (timelineCount >= 1) {
    tags.push({ tag: 'low_activity', category: 'activity', confidence: 0.7 });
  }

  // ── Connectivity ──
  if (totalLinks >= 10) {
    tags.push({ tag: 'hub', category: 'connectivity', confidence: 0.9 });
  } else if (totalLinks >= 5) {
    tags.push({ tag: 'well_connected', category: 'connectivity', confidence: 0.8 });
  } else if (totalLinks === 0) {
    tags.push({ tag: 'isolated', category: 'connectivity', confidence: 0.7 });
  }

  properties.push({ name: '_link_count', value: String(totalLinks) });
  properties.push({ name: '_timeline_count', value: String(timelineCount) });
  properties.push({ name: '_total_strength', value: String(totalStrength) });

  // ── Type-specific enrichments ──
  if (obj.type_id === 'person') {
    const companyLinks = links.filter(l => l.relationship === 'works_at' || l.relationship === 'mentioned_with');
    if (companyLinks.length > 0) {
      tags.push({ tag: 'has_org_affiliation', category: 'profile', confidence: 0.8 });
    }
    const contactLinks = links.filter(l => l.relationship === 'contacted');
    if (contactLinks.length >= 3) {
      tags.push({ tag: 'frequent_communicator', category: 'behavior', confidence: 0.8 });
    }
  }

  if (obj.type_id === 'company') {
    const personLinks = links.filter(l => l.relationship === 'works_at');
    if (personLinks.length >= 3) {
      tags.push({ tag: 'multi_contact_org', category: 'profile', confidence: 0.8 });
    }
    const transactionLinks = links.filter(l => l.relationship === 'transacted_with');
    if (transactionLinks.length > 0) {
      tags.push({ tag: 'active_customer', category: 'status', confidence: 0.85 });
    } else {
      tags.push({ tag: 'prospect', category: 'status', confidence: 0.5 });
    }
  }

  if (obj.type_id === 'product') {
    if (totalStrength >= 10) {
      tags.push({ tag: 'high_visibility', category: 'importance', confidence: 0.85 });
    }
    const purchaseLinks = links.filter(l => l.relationship === 'purchased');
    if (purchaseLinks.length > 0) {
      properties.push({ name: '_purchase_count', value: String(purchaseLinks.length) });
    }
  }

  // ── Recency ──
  const daysSinceLastSeen = (Date.now() - new Date(obj.last_seen_at).getTime()) / (1000 * 60 * 60 * 24);
  if (daysSinceLastSeen > 30) {
    tags.push({ tag: 'stale', category: 'recency', confidence: 0.7 });
  } else if (daysSinceLastSeen < 1) {
    tags.push({ tag: 'recently_seen', category: 'recency', confidence: 0.9 });
  }

  // ── Longevity ──
  const daysSinceFirstSeen = (Date.now() - new Date(obj.first_seen_at).getTime()) / (1000 * 60 * 60 * 24);
  if (daysSinceFirstSeen > 90) {
    tags.push({ tag: 'established', category: 'longevity', confidence: 0.8 });
  } else if (daysSinceFirstSeen < 7) {
    tags.push({ tag: 'new', category: 'longevity', confidence: 0.9 });
  }

  return { tags, properties };
}