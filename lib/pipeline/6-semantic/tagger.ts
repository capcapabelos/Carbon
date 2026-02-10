// lib/pipeline/6-semantic/tagger.ts
/**
 * L6: Auto-Tagger
 * 
 * Generates tags from signal content, properties, and source context.
 * Tags are lightweight labels for filtering, grouping, and search.
 * 
 * Different from categorizer: tags are flat labels, categories are
 * semantic roles. An object can have many tags but few categories.
 * 
 * Writes to: object_tags with category='auto'
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface TagSuggestion {
  tag: string;
  category: string;
  confidence: number;
  reason: string;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Generate and apply tags for an object based on its properties and signals.
 */
export async function autoTag(
  objectId: string,
  context: {
    type_id: string;
    name: string;
    properties: Record<string, string>;
    source_tables: string[];
    raw_content_sample?: string;
  },
): Promise<TagSuggestion[]> {
  const suggestions: TagSuggestion[] = [];

  // ── Source-based tags ──
  suggestions.push(...tagFromSources(context.source_tables));

  // ── Property-based tags ──
  suggestions.push(...tagFromProperties(context.type_id, context.properties));

  // ── Content-based tags ──
  if (context.raw_content_sample) {
    suggestions.push(...tagFromContent(context.raw_content_sample));
  }

  // ── Name-based tags ──
  suggestions.push(...tagFromName(context.name, context.type_id));

  // Deduplicate
  const seen = new Set<string>();
  const unique = suggestions.filter(s => {
    if (seen.has(s.tag)) return false;
    seen.add(s.tag);
    return true;
  });

  // Persist
  for (const tag of unique) {
    try {
      await supabaseAdmin
        .from('object_tags')
        .upsert({
          object_id: objectId,
          tag: tag.tag,
          category: tag.category,
          confidence: tag.confidence,
          source: 'system',
        }, { onConflict: 'object_id,tag' });
    } catch {
      // Ignore constraint violations
    }
  }

  return unique;
}

/**
 * Tag all objects from a specific signal batch.
 */
export async function tagFromSignalBatch(
  userId: string,
  objectIds: string[],
): Promise<number> {
  let totalTags = 0;

  for (const objectId of objectIds) {
    const { data: obj } = await supabaseAdmin
      .from('objects')
      .select('type_id, name, object_properties(property_name, property_value)')
      .eq('id', objectId)
      .single();

    if (!obj) continue;

    // Get source tables from lineage
    const { data: lineage } = await supabaseAdmin
      .from('data_lineage')
      .select('source_table')
      .eq('target_id', objectId)
      .eq('target_table', 'objects');

    const sources = (lineage || []).map((l: any) => l.source_table).filter(Boolean);
    const props = Object.fromEntries(
      ((obj as any).object_properties || []).map((p: any) => [p.property_name, p.property_value])
    );

    const tags = await autoTag(objectId, {
      type_id: (obj as any).type_id,
      name: (obj as any).name,
      properties: props,
      source_tables: sources,
    });

    totalTags += tags.length;
  }

  return totalTags;
}

// ============================================================================
// TAG GENERATORS
// ============================================================================

function tagFromSources(sourceTables: string[]): TagSuggestion[] {
  const tags: TagSuggestion[] = [];
  const sources = new Set(sourceTables.map(s => s.split('_')[0].toLowerCase()));

  // Multi-source objects are more valuable
  if (sources.size >= 3) {
    tags.push({ tag: 'multi_source', category: 'data_quality', confidence: 0.9, reason: `Appears in ${sources.size} sources` });
  }

  // Source-specific tags
  const SOURCE_TAGS: Record<string, string> = {
    oracle: 'from_database', mysql: 'from_database', postgresql: 'from_database',
    supabase: 'from_database', sqlserver: 'from_database', dynamodb: 'from_database',
    gmail: 'from_email', outlook: 'from_email',
    slack: 'from_chat', teams: 'from_chat',
    shopify: 'from_ecommerce', stripe: 'from_ecommerce',
    notion: 'from_docs', drive: 'from_docs',
    hubspot: 'from_crm', salesforce: 'from_crm',
  };

  for (const source of sources) {
    const tag = SOURCE_TAGS[source];
    if (tag) {
      tags.push({ tag, category: 'source', confidence: 0.95, reason: `Found in ${source}` });
    }
  }

  return tags;
}

function tagFromProperties(typeId: string, props: Record<string, string>): TagSuggestion[] {
  const tags: TagSuggestion[] = [];

  // Has email → contactable
  if (props.email) {
    tags.push({ tag: 'has_email', category: 'contact', confidence: 0.95, reason: 'Email available' });
  }
  if (props.phone) {
    tags.push({ tag: 'has_phone', category: 'contact', confidence: 0.95, reason: 'Phone available' });
  }
  if (props.domain) {
    tags.push({ tag: 'has_website', category: 'contact', confidence: 0.9, reason: 'Domain available' });
  }

  // Price/amount indicators
  if (props.price || props.amount) {
    const val = parseFloat(props.price || props.amount || '0');
    if (val >= 10000) {
      tags.push({ tag: 'high_value', category: 'value', confidence: 0.8, reason: `Amount: ${val}` });
    } else if (val >= 1000) {
      tags.push({ tag: 'mid_value', category: 'value', confidence: 0.8, reason: `Amount: ${val}` });
    }
  }

  // Status-based
  if (props.status) {
    const status = props.status.toLowerCase();
    if (['active', 'completed', 'paid'].includes(status)) {
      tags.push({ tag: `status_${status}`, category: 'status', confidence: 0.9, reason: `Status: ${status}` });
    }
  }

  return tags;
}

function tagFromContent(content: string): TagSuggestion[] {
  const tags: TagSuggestion[] = [];
  const lower = content.toLowerCase();

  // Urgency signals
  if (/urgent|asap|immediately|critical|deadline/i.test(lower)) {
    tags.push({ tag: 'urgent', category: 'priority', confidence: 0.7, reason: 'Urgency keywords in content' });
  }

  // Sentiment signals
  if (/complaint|unhappy|dissatisfied|cancel|refund/i.test(lower)) {
    tags.push({ tag: 'negative_sentiment', category: 'sentiment', confidence: 0.6, reason: 'Negative keywords' });
  }
  if (/thank|great|excellent|appreciate|recommend/i.test(lower)) {
    tags.push({ tag: 'positive_sentiment', category: 'sentiment', confidence: 0.6, reason: 'Positive keywords' });
  }

  // Financial content
  if (/invoice|payment|budget|quote|proposal/i.test(lower)) {
    tags.push({ tag: 'financial_context', category: 'topic', confidence: 0.7, reason: 'Financial keywords' });
  }

  // Contract/legal
  if (/contract|agreement|terms|nda|legal/i.test(lower)) {
    tags.push({ tag: 'legal_context', category: 'topic', confidence: 0.7, reason: 'Legal keywords' });
  }

  return tags;
}

function tagFromName(name: string, typeId: string): TagSuggestion[] {
  const tags: TagSuggestion[] = [];
  const lower = name.toLowerCase();

  if (typeId === 'company') {
    // Detect company type from name
    if (/\.com|\.io|\.ai|tech|software|digital/i.test(lower)) {
      tags.push({ tag: 'tech_company', category: 'industry', confidence: 0.5, reason: 'Tech keywords in name' });
    }
    if (/bank|finance|capital|invest/i.test(lower)) {
      tags.push({ tag: 'finance_company', category: 'industry', confidence: 0.5, reason: 'Finance keywords in name' });
    }
  }

  return tags;
}