// ═══════════════════════════════════════════════════════════════════════════════
// lib/neo4j/pattern-detector.ts — Pattern Detection Engine v1.0
// ═══════════════════════════════════════════════════════════════════════════════
//
// PURE ENGINEERING, ZERO AI.
//
// The Pattern Detector reads CanvasIntelligence (live graph state) and
// identifies patterns through deterministic rules. Each detector is a
// function that returns 0 or more DetectedPattern[] with confidence,
// severity, affected entities, and evidence.
//
// This is the INPUT for the AI Evaluator (message 2). The AI doesn't
// search for patterns — it evaluates patterns pre-detected here.
//
// DESIGN PRINCIPLES:
//   1. Every detector is independent — can run in any order
//   2. Every pattern has measurable evidence — not opinions
//   3. Confidence is calculated from data, not guessed
//   4. suggestedDomains maps directly to CapabilityDomain nodes in Neo4j
//   5. Cheap to run — no DB calls, pure computation on LiveContext
//
// ═══════════════════════════════════════════════════════════════════════════════

import type {
  CanvasIntelligence,
  TypeIntelligence,
  AnomalyProfile,
  PropertyProfile,
  RelationshipEdge,
  SegmentProfile,
  LinkPatternProfile,
  PulseTrendPoint,
} from '@/lib/neo4j/canvas-intelligence';

// ============================================================================
// TYPES
// ============================================================================

export interface DetectedPattern {
  /** Unique pattern identifier: detectorName__typeName or detectorName__global */
  patternId: string;

  /** Pattern class name — matches :Pattern nodes if we materialize them */
  name: string;

  /** Human-readable title for display */
  title: string;

  /** What this pattern means */
  description: string;

  /** Severity level */
  severity: 'info' | 'warning' | 'critical';

  /** How confident we are this pattern is real (0-1) */
  confidence: number;

  /** How much impact addressing this would have (0-1) */
  impact: number;

  /** How urgent is this — time-sensitive? (0-1) */
  urgency: number;

  /** Entities affected by this pattern */
  affectedEntities: Array<{
    type: 'ObjectType' | 'Property' | 'Segment' | 'Anomaly' | 'Relationship';
    name: string;
    id?: string;
  }>;

  /** Human-readable evidence points — what data supports this detection */
  evidence: string[];

  /** Which CapabilityDomains could help solve this */
  suggestedDomains: string[];

  /** Additional structured data for the AI evaluator */
  metadata: Record<string, any>;
}

export interface PatternDetectionResult {
  /** All detected patterns, sorted by impact × confidence descending */
  patterns: DetectedPattern[];

  /** Execution stats */
  stats: {
    detectorsRun: number;
    patternsFound: number;
    criticalCount: number;
    warningCount: number;
    infoCount: number;
    durationMs: number;
  };
}

// ============================================================================
// DETECTOR REGISTRY — Each detector is a pure function
// ============================================================================

type PatternDetector = (intel: CanvasIntelligence) => DetectedPattern[];

const DETECTORS: Array<{ name: string; fn: PatternDetector }> = [
  { name: 'health_declining',         fn: detectHealthDeclining },
  { name: 'health_critical',          fn: detectHealthCritical },
  { name: 'anomaly_cluster',          fn: detectAnomalyCluster },
  { name: 'anomaly_unresolved',       fn: detectAnomalyUnresolved },
  { name: 'drift_accelerating',       fn: detectDriftAccelerating },
  { name: 'stale_data',               fn: detectStaleData },
  { name: 'orphan_type',              fn: detectOrphanType },
  { name: 'single_point_of_failure',  fn: detectSinglePointOfFailure },
  { name: 'unbalanced_population',    fn: detectUnbalancedPopulation },
  { name: 'missing_relationship',     fn: detectMissingRelationship },
  { name: 'property_sparse',          fn: detectPropertySparse },
  { name: 'segment_imbalance',        fn: detectSegmentImbalance },
  { name: 'high_risk_concentration',  fn: detectHighRiskConcentration },
  { name: 'cascade_risk',             fn: detectCascadeRisk },
  { name: 'schema_fragility',         fn: detectSchemaFragility },
];

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Run all pattern detectors against a CanvasIntelligence snapshot.
 * Pure computation — no DB calls, no AI calls.
 *
 * @param intel - Live intelligence from buildLiveContext()
 * @returns All detected patterns sorted by score
 */
export function detectPatterns(intel: CanvasIntelligence): PatternDetectionResult {
  const t0 = Date.now();
  const allPatterns: DetectedPattern[] = [];

  for (const detector of DETECTORS) {
    try {
      const patterns = detector.fn(intel);
      allPatterns.push(...patterns);
    } catch (err) {
      // Individual detector failure shouldn't kill the whole run
      console.error(`[PatternDetector] ${detector.name} failed:`, err);
    }
  }

  // Sort by composite score: impact × confidence, then urgency as tiebreaker
  allPatterns.sort((a, b) => {
    const scoreA = a.impact * a.confidence + a.urgency * 0.2;
    const scoreB = b.impact * b.confidence + b.urgency * 0.2;
    return scoreB - scoreA;
  });

  const durationMs = Date.now() - t0;

  return {
    patterns: allPatterns,
    stats: {
      detectorsRun: DETECTORS.length,
      patternsFound: allPatterns.length,
      criticalCount: allPatterns.filter(p => p.severity === 'critical').length,
      warningCount: allPatterns.filter(p => p.severity === 'warning').length,
      infoCount: allPatterns.filter(p => p.severity === 'info').length,
      durationMs,
    },
  };
}

/**
 * Run a single detector by name. Useful for testing.
 */
export function runDetector(
  name: string,
  intel: CanvasIntelligence,
): DetectedPattern[] {
  const detector = DETECTORS.find(d => d.name === name);
  if (!detector) throw new Error(`Unknown detector: ${name}`);
  return detector.fn(intel);
}

/** List all available detector names */
export function listDetectors(): string[] {
  return DETECTORS.map(d => d.name);
}

// ============================================================================
// DETECTOR 1: HEALTH DECLINING
// ============================================================================
// Detects types whose health is trending downward across pulse history.
// Evidence: at least 2 pulse points showing consistent decline.

function detectHealthDeclining(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const { trend } = intel.pulse;

  if (trend.length < 2) return patterns;

  // Global health trend
  const first = trend[trend.length - 1]; // oldest
  const last = trend[0]; // newest
  const delta = last.health - first.health;

  if (delta < -0.05) { // More than 5% decline
    const declinePct = Math.abs(delta * 100).toFixed(1);
    const momentum = intel.pulse.momentum;

    patterns.push({
      patternId: 'health_declining__global',
      name: 'health_declining',
      title: 'Data quality is declining across your types',
      description: `Overall data quality dropped ${declinePct}% across ${trend.length} recent checks. ${momentum === 'declining' ? 'The trend is continuing downward.' : ''}`,
      severity: delta < -0.15 ? 'critical' : 'warning',
      confidence: Math.min(0.9, 0.5 + trend.length * 0.1),
      impact: Math.min(1, Math.abs(delta) * 3),
      urgency: momentum === 'declining' ? 0.8 : 0.5,
      affectedEntities: intel.scope.types.map(t => ({
        type: 'ObjectType' as const, name: t.name, id: t.id,
      })),
      evidence: [
        `Health: ${(first.health * 100).toFixed(0)}% → ${(last.health * 100).toFixed(0)}% over ${trend.length} pulses`,
        `Momentum: ${momentum}`,
        `Drift score: ${(intel.pulse.driftScore * 100).toFixed(0)}%`,
      ],
      suggestedDomains: ['DataStore', 'InSuite', 'Orchestration'],
      metadata: { delta, trendPoints: trend.length, momentum },
    });
  }

  return patterns;
}

// ============================================================================
// DETECTOR 2: HEALTH CRITICAL
// ============================================================================
// Detects individual types with critically low health scores.

function detectHealthCritical(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];

  for (const t of intel.scope.types) {
    if (t.healthScore < 0.4) {
      const isFocus = t.role === 'focus';
      patterns.push({
        patternId: `health_critical__${t.name}`,
        name: 'health_critical',
        title: `${t.name} has significant data quality issues`,
        description: `${t.name} has multiple data problems affecting ${t.totalObjects} records. ${isFocus ? 'This is your primary focus type — high priority.' : ''}`,
        severity: t.healthScore < 0.2 ? 'critical' : 'warning',
        confidence: 0.95, // Health score is a computed fact
        impact: isFocus ? 0.9 : 0.6,
        urgency: t.healthScore < 0.2 ? 0.9 : 0.6,
        affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
        evidence: [
          `${t.totalObjects} records in ${t.name}`,
          `Data quality assessment: ${(t.healthScore * 100).toFixed(0)}% of expected standards`,
          `Priority: ${t.role === 'focus' ? 'high (focus type)' : 'standard'}`,
        ],
        suggestedDomains: ['DataStore', 'InSuite', 'Orchestration'],
        metadata: { healthScore: t.healthScore, riskScore: t.riskScore, role: t.role },
      });
    }
  }

  return patterns;
}

// ============================================================================
// DETECTOR 3: ANOMALY CLUSTER
// ============================================================================
// Detects types that have multiple anomalies — indicates systemic issues.

function detectAnomalyCluster(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];

  // Group anomalies by parent type
  const byType = new Map<string, AnomalyProfile[]>();
  for (const a of intel.scope.anomalies) {
    if (!byType.has(a.parentTypeName)) byType.set(a.parentTypeName, []);
    byType.get(a.parentTypeName)!.push(a);
  }

  for (const [typeName, anomalies] of byType) {
    if (anomalies.length >= 2) {
      const criticalCount = anomalies.filter(a => a.severity === 'critical' || a.severity === 'high').length;
      const type = intel.scope.types.find(t => t.name === typeName);

      patterns.push({
        patternId: `anomaly_cluster__${typeName}`,
        name: 'anomaly_cluster',
        title: `${typeName} has ${anomalies.length} data issues that need attention`,
        description: `Multiple issues found in ${typeName}: ${anomalies.map(a => a.description || a.anomalyType).join('; ')}.`,
        severity: criticalCount >= 2 ? 'critical' : 'warning',
        confidence: 0.9,
        impact: Math.min(1, 0.4 + anomalies.length * 0.15),
        urgency: criticalCount > 0 ? 0.8 : 0.5,
        affectedEntities: [
          { type: 'ObjectType', name: typeName, id: type?.id },
          ...anomalies.map(a => ({
            type: 'Anomaly' as const,
            name: `${a.anomalyType} (${a.severity})`,
          })),
        ],
        evidence: anomalies.map(a =>
          `${a.anomalyType} [${a.severity}]: ${a.description}${a.metric ? ` (${a.metric}: expected ${a.expected}, got ${a.actual})` : ''}`
        ),
        suggestedDomains: ['DataStore', 'InSuite', 'Transform'],
        metadata: { anomalyCount: anomalies.length, criticalCount, types: anomalies.map(a => a.anomalyType) },
      });
    }
  }

  return patterns;
}

// ============================================================================
// DETECTOR 4: ANOMALY UNRESOLVED
// ============================================================================
// Detects high/critical severity anomalies that exist in the scope.

function detectAnomalyUnresolved(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];

  const critical = intel.scope.anomalies.filter(
    a => a.severity === 'critical' || a.severity === 'high'
  );

  for (const a of critical) {
    const type = intel.scope.types.find(t => t.name === a.parentTypeName);
    patterns.push({
      patternId: `anomaly_unresolved__${a.parentTypeName}__${a.anomalyType}`,
      name: 'anomaly_unresolved',
      title: `${a.parentTypeName}: ${a.description || a.anomalyType}`,
      description: `${a.parentTypeName} has an unresolved issue: ${a.description}${a.metric ? ` (${a.metric}: expected ${a.expected}, actual ${a.actual})` : ''}`,
      severity: a.severity === 'critical' ? 'critical' : 'warning',
      confidence: 0.95,
      impact: a.severity === 'critical' ? 0.85 : 0.65,
      urgency: a.severity === 'critical' ? 0.9 : 0.7,
      affectedEntities: [
        { type: 'ObjectType', name: a.parentTypeName, id: type?.id },
        { type: 'Anomaly', name: `${a.anomalyType} (${a.severity})` },
      ],
      evidence: [
        `Type: ${a.anomalyType}`,
        `Severity: ${a.severity}`,
        `Description: ${a.description}`,
        a.metric ? `Metric: ${a.metric} — expected ${a.expected}, actual ${a.actual}` : '',
      ].filter(Boolean),
      suggestedDomains: ['InSuite', 'DataStore', 'Communication'],
      metadata: { anomalyType: a.anomalyType, severity: a.severity },
    });
  }

  return patterns;
}

// ============================================================================
// DETECTOR 5: DRIFT ACCELERATING
// ============================================================================
// Detects when drift is increasing over time — environment becoming unstable.

function detectDriftAccelerating(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const { driftScore, driftEvents, momentum, trend } = intel.pulse;

  // High drift + declining momentum = environment is destabilizing
  if (driftScore > 0.2 && momentum === 'declining') {
    patterns.push({
      patternId: 'drift_accelerating__global',
      name: 'drift_accelerating',
      title: 'Your data is changing rapidly — review recent changes',
      description: `Drift score is ${(driftScore * 100).toFixed(0)}% with declining momentum. ${driftEvents.length} drift event(s) detected.`,
      severity: driftScore > 0.4 ? 'critical' : 'warning',
      confidence: Math.min(0.95, 0.6 + driftScore),
      impact: Math.min(1, driftScore * 2),
      urgency: 0.85,
      affectedEntities: intel.scope.types.map(t => ({
        type: 'ObjectType' as const, name: t.name, id: t.id,
      })),
      evidence: [
        `Drift score: ${(driftScore * 100).toFixed(0)}%`,
        `Momentum: ${momentum}`,
        `Drift events: ${driftEvents.length}`,
        ...driftEvents.slice(0, 3).map((e: any) => `• ${e.description || JSON.stringify(e)}`),
      ],
      suggestedDomains: ['InSuite', 'Orchestration', 'DataStore'],
      metadata: { driftScore, momentum, eventCount: driftEvents.length },
    });
  }

  return patterns;
}

// ============================================================================
// DETECTOR 6: STALE DATA
// ============================================================================
// Detects types with population data suggesting staleness or inactivity.

function detectStaleData(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];

  for (const t of intel.scope.types) {
    if (!t.populationDigest) continue;
    const { totalActive, totalInactive, growthRate, recentTrend } = t.populationDigest;

    // High inactive ratio
    const total = totalActive + totalInactive;
    if (total > 0 && totalInactive > 0) {
      const inactiveRatio = totalInactive / total;

      if (inactiveRatio > 0.3) {
        patterns.push({
          patternId: `stale_data__${t.name}`,
          name: 'stale_data',
          title: `${t.name} has ${(inactiveRatio * 100).toFixed(0)}% inactive records`,
          description: `${totalInactive} of ${total} records in ${t.name} are inactive. ${growthRate < 0 ? 'Population is also shrinking.' : ''}`,
          severity: inactiveRatio > 0.6 ? 'warning' : 'info',
          confidence: 0.85,
          impact: inactiveRatio > 0.5 ? 0.7 : 0.4,
          urgency: 0.3,
          affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
          evidence: [
            `Active: ${totalActive}, Inactive: ${totalInactive} (${(inactiveRatio * 100).toFixed(0)}%)`,
            `Growth rate: ${growthRate > 0 ? '+' : ''}${(growthRate * 100).toFixed(1)}%`,
            `Trend: ${recentTrend}`,
          ],
          suggestedDomains: ['DataStore', 'Orchestration', 'Transform'],
          metadata: { inactiveRatio, totalActive, totalInactive, growthRate },
        });
      }
    }

    // Negative growth
    if (growthRate < -0.1) {
      patterns.push({
        patternId: `stale_data_shrinking__${t.name}`,
        name: 'stale_data',
        title: `${t.name} population is shrinking`,
        description: `${t.name} has a growth rate of ${(growthRate * 100).toFixed(1)}%. Data may be decaying or not being refreshed.`,
        severity: 'info',
        confidence: 0.8,
        impact: 0.4,
        urgency: 0.2,
        affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
        evidence: [`Growth rate: ${(growthRate * 100).toFixed(1)}%`, `Trend: ${recentTrend}`],
        suggestedDomains: ['DataStore', 'Streaming', 'Orchestration'],
        metadata: { growthRate },
      });
    }
  }

  return patterns;
}

// ============================================================================
// DETECTOR 7: ORPHAN TYPE
// ============================================================================
// Detects ObjectTypes with no relationships to other scoped types.

function detectOrphanType(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const { types, relationships, linkPatterns } = intel.scope;

  if (types.length < 2) return patterns; // Can't be orphan if only 1 type

  // Build connected set
  const connected = new Set<string>();
  for (const r of relationships) {
    connected.add(r.sourceName);
    connected.add(r.targetName);
  }
  for (const lp of linkPatterns) {
    connected.add(lp.sourceName);
    connected.add(lp.targetName);
  }

  for (const t of types) {
    if (!connected.has(t.name) && t.flowRole === 'isolated') {
      patterns.push({
        patternId: `orphan_type__${t.name}`,
        name: 'orphan_type',
        title: `${t.name} has no links to other data types`,
        description: `${t.name} has no relationships to other types in scope. It may be missing foreign key links or might need to be connected.`,
        severity: 'info',
        confidence: 0.9,
        impact: 0.3,
        urgency: 0.1,
        affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
        evidence: [
          `${t.name} has ${t.totalObjects} records`,
          `No links found to other data types in scope`,
          `Not connected to any data flows`,
        ],
        suggestedDomains: ['InSuite', 'Transform'],
        metadata: { flowRole: t.flowRole, hubScore: t.hubScore },
      });
    }
  }

  return patterns;
}

// ============================================================================
// DETECTOR 8: SINGLE POINT OF FAILURE
// ============================================================================
// Detects types that many others depend on (high hub + cascade impact).

function detectSinglePointOfFailure(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];

  for (const t of intel.scope.types) {
    if (t.hubScore > 0.8 && t.cascadeImpact > 0.5) {
      patterns.push({
        patternId: `single_point_of_failure__${t.name}`,
        name: 'single_point_of_failure',
        title: `${t.name} is a critical dependency — other data types depend on it`,
        description: `${t.name} connects to many other data types. If its data quality degrades, it cascades to everything linked to it. Currently at ${(t.healthScore * 100).toFixed(0)}% data quality with ${t.totalObjects} records.`,
        severity: t.healthScore < 0.6 ? 'critical' : 'warning',
        confidence: 0.9,
        impact: t.cascadeImpact,
        urgency: t.healthScore < 0.6 ? 0.8 : 0.4,
        affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
        evidence: [
          `${t.totalObjects} records in ${t.name}`,
          `Connected to ${intel.scope.relationships.filter(r => r.sourceName === t.name || r.targetName === t.name).length} other types`,
          `Data quality: ${(t.healthScore * 100).toFixed(0)}%`,
        ],
        suggestedDomains: ['InSuite', 'DataStore', 'CacheState', 'Orchestration'],
        metadata: { hubScore: t.hubScore, cascadeImpact: t.cascadeImpact, contagionRisk: t.contagionRisk },
      });
    }
  }

  return patterns;
}

// ============================================================================
// DETECTOR 9: UNBALANCED POPULATION
// ============================================================================
// Detects when one type has vastly more objects than others (10:1+ ratio).

function detectUnbalancedPopulation(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const { types } = intel.scope;

  if (types.length < 2) return patterns;

  const populations = types.map(t => ({ name: t.name, count: t.totalObjects, id: t.id }))
    .filter(t => t.count > 0)
    .sort((a, b) => b.count - a.count);

  if (populations.length < 2) return patterns;

  const largest = populations[0];
  const smallest = populations[populations.length - 1];

  if (smallest.count > 0 && largest.count / smallest.count > 10) {
    const ratio = (largest.count / smallest.count).toFixed(0);
    patterns.push({
      patternId: `unbalanced_population__${largest.name}_vs_${smallest.name}`,
      name: 'unbalanced_population',
      title: `Population imbalance: ${largest.name} is ${ratio}× larger than ${smallest.name}`,
      description: `${largest.name} has ${largest.count} objects while ${smallest.name} has only ${smallest.count}. This ${ratio}:1 ratio may indicate missing data, incomplete sync, or a modeling issue.`,
      severity: 'info',
      confidence: 0.85,
      impact: 0.3,
      urgency: 0.1,
      affectedEntities: [
        { type: 'ObjectType', name: largest.name, id: largest.id },
        { type: 'ObjectType', name: smallest.name, id: smallest.id },
      ],
      evidence: populations.map(p => `${p.name}: ${p.count} objects`),
      suggestedDomains: ['DataStore', 'Transform'],
      metadata: { ratio: largest.count / smallest.count, populations },
    });
  }

  return patterns;
}

// ============================================================================
// DETECTOR 10: MISSING RELATIONSHIP
// ============================================================================
// Detects when link patterns suggest FK relationships that aren't materialized.

function detectMissingRelationship(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];

  for (const lp of intel.scope.linkPatterns) {
    // Low coverage on inferred FK = relationship exists but is sparse
    if (lp.inferredFK && lp.coverage < 0.5) {
      patterns.push({
        patternId: `missing_relationship__${lp.sourceName}__${lp.targetName}`,
        name: 'missing_relationship',
        title: `Weak link: ${lp.sourceName} → ${lp.targetName} (${(lp.coverage * 100).toFixed(0)}% coverage)`,
        description: `An inferred FK "${lp.inferredFK}" connects ${lp.sourceName} to ${lp.targetName}, but only ${(lp.coverage * 100).toFixed(0)}% of records have valid references. This suggests data integrity issues.`,
        severity: lp.coverage < 0.2 ? 'warning' : 'info',
        confidence: 0.8,
        impact: 0.5,
        urgency: 0.3,
        affectedEntities: [
          { type: 'ObjectType', name: lp.sourceName },
          { type: 'ObjectType', name: lp.targetName },
        ],
        evidence: [
          `Inferred FK: ${lp.inferredFK}`,
          `Coverage: ${(lp.coverage * 100).toFixed(0)}%`,
          `Link type: ${lp.linkType}`,
          `Cardinality: ${lp.cardinality || 'unknown'}`,
        ],
        suggestedDomains: ['DataStore', 'Transform', 'InSuite'],
        metadata: { inferredFK: lp.inferredFK, coverage: lp.coverage },
      });
    }
  }

  return patterns;
}

// ============================================================================
// DETECTOR 11: PROPERTY SPARSE
// ============================================================================
// Detects types where many properties have low completeness.

function detectPropertySparse(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];

  // Group properties by parent type
  const byType = new Map<string, PropertyProfile[]>();
  for (const p of intel.scope.properties) {
    if (!byType.has(p.parentTypeName)) byType.set(p.parentTypeName, []);
    byType.get(p.parentTypeName)!.push(p);
  }

  for (const [typeName, props] of byType) {
    if (props.length < 3) continue; // Need enough props to judge

    const sparse = props.filter(p => p.completeness < 0.5);
    const sparseRatio = sparse.length / props.length;

    if (sparseRatio > 0.4) {
      const type = intel.scope.types.find(t => t.name === typeName);
      patterns.push({
        patternId: `property_sparse__${typeName}`,
        name: 'property_sparse',
        title: `${typeName} has ${sparse.length} columns with significant missing data (${(sparseRatio * 100).toFixed(0)}%)`,
        description: `${sparse.length} of ${props.length} properties in ${typeName} have less than 50% completeness. Data quality may be insufficient for reliable analysis.`,
        severity: sparseRatio > 0.6 ? 'warning' : 'info',
        confidence: 0.85,
        impact: 0.5,
        urgency: 0.2,
        affectedEntities: [
          { type: 'ObjectType', name: typeName, id: type?.id },
          ...sparse.slice(0, 5).map(p => ({
            type: 'Property' as const,
            name: `${p.name} (${(p.completeness * 100).toFixed(0)}%)`,
          })),
        ],
        evidence: [
          `Total properties: ${props.length}`,
          `Sparse (<50% complete): ${sparse.length}`,
          ...sparse.slice(0, 5).map(p => `${p.name}: ${(p.completeness * 100).toFixed(0)}% complete`),
        ],
        suggestedDomains: ['DataStore', 'Transform'],
        metadata: { sparseCount: sparse.length, totalProps: props.length, sparseRatio },
      });
    }
  }

  return patterns;
}

// ============================================================================
// DETECTOR 12: SEGMENT IMBALANCE
// ============================================================================
// Detects when one segment dominates (>80% of population).

function detectSegmentImbalance(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];

  // Group segments by parent type
  const byType = new Map<string, SegmentProfile[]>();
  for (const s of intel.scope.segments) {
    if (!byType.has(s.parentTypeName)) byType.set(s.parentTypeName, []);
    byType.get(s.parentTypeName)!.push(s);
  }

  for (const [typeName, segs] of byType) {
    if (segs.length < 2) continue;

    const dominant = segs.find(s => s.percentage > 80);
    if (dominant) {
      patterns.push({
        patternId: `segment_imbalance__${typeName}`,
        name: 'segment_imbalance',
        title: `${typeName}: segment "${dominant.name}" dominates at ${dominant.percentage.toFixed(0)}%`,
        description: `The segment "${dominant.name}" contains ${dominant.percentage.toFixed(0)}% of ${typeName}'s population. Other segments may be underrepresented or the segmentation criteria may need revision.`,
        severity: 'info',
        confidence: 0.9,
        impact: 0.25,
        urgency: 0.1,
        affectedEntities: [
          { type: 'ObjectType', name: typeName },
          { type: 'Segment', name: dominant.name },
        ],
        evidence: segs.map(s => `${s.name}: ${s.memberCount} members (${s.percentage.toFixed(0)}%)`),
        suggestedDomains: ['InSuite', 'Transform'],
        metadata: { dominantSegment: dominant.name, dominantPct: dominant.percentage },
      });
    }
  }

  return patterns;
}

// ============================================================================
// DETECTOR 13: HIGH RISK CONCENTRATION
// ============================================================================
// Detects when risk is concentrated in a small number of types.

function detectHighRiskConcentration(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const { types } = intel.scope;

  if (types.length < 2) return patterns;

  const highRisk = types.filter(t => t.riskScore > 0.6);
  const highRiskRatio = highRisk.length / types.length;

  // If more than half of types are high risk, it's a systemic issue
  if (highRisk.length >= 2 && highRiskRatio > 0.5) {
    patterns.push({
      patternId: 'high_risk_concentration__global',
      name: 'high_risk_concentration',
      title: `${highRisk.length} of ${types.length} data types need attention`,
      description: `${(highRiskRatio * 100).toFixed(0)}% of types in scope have risk scores above 60%. This suggests systemic issues across the ecosystem, not isolated problems.`,
      severity: 'critical',
      confidence: 0.9,
      impact: 0.8,
      urgency: 0.7,
      affectedEntities: highRisk.map(t => ({ type: 'ObjectType' as const, name: t.name, id: t.id })),
      evidence: highRisk.map(t => `${t.name}: risk ${(t.riskScore * 100).toFixed(0)}%, health ${(t.healthScore * 100).toFixed(0)}%`),
      suggestedDomains: ['InSuite', 'DataStore', 'Communication', 'Orchestration'],
      metadata: { highRiskCount: highRisk.length, totalTypes: types.length },
    });
  }

  return patterns;
}

// ============================================================================
// DETECTOR 14: CASCADE RISK
// ============================================================================
// Detects types with high contagion risk that are already unhealthy.

function detectCascadeRisk(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];

  for (const t of intel.scope.types) {
    if (t.contagionRisk > 0.5 && t.healthScore < 0.6) {
      patterns.push({
        patternId: `cascade_risk__${t.name}`,
        name: 'cascade_risk',
        title: `Issues in ${t.name} may affect connected data`,
        description: `${t.name} has data quality issues (${(t.healthScore * 100).toFixed(0)}% quality) and is connected to many other types. Problems here are likely to affect downstream data.`,
        severity: 'critical',
        confidence: 0.85,
        impact: t.contagionRisk,
        urgency: 0.85,
        affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
        evidence: [
          `Health: ${(t.healthScore * 100).toFixed(0)}%`,
          `Contagion risk: ${(t.contagionRisk * 100).toFixed(0)}%`,
          `Cascade impact: ${(t.cascadeImpact * 100).toFixed(0)}%`,
          `Hub score: ${t.hubScore.toFixed(2)}`,
        ],
        suggestedDomains: ['InSuite', 'DataStore', 'Communication', 'Orchestration'],
        metadata: { contagionRisk: t.contagionRisk, cascadeImpact: t.cascadeImpact, healthScore: t.healthScore },
      });
    }
  }

  return patterns;
}

// ============================================================================
// DETECTOR 15: SCHEMA FRAGILITY
// ============================================================================
// Detects types with schema issues: no PK, many FKs but low coverage, etc.

function detectSchemaFragility(intel: CanvasIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];

  for (const t of intel.scope.types) {
    if (!t.schemaDigest) continue;
    const { columnCount, primaryKey, foreignKeys, keyColumns } = t.schemaDigest;

    const issues: string[] = [];

    // No primary key identified
    if (!primaryKey) {
      issues.push('No primary key identified');
    }

    // Very few columns — might be under-modeled
    if (columnCount < 3 && t.totalObjects > 10) {
      issues.push(`Only ${columnCount} columns for ${t.totalObjects} objects — potentially under-modeled`);
    }

    // Many FKs but type has low relationship coverage
    if (foreignKeys.length > 0) {
      const relDigest = t.relationshipDigest;
      if (relDigest && relDigest.outgoing.length === 0 && relDigest.incoming.length === 0) {
        issues.push(`${foreignKeys.length} FK columns (${foreignKeys.join(', ')}) but no materialized relationships`);
      }
    }

    // Key columns with low completeness
    const weakKeys = keyColumns.filter(c =>
      (c.role === 'identifier' || c.role === 'primary' || c.role === 'foreign_key') &&
      c.completeness < 0.8
    );
    if (weakKeys.length > 0) {
      issues.push(`${weakKeys.length} key column(s) with <80% completeness: ${weakKeys.map(k => `${k.name}(${(k.completeness * 100).toFixed(0)}%)`).join(', ')}`);
    }

    if (issues.length > 0) {
      patterns.push({
        patternId: `schema_fragility__${t.name}`,
        name: 'schema_fragility',
        title: `${t.name} has structural data issues`,
        description: `${issues.length} schema issue(s) detected in ${t.name}: ${issues[0]}${issues.length > 1 ? ` (+${issues.length - 1} more)` : ''}.`,
        severity: issues.length >= 3 ? 'warning' : 'info',
        confidence: 0.75,
        impact: 0.4,
        urgency: 0.2,
        affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
        evidence: issues,
        suggestedDomains: ['Transform', 'InSuite', 'DataStore'],
        metadata: { issues, columnCount, hasPK: !!primaryKey, fkCount: foreignKeys.length },
      });
    }
  }

  return patterns;
}