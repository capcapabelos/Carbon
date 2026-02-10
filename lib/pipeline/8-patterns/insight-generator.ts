// lib/pipeline/8-patterns/insight-generator.ts
/**
 * L8: Insight Generator
 * 
 * Transforms raw patterns, anomalies, trends, and clusters into
 * human-readable insights ready for the UI.
 * 
 * An insight is a sentence-level observation that a business user
 * can understand without technical context. It's the "so what?"
 * of the entire pipeline.
 * 
 * Insight ≠ Pattern. A pattern is structural data. An insight is
 * the narrative that explains what the pattern means.
 */

import { storePattern, type PatternInput } from './pattern-store';
import type { CrossSourceCorrelation } from './cross-source-correlator';
import type { ObjectCluster } from './cluster-detector';
import type { Anomaly } from '../7-kinetic/anomaly-detector';
import type { Trend } from '../7-kinetic/trend-analyzer';

// ============================================================================
// TYPES
// ============================================================================

export interface Insight {
  title: string;
  body: string;
  category: 'opportunity' | 'risk' | 'observation' | 'recommendation' | 'alert';
  priority: number;    // 1-5
  confidence: number;  // 0-1
  source_type: string; // 'correlation' | 'cluster' | 'anomaly' | 'trend'
  related_object_ids: string[];
  actionable: boolean;
  suggested_action?: string;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Generate insights from all pattern sources and persist them.
 */
export async function generateInsights(
  userId: string,
  data: {
    correlations?: CrossSourceCorrelation[];
    clusters?: ObjectCluster[];
    anomalies?: Anomaly[];
    trends?: Trend[];
  },
): Promise<Insight[]> {
  const insights: Insight[] = [];

  // ── From correlations ──
  if (data.correlations) {
    insights.push(...insightsFromCorrelations(data.correlations));
  }

  // ── From clusters ──
  if (data.clusters) {
    insights.push(...insightsFromClusters(data.clusters));
  }

  // ── From anomalies ──
  if (data.anomalies) {
    insights.push(...insightsFromAnomalies(data.anomalies));
  }

  // ── From trends ──
  if (data.trends) {
    insights.push(...insightsFromTrends(data.trends));
  }

  // Sort by priority × confidence
  insights.sort((a, b) => (b.priority * b.confidence) - (a.priority * a.confidence));

  // Persist as patterns
  for (const insight of insights) {
    await storePattern({
      user_id: userId,
      pattern_type: mapInsightToPatternType(insight.category),
      title: insight.title,
      description: insight.body,
      confidence: insight.confidence,
      priority: insight.priority,
      involves_object_ids: insight.related_object_ids,
      metadata: {
        source_type: insight.source_type,
        actionable: insight.actionable,
        suggested_action: insight.suggested_action,
      },
      expires_in_hours: insight.category === 'alert' ? 48 : undefined,
    });
  }

  return insights;
}

// ============================================================================
// INSIGHT GENERATORS BY SOURCE
// ============================================================================

function insightsFromCorrelations(correlations: CrossSourceCorrelation[]): Insight[] {
  const insights: Insight[] = [];

  // High-value multi-source entities
  const highValue = correlations.filter(c => c.source_count >= 3);
  if (highValue.length > 0) {
    const names = highValue.slice(0, 3).map(c => c.object_name).join(', ');
    insights.push({
      title: `${highValue.length} entidades validadas en múltiples fuentes`,
      body: `${names}${highValue.length > 3 ? ` y ${highValue.length - 3} más` : ''} aparecen en 3+ fuentes independientes. Estos son los datos más fiables del sistema.`,
      category: 'observation',
      priority: 3,
      confidence: 0.9,
      source_type: 'correlation',
      related_object_ids: highValue.map(c => c.object_id),
      actionable: false,
    });
  }

  // Complementary correlations (DB + comms = full picture)
  const complementary = correlations.filter(c => c.correlation_type === 'complementary');
  for (const c of complementary.slice(0, 5)) {
    insights.push({
      title: `Visión completa: ${c.object_name}`,
      body: `"${c.object_name}" tiene datos estructurados (DB) y contexto comunicacional (email/chat). Combinar ambas fuentes da una imagen completa.`,
      category: 'opportunity',
      priority: 3,
      confidence: c.confidence,
      source_type: 'correlation',
      related_object_ids: [c.object_id],
      actionable: true,
      suggested_action: `Revisar el perfil completo de ${c.object_name} en el Data Map`,
    });
  }

  return insights;
}

function insightsFromClusters(clusters: ObjectCluster[]): Insight[] {
  const insights: Insight[] = [];

  // Large clusters = important business relationships
  const large = clusters.filter(c => c.member_count >= 5);
  for (const cluster of large.slice(0, 5)) {
    insights.push({
      title: `Red significativa: ${cluster.label}`,
      body: `${cluster.description} Una red de ${cluster.member_count} entidades conectadas sugiere una relación de negocio importante.`,
      category: 'observation',
      priority: 3,
      confidence: 0.8,
      source_type: 'cluster',
      related_object_ids: cluster.members.map(m => m.id),
      actionable: false,
    });
  }

  // Clusters with high strength = strong relationships
  const strong = clusters.filter(c => c.total_strength >= 10);
  for (const cluster of strong.slice(0, 3)) {
    insights.push({
      title: `Relación fuerte: ${cluster.anchor_name}`,
      body: `Las conexiones alrededor de "${cluster.anchor_name}" tienen fuerza acumulada de ${cluster.total_strength}. Esta relación se refuerza con cada interacción.`,
      category: 'observation',
      priority: 2,
      confidence: 0.85,
      source_type: 'cluster',
      related_object_ids: [cluster.anchor_object_id],
      actionable: false,
    });
  }

  return insights;
}

function insightsFromAnomalies(anomalies: Anomaly[]): Insight[] {
  const insights: Insight[] = [];

  for (const anomaly of anomalies) {
    const priority = anomaly.severity === 'high' ? 5 : anomaly.severity === 'medium' ? 4 : 2;

    insights.push({
      title: anomaly.title,
      body: anomaly.description,
      category: anomaly.severity === 'high' ? 'alert' : 'risk',
      priority,
      confidence: anomaly.z_score ? Math.min(0.95, 0.5 + anomaly.z_score * 0.1) : 0.7,
      source_type: 'anomaly',
      related_object_ids: anomaly.object_id !== 'system' ? [anomaly.object_id] : [],
      actionable: anomaly.severity !== 'low',
      suggested_action: anomaly.severity === 'high' ? 'Investigar inmediatamente' : undefined,
    });
  }

  return insights;
}

function insightsFromTrends(trends: Trend[]): Insight[] {
  const insights: Insight[] = [];

  // Significant increasing trends
  const increasing = trends.filter(t => t.direction === 'increasing' && t.confidence >= 0.7);
  for (const trend of increasing.slice(0, 5)) {
    insights.push({
      title: `Tendencia al alza: ${trend.metric}`,
      body: `${trend.metric} ha pasado de ${trend.first_value} a ${trend.last_value} en ${trend.period_days} días (${trend.data_points} puntos de datos). Tasa: +${Math.abs(trend.magnitude).toFixed(2)}/día.`,
      category: 'observation',
      priority: 3,
      confidence: trend.confidence,
      source_type: 'trend',
      related_object_ids: [trend.object_id],
      actionable: false,
    });
  }

  // Significant decreasing trends = potential risk
  const decreasing = trends.filter(t => t.direction === 'decreasing' && t.confidence >= 0.7);
  for (const trend of decreasing.slice(0, 5)) {
    insights.push({
      title: `Tendencia a la baja: ${trend.metric}`,
      body: `${trend.metric} ha caído de ${trend.first_value} a ${trend.last_value} en ${trend.period_days} días. Tasa: ${trend.magnitude.toFixed(2)}/día.`,
      category: 'risk',
      priority: 4,
      confidence: trend.confidence,
      source_type: 'trend',
      related_object_ids: [trend.object_id],
      actionable: true,
      suggested_action: `Investigar la causa de la caída en ${trend.metric}`,
    });
  }

  return insights;
}

// ============================================================================
// HELPERS
// ============================================================================

function mapInsightToPatternType(category: Insight['category']): PatternInput['pattern_type'] {
  switch (category) {
    case 'opportunity': return 'opportunity';
    case 'risk': return 'risk';
    case 'alert': return 'anomaly';
    case 'recommendation': return 'opportunity';
    case 'observation': return 'relationship';
    default: return 'relationship';
  }
}