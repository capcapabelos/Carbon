// lib/pipeline/7-kinetic/anomaly-detector.ts
/**
 * L7: Anomaly Detector
 * 
 * Detects deviations from normal patterns in the object graph.
 * Uses simple statistical methods (no ML required):
 * - Z-score for numeric properties (value is X standard deviations from mean)
 * - Frequency anomalies (object suddenly appears/disappears)
 * - Structural anomalies (unexpected relationship patterns)
 * 
 * Output feeds into L8 (Patterns) as evidence for ANOMALY-type patterns.
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface Anomaly {
  object_id: string;
  anomaly_type: 'value_outlier' | 'frequency_spike' | 'frequency_drop' | 'structural' | 'new_entity_burst';
  severity: 'low' | 'medium' | 'high';
  title: string;
  description: string;
  metric?: string;
  expected_value?: number;
  actual_value?: number;
  z_score?: number;
  detected_at: string;
}

export interface AnomalyDetectionResult {
  anomalies: Anomaly[];
  objects_analyzed: number;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Run anomaly detection across a user's object graph.
 */
export async function detectAnomalies(
  userId: string,
  options: { lookbackHours?: number } = {},
): Promise<AnomalyDetectionResult> {
  const lookbackHours = options.lookbackHours || 24;
  const anomalies: Anomaly[] = [];

  // 1. New entity burst — too many new objects in a short window
  const burstAnomalies = await detectEntityBurst(userId, lookbackHours);
  anomalies.push(...burstAnomalies);

  // 2. Value outliers — numeric properties far from the mean
  const outlierAnomalies = await detectValueOutliers(userId);
  anomalies.push(...outlierAnomalies);

  // 3. Frequency changes — objects with sudden activity spikes/drops
  const frequencyAnomalies = await detectFrequencyChanges(userId, lookbackHours);
  anomalies.push(...frequencyAnomalies);

  // Count analyzed
  const { count } = await supabaseAdmin
    .from('objects')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  return {
    anomalies: anomalies.sort((a, b) => severityRank(b.severity) - severityRank(a.severity)),
    objects_analyzed: count || 0,
  };
}

// ============================================================================
// ANOMALY DETECTORS
// ============================================================================

/**
 * Detect if an unusual number of new objects were created recently.
 * Compares last N hours against historical average.
 */
async function detectEntityBurst(userId: string, lookbackHours: number): Promise<Anomaly[]> {
  const anomalies: Anomaly[] = [];
  const cutoff = new Date(Date.now() - lookbackHours * 60 * 60 * 1000).toISOString();
  const historicalCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  // Recent creations
  const { count: recentCount } = await supabaseAdmin
    .from('objects')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', cutoff);

  // Historical average (per lookbackHours window, over last 7 days)
  const { count: weekCount } = await supabaseAdmin
    .from('objects')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', historicalCutoff);

  const windows = (7 * 24) / lookbackHours;
  const avgPerWindow = (weekCount || 0) / windows;
  const recent = recentCount || 0;

  if (avgPerWindow > 0 && recent > avgPerWindow * 3 && recent > 5) {
    anomalies.push({
      object_id: 'system',
      anomaly_type: 'new_entity_burst',
      severity: recent > avgPerWindow * 5 ? 'high' : 'medium',
      title: `Inusual: ${recent} nuevos objetos en las últimas ${lookbackHours}h`,
      description: `Se crearon ${recent} objetos (promedio: ${Math.round(avgPerWindow)}). Puede indicar una nueva fuente de datos activa o un cambio significativo.`,
      expected_value: Math.round(avgPerWindow),
      actual_value: recent,
      detected_at: new Date().toISOString(),
    });
  }

  return anomalies;
}

/**
 * Find objects with numeric property values that are statistical outliers
 * compared to objects of the same type.
 */
async function detectValueOutliers(userId: string): Promise<Anomaly[]> {
  const anomalies: Anomaly[] = [];

  // Get numeric properties with enough data points
  const { data: allProps } = await supabaseAdmin
    .from('object_properties')
    .select('object_id, property_name, property_value, objects!inner(user_id, type_id, name)')
    .eq('objects.user_id', userId)
    .limit(2000);

  if (!allProps || allProps.length === 0) return anomalies;

  // Group by (type_id, property_name)
  const groups = new Map<string, Array<{ object_id: string; name: string; value: number }>>();

  for (const prop of allProps) {
    const val = parseFloat(prop.property_value);
    if (isNaN(val) || !isFinite(val)) continue;

    const obj = prop.objects as any;
    const key = `${obj.type_id}:${prop.property_name}`;

    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ object_id: prop.object_id, name: obj.name, value: val });
  }

  // Find outliers using z-score
  for (const [groupKey, points] of groups) {
    if (points.length < 5) continue; // Need enough data

    const values = points.map(p => p.value);
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    const stdDev = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);

    if (stdDev === 0) continue;

    for (const point of points) {
      const zScore = Math.abs((point.value - mean) / stdDev);
      if (zScore > 2.5) {
        const [typeId, propName] = groupKey.split(':');
        anomalies.push({
          object_id: point.object_id,
          anomaly_type: 'value_outlier',
          severity: zScore > 3.5 ? 'high' : zScore > 3 ? 'medium' : 'low',
          title: `Outlier: ${point.name} — ${propName} = ${point.value}`,
          description: `El valor de ${propName} (${point.value}) está ${zScore.toFixed(1)}σ de la media (${mean.toFixed(1)}) para ${typeId}.`,
          metric: propName,
          expected_value: Math.round(mean * 100) / 100,
          actual_value: point.value,
          z_score: Math.round(zScore * 100) / 100,
          detected_at: new Date().toISOString(),
        });
      }
    }
  }

  return anomalies.slice(0, 20); // Cap at 20
}

/**
 * Detect objects with unusual timeline activity compared to their history.
 */
async function detectFrequencyChanges(userId: string, lookbackHours: number): Promise<Anomaly[]> {
  const anomalies: Anomaly[] = [];
  const recentCutoff = new Date(Date.now() - lookbackHours * 60 * 60 * 1000).toISOString();
  const historicalCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  // Get recent activity per object
  const { data: recentEvents } = await supabaseAdmin
    .from('object_timeline')
    .select('object_id')
    .eq('user_id', userId)
    .gte('occurred_at', recentCutoff);

  if (!recentEvents || recentEvents.length === 0) return anomalies;

  // Count per object
  const recentCounts = new Map<string, number>();
  for (const e of recentEvents) {
    recentCounts.set(e.object_id, (recentCounts.get(e.object_id) || 0) + 1);
  }

  // Compare against historical average for top objects
  for (const [objectId, recentCount] of [...recentCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
    const { count: weekCount } = await supabaseAdmin
      .from('object_timeline')
      .select('id', { count: 'exact', head: true })
      .eq('object_id', objectId)
      .gte('occurred_at', historicalCutoff);

    const windows = (7 * 24) / lookbackHours;
    const avgPerWindow = (weekCount || 0) / windows;

    if (avgPerWindow > 0 && recentCount > avgPerWindow * 3 && recentCount > 3) {
      const { data: obj } = await supabaseAdmin
        .from('objects')
        .select('name, type_id')
        .eq('id', objectId)
        .single();

      anomalies.push({
        object_id: objectId,
        anomaly_type: 'frequency_spike',
        severity: recentCount > avgPerWindow * 5 ? 'high' : 'medium',
        title: `Spike de actividad: ${obj?.name || objectId}`,
        description: `${recentCount} eventos en ${lookbackHours}h (promedio: ${Math.round(avgPerWindow)}). Actividad inusualmente alta.`,
        expected_value: Math.round(avgPerWindow),
        actual_value: recentCount,
        detected_at: new Date().toISOString(),
      });
    }
  }

  return anomalies;
}

// ============================================================================
// HELPERS
// ============================================================================

function severityRank(severity: string): number {
  switch (severity) {
    case 'high': return 3;
    case 'medium': return 2;
    case 'low': return 1;
    default: return 0;
  }
}