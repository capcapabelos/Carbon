// lib/pipeline/8-patterns/cross-source-correlator.ts
/**
 * L8: Cross-Source Correlator
 * 
 * The highest-value pattern detector. Finds connections between
 * objects that appear across DIFFERENT data sources.
 * 
 * "John" in Gmail + "John" in Oracle DB + "John" in Slack = 
 * cross-source validated entity with high confidence.
 * 
 * A product declining in DB metrics + negative mentions in email =
 * RISK pattern that no single source could reveal.
 * 
 * Operates on the resolved object graph (L5), not raw signals.
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface CrossSourceCorrelation {
  object_id: string;
  object_name: string;
  object_type: string;
  sources: string[];
  source_count: number;
  signal_count: number;
  correlation_type: 'multi_presence' | 'contradictory' | 'reinforcing' | 'complementary';
  confidence: number;
  description: string;
}

export interface CorrelationResult {
  correlations: CrossSourceCorrelation[];
  multi_source_objects: number;
  single_source_objects: number;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Find all objects that appear across multiple data sources.
 * These are the most valuable objects — validated by independent sources.
 */
export async function findCrossSourceCorrelations(
  userId: string,
  options: { minSources?: number; limit?: number } = {},
): Promise<CorrelationResult> {
  const minSources = options.minSources || 2;
  const limit = options.limit || 50;

  // Get all objects with their source lineage
  const { data: objects } = await supabaseAdmin
    .from('objects')
    .select('id, name, type_id')
    .eq('user_id', userId);

  if (!objects || objects.length === 0) {
    return { correlations: [], multi_source_objects: 0, single_source_objects: 0 };
  }

  const correlations: CrossSourceCorrelation[] = [];
  let multiSource = 0;
  let singleSource = 0;

  for (const obj of objects) {
    // Get distinct source_tables from lineage
    const { data: lineage } = await supabaseAdmin
      .from('data_lineage')
      .select('source_table, source_signal_id')
      .eq('target_id', obj.id)
      .eq('target_table', 'objects');

    const sourceTables = [...new Set((lineage || []).map(l => l.source_table).filter(Boolean))] as string[];
    const sourceRoots = [...new Set(sourceTables.map(s => s.split('_')[0]))];
    const signalCount = new Set((lineage || []).map(l => l.source_signal_id).filter(Boolean)).size;

    if (sourceRoots.length >= minSources) {
      multiSource++;

      const correlationType = classifyCorrelation(sourceRoots);

      correlations.push({
        object_id: obj.id,
        object_name: obj.name,
        object_type: obj.type_id,
        sources: sourceRoots,
        source_count: sourceRoots.length,
        signal_count: signalCount,
        correlation_type: correlationType,
        confidence: computeCrossSourceConfidence(sourceRoots.length, signalCount),
        description: buildCorrelationDescription(obj.name, obj.type_id, sourceRoots),
      });
    } else {
      singleSource++;
    }
  }

  // Sort by source_count × signal_count (most validated first)
  correlations.sort((a, b) => (b.source_count * b.signal_count) - (a.source_count * a.signal_count));

  return {
    correlations: correlations.slice(0, limit),
    multi_source_objects: multiSource,
    single_source_objects: singleSource,
  };
}

/**
 * Find objects that exist in source A but NOT in source B.
 * Useful for: "Which customers from Shopify are NOT in our CRM?"
 */
export async function findSourceGaps(
  userId: string,
  sourceA: string,
  sourceB: string,
): Promise<Array<{ object_id: string; name: string; type_id: string }>> {
  // Objects from source A
  const { data: fromA } = await supabaseAdmin
    .from('data_lineage')
    .select('target_id')
    .eq('user_id', userId)
    .eq('target_table', 'objects')
    .ilike('source_table', `${sourceA}%`);

  // Objects from source B
  const { data: fromB } = await supabaseAdmin
    .from('data_lineage')
    .select('target_id')
    .eq('user_id', userId)
    .eq('target_table', 'objects')
    .ilike('source_table', `${sourceB}%`);

  const setB = new Set((fromB || []).map(l => l.target_id));
  const onlyInA = (fromA || []).filter(l => !setB.has(l.target_id)).map(l => l.target_id);
  const uniqueIds = [...new Set(onlyInA)];

  if (uniqueIds.length === 0) return [];

  const { data: objects } = await supabaseAdmin
    .from('objects')
    .select('id, name, type_id')
    .in('id', uniqueIds);

  return (objects || []).map(o => ({
    object_id: o.id,
    name: o.name,
    type_id: o.type_id,
  }));
}

// ============================================================================
// HELPERS
// ============================================================================

function classifyCorrelation(sources: string[]): CrossSourceCorrelation['correlation_type'] {
  const hasDb = sources.some(s => ['oracle', 'mysql', 'postgresql', 'supabase', 'sqlserver', 'dynamodb'].includes(s));
  const hasComm = sources.some(s => ['gmail', 'outlook', 'slack', 'teams'].includes(s));
  const hasCrm = sources.some(s => ['hubspot', 'salesforce'].includes(s));
  const hasEcom = sources.some(s => ['shopify', 'stripe'].includes(s));

  // DB + Communication = complementary (structured data + context)
  if (hasDb && hasComm) return 'complementary';
  // CRM + Ecommerce = reinforcing (both track same customer)
  if (hasCrm && hasEcom) return 'reinforcing';
  // Multiple sources of same category = reinforcing
  if (sources.length >= 3) return 'reinforcing';

  return 'multi_presence';
}

function computeCrossSourceConfidence(sourceCount: number, signalCount: number): number {
  // More sources and signals = higher confidence
  const sourceScore = Math.min(1.0, sourceCount * 0.25); // 4 sources = max
  const signalScore = Math.min(1.0, signalCount * 0.1);  // 10 signals = max
  return Math.round((sourceScore * 0.6 + signalScore * 0.4) * 100) / 100;
}

function buildCorrelationDescription(name: string, type: string, sources: string[]): string {
  const sourceList = sources.join(', ');
  return `"${name}" (${type}) aparece en ${sources.length} fuentes independientes: ${sourceList}. Entidad validada cross-source.`;
}