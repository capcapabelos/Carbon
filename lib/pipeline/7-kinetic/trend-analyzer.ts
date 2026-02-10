// lib/pipeline/7-kinetic/trend-analyzer.ts
/**
 * L7: Trend Analyzer
 * 
 * Analyzes object snapshots over time to detect trends.
 * Compares sequential snapshots to identify:
 * - Monotonic increases/decreases in numeric properties
 * - Acceleration/deceleration of activity
 * - Seasonal or cyclical patterns
 * 
 * Output feeds into L8 (Patterns) as evidence for TREND-type patterns.
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface Trend {
  object_id: string;
  metric: string;
  direction: 'increasing' | 'decreasing' | 'stable' | 'volatile';
  magnitude: number;       // Rate of change per day
  confidence: number;
  data_points: number;
  first_value: number;
  last_value: number;
  period_days: number;
}

export interface TrendAnalysisResult {
  object_id: string;
  trends: Trend[];
  activity_trend: 'increasing' | 'decreasing' | 'stable';
  connectivity_trend: 'growing' | 'shrinking' | 'stable';
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Analyze trends for a single object using its snapshots.
 */
export async function analyzeTrends(
  objectId: string,
  options: { minSnapshots?: number; lookbackDays?: number } = {},
): Promise<TrendAnalysisResult> {
  const minSnapshots = options.minSnapshots || 3;
  const lookbackDays = options.lookbackDays || 30;
  const cutoff = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000).toISOString();

  const { data: snapshots } = await supabaseAdmin
    .from('object_snapshots')
    .select('snapshot_data, snapshot_at')
    .eq('object_id', objectId)
    .gte('snapshot_at', cutoff)
    .order('snapshot_at', { ascending: true });

  const result: TrendAnalysisResult = {
    object_id: objectId,
    trends: [],
    activity_trend: 'stable',
    connectivity_trend: 'stable',
  };

  if (!snapshots || snapshots.length < minSnapshots) return result;

  // Extract numeric time series from snapshots
  const series = extractTimeSeries(snapshots);

  for (const [metric, points] of series.entries()) {
    if (points.length < minSnapshots) continue;

    const trend = computeTrend(objectId, metric, points);
    if (trend) result.trends.push(trend);
  }

  // Activity trend (timeline event count over time)
  const linkTrend = result.trends.find(t => t.metric === '_link_count');
  if (linkTrend) {
    result.connectivity_trend = linkTrend.direction === 'increasing' ? 'growing'
      : linkTrend.direction === 'decreasing' ? 'shrinking' : 'stable';
  }

  const activityTrend = result.trends.find(t => t.metric === '_timeline_count');
  if (activityTrend) {
    result.activity_trend = activityTrend.direction === 'increasing' ? 'increasing'
      : activityTrend.direction === 'decreasing' ? 'decreasing' : 'stable';
  }

  return result;
}

/**
 * Find the most significant trends across all objects for a user.
 */
export async function findSignificantTrends(
  userId: string,
  limit: number = 20,
): Promise<Trend[]> {
  // Get objects with enough snapshots
  const { data: candidates } = await supabaseAdmin
    .from('objects')
    .select('id')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(100);

  const allTrends: Trend[] = [];

  for (const obj of candidates || []) {
    const result = await analyzeTrends(obj.id, { minSnapshots: 3 });
    allTrends.push(...result.trends);
  }

  // Sort by magnitude × confidence (most significant first)
  return allTrends
    .sort((a, b) => Math.abs(b.magnitude) * b.confidence - Math.abs(a.magnitude) * a.confidence)
    .slice(0, limit);
}

// ============================================================================
// COMPUTATION
// ============================================================================

interface DataPoint {
  timestamp: number;  // ms since epoch
  value: number;
}

function extractTimeSeries(
  snapshots: Array<{ snapshot_data: any; snapshot_at: string }>,
): Map<string, DataPoint[]> {
  const series = new Map<string, DataPoint[]>();

  for (const snap of snapshots) {
    const ts = new Date(snap.snapshot_at).getTime();
    const data = snap.snapshot_data as Record<string, any>;

    // Extract numeric properties
    const props = data.properties || {};
    for (const [key, val] of Object.entries(props)) {
      const num = parseFloat(String(val));
      if (!isNaN(num) && isFinite(num)) {
        if (!series.has(key)) series.set(key, []);
        series.get(key)!.push({ timestamp: ts, value: num });
      }
    }

    // link_count and timeline_count as metrics
    if (data.link_count != null) {
      if (!series.has('_link_count')) series.set('_link_count', []);
      series.get('_link_count')!.push({ timestamp: ts, value: data.link_count });
    }
    if (data.tags) {
      if (!series.has('_tag_count')) series.set('_tag_count', []);
      series.get('_tag_count')!.push({ timestamp: ts, value: data.tags.length });
    }
  }

  return series;
}

function computeTrend(objectId: string, metric: string, points: DataPoint[]): Trend | null {
  if (points.length < 2) return null;

  const first = points[0];
  const last = points[points.length - 1];
  const timespanMs = last.timestamp - first.timestamp;
  const timespanDays = timespanMs / (1000 * 60 * 60 * 24);

  if (timespanDays < 0.5) return null; // Need at least half a day

  const totalChange = last.value - first.value;
  const magnitude = totalChange / timespanDays; // Change per day

  // Determine direction
  let direction: Trend['direction'];
  const changeRatio = Math.abs(totalChange) / (Math.abs(first.value) || 1);

  if (changeRatio < 0.05) {
    direction = 'stable';
  } else {
    // Check consistency (is it monotonic or volatile?)
    let increasing = 0;
    let decreasing = 0;
    for (let i = 1; i < points.length; i++) {
      if (points[i].value > points[i - 1].value) increasing++;
      else if (points[i].value < points[i - 1].value) decreasing++;
    }

    const total = increasing + decreasing;
    if (total === 0) {
      direction = 'stable';
    } else if (increasing / total > 0.7) {
      direction = 'increasing';
    } else if (decreasing / total > 0.7) {
      direction = 'decreasing';
    } else {
      direction = 'volatile';
    }
  }

  // Confidence based on number of data points and consistency
  const consistency = direction === 'volatile' ? 0.4
    : direction === 'stable' ? 0.6
    : 0.8;
  const datapointBonus = Math.min(0.2, points.length * 0.02);
  const confidence = Math.min(1.0, consistency + datapointBonus);

  return {
    object_id: objectId,
    metric,
    direction,
    magnitude: Math.round(magnitude * 1000) / 1000,
    confidence,
    data_points: points.length,
    first_value: first.value,
    last_value: last.value,
    period_days: Math.round(timespanDays * 10) / 10,
  };
}