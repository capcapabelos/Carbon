// ═══════════════════════════════════════════════════════════════════════════════
// lib/neo4j/twin-pattern-detector.ts — Global Pattern Detection Engine v1.0
// ═══════════════════════════════════════════════════════════════════════════════
//
// PURE ENGINEERING, ZERO AI.
//
// Global equivalent of pattern-detector.ts. Key difference:
//   - pattern-detector.ts takes CanvasIntelligence (scoped to canvas)
//   - THIS takes TwinIntelligence (entire user graph)
//
// All 15 original detectors are adapted to work with the TwinIntelligence
// shape, plus 3 new detectors that only make sense at global scope:
//
//   16. cross_community_risk    — Risk concentrated in bridge nodes between communities
//   17. ecosystem_fragmentation — Too many isolated types (low graph density)
//   18. global_health_gradient  — Health varies drastically across communities
//
// DESIGN: Each detector is a pure function. No DB calls. No AI calls.
// Input: TwinIntelligence (pre-built by twin-intelligence.ts)
// Output: DetectedPattern[] with confidence, severity, evidence
//
// ═══════════════════════════════════════════════════════════════════════════════

import type {
  TwinIntelligence,
  TypeIntelligence,
  AnomalyProfile,
  PropertyProfile,
  RelationshipEdge,
  SegmentProfile,
  LinkPatternProfile,
  CommunityProfile,
} from '@/lib/neo4j/twin-intelligence';

// ============================================================================
// TYPES
// ============================================================================

export interface DetectedPattern {
  patternId: string;
  name: string;
  title: string;
  description: string;
  severity: 'info' | 'warning' | 'critical';
  confidence: number;
  impact: number;
  urgency: number;
  affectedEntities: Array<{
    type: 'ObjectType' | 'Property' | 'Segment' | 'Anomaly' | 'Relationship' | 'Community';
    name: string;
    id?: string;
  }>;
  evidence: string[];
  suggestedDomains: string[];
  metadata: Record<string, any>;
}

export interface PatternDetectionResult {
  patterns: DetectedPattern[];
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
// DETECTOR REGISTRY
// ============================================================================

type Detector = (intel: TwinIntelligence) => DetectedPattern[];

const DETECTORS: Array<{ name: string; fn: Detector }> = [
  // Original 15 — adapted for TwinIntelligence
  { name: 'health_critical',          fn: detectHealthCritical },
  { name: 'anomaly_cluster',          fn: detectAnomalyCluster },
  { name: 'anomaly_unresolved',       fn: detectAnomalyUnresolved },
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
  // New global-only detectors
  { name: 'cross_community_risk',     fn: detectCrossCommunityRisk },
  { name: 'ecosystem_fragmentation',  fn: detectEcosystemFragmentation },
  { name: 'global_health_gradient',   fn: detectGlobalHealthGradient },
];

// ============================================================================
// PUBLIC API
// ============================================================================

export function detectGlobalPatterns(intel: TwinIntelligence): PatternDetectionResult {
  const t0 = Date.now();
  const allPatterns: DetectedPattern[] = [];

  for (const detector of DETECTORS) {
    try {
      const patterns = detector.fn(intel);
      allPatterns.push(...patterns);
    } catch (err) {
      console.error(`[TwinPatternDetector] ${detector.name} failed:`, err);
    }
  }

  allPatterns.sort((a, b) => {
    const scoreA = a.impact * a.confidence + a.urgency * 0.2;
    const scoreB = b.impact * b.confidence + b.urgency * 0.2;
    return scoreB - scoreA;
  });

  return {
    patterns: allPatterns,
    stats: {
      detectorsRun: DETECTORS.length,
      patternsFound: allPatterns.length,
      criticalCount: allPatterns.filter(p => p.severity === 'critical').length,
      warningCount: allPatterns.filter(p => p.severity === 'warning').length,
      infoCount: allPatterns.filter(p => p.severity === 'info').length,
      durationMs: Date.now() - t0,
    },
  };
}

export function runDetector(name: string, intel: TwinIntelligence): DetectedPattern[] {
  const d = DETECTORS.find(d => d.name === name);
  if (!d) throw new Error(`Unknown detector: ${name}`);
  return d.fn(intel);
}

export function listDetectors(): string[] {
  return DETECTORS.map(d => d.name);
}

// ============================================================================
// DETECTOR 1: HEALTH CRITICAL
// ============================================================================

function detectHealthCritical(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  for (const t of intel.scope.types) {
    if (t.healthScore < 0.4) {
      patterns.push({
        patternId: `health_critical__${t.name}`,
        name: 'health_critical',
        title: `${t.name} has significant data quality issues`,
        description: `${t.name} health at ${pct(t.healthScore)} with ${t.totalObjects.toLocaleString()} records.`,
        severity: t.healthScore < 0.2 ? 'critical' : 'warning',
        confidence: 0.95,
        impact: t.hubScore > 0.5 ? 0.9 : 0.6,
        urgency: t.healthScore < 0.2 ? 0.9 : 0.6,
        affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
        evidence: [
          `Health: ${pct(t.healthScore)}`,
          `Records: ${t.totalObjects.toLocaleString()}`,
          `Hub score: ${t.hubScore.toFixed(2)}`,
        ],
        suggestedDomains: ['DataStore', 'InSuite'],
        metadata: { healthScore: t.healthScore, hubScore: t.hubScore },
      });
    }
  }
  return patterns;
}

// ============================================================================
// DETECTOR 2: ANOMALY CLUSTER
// ============================================================================

function detectAnomalyCluster(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const byType = new Map<string, AnomalyProfile[]>();
  for (const a of intel.scope.anomalies) {
    if (!byType.has(a.parentTypeName)) byType.set(a.parentTypeName, []);
    byType.get(a.parentTypeName)!.push(a);
  }
  for (const [typeName, anomalies] of byType) {
    if (anomalies.length >= 2) {
      const critCount = anomalies.filter(a => a.severity === 'critical' || a.severity === 'high').length;
      patterns.push({
        patternId: `anomaly_cluster__${typeName}`,
        name: 'anomaly_cluster',
        title: `${typeName} has ${anomalies.length} data issues`,
        description: `Multiple issues in ${typeName}: ${anomalies.map(a => a.anomalyType).join(', ')}.`,
        severity: critCount >= 2 ? 'critical' : 'warning',
        confidence: 0.9,
        impact: Math.min(1, 0.4 + anomalies.length * 0.15),
        urgency: critCount > 0 ? 0.8 : 0.5,
        affectedEntities: [
          { type: 'ObjectType', name: typeName },
          ...anomalies.map(a => ({ type: 'Anomaly' as const, name: `${a.anomalyType} (${a.severity})` })),
        ],
        evidence: anomalies.map(a => `${a.anomalyType} [${a.severity}]: ${a.description}`),
        suggestedDomains: ['DataStore', 'InSuite', 'Transform'],
        metadata: { anomalyCount: anomalies.length, criticalCount: critCount },
      });
    }
  }
  return patterns;
}

// ============================================================================
// DETECTOR 3: ANOMALY UNRESOLVED
// ============================================================================

function detectAnomalyUnresolved(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const critical = intel.scope.anomalies.filter(a => a.severity === 'critical' || a.severity === 'high');
  for (const a of critical) {
    patterns.push({
      patternId: `anomaly_unresolved__${a.parentTypeName}__${a.anomalyType}`,
      name: 'anomaly_unresolved',
      title: `${a.parentTypeName}: ${a.description || a.anomalyType}`,
      description: `Unresolved ${a.severity} issue in ${a.parentTypeName}.`,
      severity: a.severity === 'critical' ? 'critical' : 'warning',
      confidence: 0.95,
      impact: a.severity === 'critical' ? 0.85 : 0.65,
      urgency: a.severity === 'critical' ? 0.9 : 0.7,
      affectedEntities: [{ type: 'ObjectType', name: a.parentTypeName }],
      evidence: [`Type: ${a.anomalyType}`, `Severity: ${a.severity}`, `Description: ${a.description}`].filter(Boolean),
      suggestedDomains: ['InSuite', 'DataStore'],
      metadata: { anomalyType: a.anomalyType, severity: a.severity },
    });
  }
  return patterns;
}

// ============================================================================
// DETECTOR 4: STALE DATA
// ============================================================================

function detectStaleData(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  for (const t of intel.scope.types) {
    if (!t.populationDigest) continue;
    const { totalActive, totalInactive, growthRate } = t.populationDigest;
    const total = totalActive + totalInactive;
    if (total > 0 && totalInactive > 0) {
      const ratio = totalInactive / total;
      if (ratio > 0.3) {
        patterns.push({
          patternId: `stale_data__${t.name}`,
          name: 'stale_data',
          title: `${t.name} has ${pct(ratio)} inactive records`,
          description: `${totalInactive} of ${total} records inactive.`,
          severity: ratio > 0.6 ? 'warning' : 'info',
          confidence: 0.85, impact: ratio > 0.5 ? 0.7 : 0.4, urgency: 0.3,
          affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
          evidence: [`Active: ${totalActive}`, `Inactive: ${totalInactive}`, `Growth: ${(growthRate * 100).toFixed(1)}%`],
          suggestedDomains: ['DataStore', 'Orchestration'],
          metadata: { inactiveRatio: ratio, growthRate },
        });
      }
    }
  }
  return patterns;
}

// ============================================================================
// DETECTOR 5: ORPHAN TYPE
// ============================================================================

function detectOrphanType(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  if (intel.scope.types.length < 2) return patterns;
  const connected = new Set<string>();
  for (const r of intel.scope.relationships) { connected.add(r.sourceName); connected.add(r.targetName); }
  for (const lp of intel.scope.linkPatterns) { connected.add(lp.sourceName); connected.add(lp.targetName); }
  for (const t of intel.scope.types) {
    if (!connected.has(t.name) && t.flowRole === 'isolated') {
      patterns.push({
        patternId: `orphan_type__${t.name}`,
        name: 'orphan_type',
        title: `${t.name} has no links to other types`,
        description: `${t.name} is isolated with ${t.totalObjects.toLocaleString()} records.`,
        severity: 'info', confidence: 0.9, impact: 0.3, urgency: 0.1,
        affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
        evidence: [`${t.totalObjects} records`, 'No relationships found', `Flow: ${t.flowRole}`],
        suggestedDomains: ['InSuite', 'Transform'],
        metadata: { flowRole: t.flowRole },
      });
    }
  }
  return patterns;
}

// ============================================================================
// DETECTOR 6: SINGLE POINT OF FAILURE
// ============================================================================

function detectSinglePointOfFailure(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  for (const t of intel.scope.types) {
    if (t.hubScore > 0.8 && t.cascadeImpact > 0.5) {
      patterns.push({
        patternId: `spof__${t.name}`,
        name: 'single_point_of_failure',
        title: `${t.name} is a critical dependency`,
        description: `Hub score ${t.hubScore.toFixed(2)}, cascade impact ${pct(t.cascadeImpact)}.`,
        severity: t.healthScore < 0.6 ? 'critical' : 'warning',
        confidence: 0.9, impact: t.cascadeImpact, urgency: t.healthScore < 0.6 ? 0.8 : 0.4,
        affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
        evidence: [`Hub: ${t.hubScore.toFixed(2)}`, `Cascade: ${pct(t.cascadeImpact)}`, `Health: ${pct(t.healthScore)}`],
        suggestedDomains: ['InSuite', 'DataStore', 'Orchestration'],
        metadata: { hubScore: t.hubScore, cascadeImpact: t.cascadeImpact },
      });
    }
  }
  return patterns;
}

// ============================================================================
// DETECTOR 7: UNBALANCED POPULATION
// ============================================================================

function detectUnbalancedPopulation(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const pops = intel.scope.types.map(t => ({ name: t.name, count: t.totalObjects, id: t.id }))
    .filter(t => t.count > 0).sort((a, b) => b.count - a.count);
  if (pops.length < 2) return patterns;
  const largest = pops[0]; const smallest = pops[pops.length - 1];
  if (smallest.count > 0 && largest.count / smallest.count > 10) {
    const ratio = (largest.count / smallest.count).toFixed(0);
    patterns.push({
      patternId: `unbalanced__${largest.name}_vs_${smallest.name}`,
      name: 'unbalanced_population',
      title: `${largest.name} is ${ratio}× larger than ${smallest.name}`,
      description: `${largest.count.toLocaleString()} vs ${smallest.count.toLocaleString()} records.`,
      severity: 'info', confidence: 0.85, impact: 0.3, urgency: 0.1,
      affectedEntities: [{ type: 'ObjectType', name: largest.name, id: largest.id }, { type: 'ObjectType', name: smallest.name, id: smallest.id }],
      evidence: pops.map(p => `${p.name}: ${p.count.toLocaleString()}`),
      suggestedDomains: ['DataStore', 'Transform'],
      metadata: { ratio: largest.count / smallest.count },
    });
  }
  return patterns;
}

// ============================================================================
// DETECTOR 8: MISSING RELATIONSHIP
// ============================================================================

function detectMissingRelationship(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  for (const lp of intel.scope.linkPatterns) {
    if (lp.inferredFK && lp.coverage < 0.5) {
      patterns.push({
        patternId: `missing_rel__${lp.sourceName}__${lp.targetName}`,
        name: 'missing_relationship',
        title: `Weak link: ${lp.sourceName} → ${lp.targetName} (${pct(lp.coverage)})`,
        description: `FK "${lp.inferredFK}" has only ${pct(lp.coverage)} coverage.`,
        severity: lp.coverage < 0.2 ? 'warning' : 'info',
        confidence: 0.8, impact: 0.5, urgency: 0.3,
        affectedEntities: [{ type: 'ObjectType', name: lp.sourceName }, { type: 'ObjectType', name: lp.targetName }],
        evidence: [`FK: ${lp.inferredFK}`, `Coverage: ${pct(lp.coverage)}`, `Type: ${lp.linkType}`],
        suggestedDomains: ['DataStore', 'Transform'],
        metadata: { inferredFK: lp.inferredFK, coverage: lp.coverage },
      });
    }
  }
  return patterns;
}

// ============================================================================
// DETECTOR 9: PROPERTY SPARSE
// ============================================================================

function detectPropertySparse(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const byType = new Map<string, PropertyProfile[]>();
  for (const p of intel.scope.properties) {
    if (!byType.has(p.parentTypeName)) byType.set(p.parentTypeName, []);
    byType.get(p.parentTypeName)!.push(p);
  }
  for (const [typeName, props] of byType) {
    if (props.length < 3) continue;
    const sparse = props.filter(p => p.completeness < 0.5);
    const ratio = sparse.length / props.length;
    if (ratio > 0.4) {
      patterns.push({
        patternId: `sparse__${typeName}`,
        name: 'property_sparse',
        title: `${typeName}: ${sparse.length}/${props.length} columns under 50% complete`,
        description: `${pct(ratio)} of properties have low completeness.`,
        severity: ratio > 0.6 ? 'warning' : 'info',
        confidence: 0.85, impact: 0.5, urgency: 0.2,
        affectedEntities: [
          { type: 'ObjectType', name: typeName },
          ...sparse.slice(0, 3).map(p => ({ type: 'Property' as const, name: `${p.name} (${pct(p.completeness)})` })),
        ],
        evidence: sparse.slice(0, 5).map(p => `${p.name}: ${pct(p.completeness)}`),
        suggestedDomains: ['DataStore', 'Transform'],
        metadata: { sparseCount: sparse.length, totalProps: props.length },
      });
    }
  }
  return patterns;
}

// ============================================================================
// DETECTOR 10: SEGMENT IMBALANCE
// ============================================================================

function detectSegmentImbalance(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const byType = new Map<string, SegmentProfile[]>();
  for (const seg of intel.scope.segments) {
    if (!byType.has(seg.parentTypeName)) byType.set(seg.parentTypeName, []);
    byType.get(seg.parentTypeName)!.push(seg);
  }
  for (const [typeName, segs] of byType) {
    if (segs.length < 2) continue;
    const dominant = segs.find(seg => seg.percentage > 80);
    if (dominant) {
      patterns.push({
        patternId: `seg_imbalance__${typeName}`,
        name: 'segment_imbalance',
        title: `${typeName}: "${dominant.name}" dominates at ${dominant.percentage.toFixed(0)}%`,
        description: `One segment contains most of the population.`,
        severity: 'info', confidence: 0.9, impact: 0.25, urgency: 0.1,
        affectedEntities: [{ type: 'ObjectType', name: typeName }, { type: 'Segment', name: dominant.name }],
        evidence: segs.map(seg => `${seg.name}: ${seg.percentage.toFixed(0)}%`),
        suggestedDomains: ['InSuite', 'Transform'],
        metadata: { dominantPct: dominant.percentage },
      });
    }
  }
  return patterns;
}

// ============================================================================
// DETECTOR 11: HIGH RISK CONCENTRATION
// ============================================================================

function detectHighRiskConcentration(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const types = intel.scope.types;
  if (types.length < 2) return patterns;
  const highRisk = types.filter(t => t.riskScore > 0.6);
  const ratio = highRisk.length / types.length;
  if (highRisk.length >= 2 && ratio > 0.5) {
    patterns.push({
      patternId: 'high_risk_concentration__global',
      name: 'high_risk_concentration',
      title: `${highRisk.length} of ${types.length} types need attention`,
      description: `${pct(ratio)} of types have risk > 60%. Systemic issue.`,
      severity: 'critical', confidence: 0.9, impact: 0.8, urgency: 0.7,
      affectedEntities: highRisk.map(t => ({ type: 'ObjectType' as const, name: t.name, id: t.id })),
      evidence: highRisk.map(t => `${t.name}: risk ${pct(t.riskScore)}, health ${pct(t.healthScore)}`),
      suggestedDomains: ['InSuite', 'DataStore', 'Orchestration'],
      metadata: { highRiskCount: highRisk.length, totalTypes: types.length },
    });
  }
  return patterns;
}

// ============================================================================
// DETECTOR 12: CASCADE RISK
// ============================================================================

function detectCascadeRisk(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  for (const t of intel.scope.types) {
    if (t.contagionRisk > 0.5 && t.healthScore < 0.6) {
      patterns.push({
        patternId: `cascade__${t.name}`,
        name: 'cascade_risk',
        title: `Issues in ${t.name} may affect connected data`,
        description: `Health ${pct(t.healthScore)} with ${pct(t.contagionRisk)} contagion risk.`,
        severity: 'critical', confidence: 0.85,
        impact: t.contagionRisk, urgency: 0.85,
        affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
        evidence: [`Health: ${pct(t.healthScore)}`, `Contagion: ${pct(t.contagionRisk)}`, `Hub: ${t.hubScore.toFixed(2)}`],
        suggestedDomains: ['InSuite', 'DataStore', 'Orchestration'],
        metadata: { contagionRisk: t.contagionRisk, healthScore: t.healthScore },
      });
    }
  }
  return patterns;
}

// ============================================================================
// DETECTOR 13: SCHEMA FRAGILITY
// ============================================================================

function detectSchemaFragility(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  for (const t of intel.scope.types) {
    if (!t.schemaDigest) continue;
    const { columnCount, primaryKey, foreignKeys, keyColumns } = t.schemaDigest;
    const issues: string[] = [];

    if (!primaryKey) issues.push('No primary key identified');
    if (columnCount < 3 && t.totalObjects > 10) issues.push(`Only ${columnCount} columns for ${t.totalObjects} objects`);

    const weakKeys = (keyColumns || []).filter(c =>
      (c.role === 'identifier' || c.role === 'primary' || c.role === 'foreign_key') && c.completeness < 0.8
    );
    if (weakKeys.length > 0) {
      issues.push(`${weakKeys.length} key column(s) under 80% complete`);
    }

    if (issues.length > 0) {
      patterns.push({
        patternId: `schema_fragility__${t.name}`,
        name: 'schema_fragility',
        title: `${t.name} has structural data issues`,
        description: `${issues.length} schema issue(s): ${issues[0]}.`,
        severity: issues.length >= 3 ? 'warning' : 'info',
        confidence: 0.75, impact: 0.4, urgency: 0.2,
        affectedEntities: [{ type: 'ObjectType', name: t.name, id: t.id }],
        evidence: issues,
        suggestedDomains: ['Transform', 'InSuite', 'DataStore'],
        metadata: { issues, columnCount, hasPK: !!primaryKey },
      });
    }
  }
  return patterns;
}

// ============================================================================
// DETECTOR 14 (NEW): CROSS-COMMUNITY RISK
// ============================================================================
// Bridge nodes connecting communities that are unhealthy create systemic risk.
// If a bridge node is degraded, it can contaminate multiple communities.

function detectCrossCommunityRisk(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  if (intel.communities.length < 2) return patterns;

  const bridges = intel.scope.types.filter(t => t.bridgeScore > 0.3);
  for (const b of bridges) {
    if (b.healthScore < 0.5) {
      // Find which communities this bridge connects
      const myCommunity = intel.communities.find(c => c.memberNames.includes(b.name));
      const connectedNames = new Set<string>();
      for (const r of intel.scope.relationships) {
        if (r.sourceName === b.name) connectedNames.add(r.targetName);
        if (r.targetName === b.name) connectedNames.add(r.sourceName);
      }
      const crossComm = intel.communities.filter(c =>
        c !== myCommunity && c.memberNames.some(n => connectedNames.has(n))
      );

      if (crossComm.length > 0) {
        patterns.push({
          patternId: `cross_community_risk__${b.name}`,
          name: 'cross_community_risk',
          title: `${b.name} bridges ${crossComm.length + 1} communities with degraded health`,
          description: `Bridge node ${b.name} (health ${pct(b.healthScore)}) connects communities. Degradation here affects multiple clusters.`,
          severity: 'critical',
          confidence: 0.85,
          impact: Math.min(1, b.bridgeScore + 0.3),
          urgency: 0.8,
          affectedEntities: [
            { type: 'ObjectType', name: b.name, id: b.id },
            ...crossComm.map(c => ({ type: 'Community' as const, name: `Community ${c.label}` })),
          ],
          evidence: [
            `Bridge score: ${b.bridgeScore.toFixed(2)}`,
            `Health: ${pct(b.healthScore)}`,
            `Connects communities: ${[myCommunity?.label, ...crossComm.map(c => c.label)].filter(l => l != null).join(', ')}`,
          ],
          suggestedDomains: ['InSuite', 'DataStore', 'Orchestration'],
          metadata: { bridgeScore: b.bridgeScore, healthScore: b.healthScore, communitiesAffected: crossComm.length + 1 },
        });
      }
    }
  }
  return patterns;
}

// ============================================================================
// DETECTOR 15 (NEW): ECOSYSTEM FRAGMENTATION
// ============================================================================
// If graph density is very low and many types are isolated, the ecosystem
// is fragmented — types aren't connected and the twin is sparse.

function detectEcosystemFragmentation(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const types = intel.scope.types;
  if (types.length < 3) return patterns;

  const isolated = types.filter(t => t.flowRole === 'isolated' && t.degree < 2);
  const isolatedRatio = isolated.length / types.length;

  if (isolatedRatio > 0.4 && intel.vitals.graphDensity < 0.2) {
    patterns.push({
      patternId: 'ecosystem_fragmentation__global',
      name: 'ecosystem_fragmentation',
      title: `${isolated.length} of ${types.length} types are disconnected`,
      description: `Graph density is ${intel.vitals.graphDensity.toFixed(2)} with ${pct(isolatedRatio)} isolated types. The data ecosystem is fragmented.`,
      severity: 'warning',
      confidence: 0.85,
      impact: 0.6,
      urgency: 0.3,
      affectedEntities: isolated.map(t => ({ type: 'ObjectType' as const, name: t.name, id: t.id })),
      evidence: [
        `Graph density: ${intel.vitals.graphDensity.toFixed(3)}`,
        `Isolated types: ${isolated.map(t => t.name).join(', ')}`,
        `Total relationships: ${intel.scope.totals.connections}`,
      ],
      suggestedDomains: ['InSuite', 'Transform'],
      metadata: { graphDensity: intel.vitals.graphDensity, isolatedCount: isolated.length },
    });
  }
  return patterns;
}

// ============================================================================
// DETECTOR 16 (NEW): GLOBAL HEALTH GRADIENT
// ============================================================================
// Detects when health varies drastically across communities — some clusters
// are healthy while others are degraded. Indicates uneven data management.

function detectGlobalHealthGradient(intel: TwinIntelligence): DetectedPattern[] {
  const patterns: DetectedPattern[] = [];
  const comms = intel.communities.filter(c => c.memberCount > 1);
  if (comms.length < 2) return patterns;

  const healths = comms.map(c => c.avgHealth);
  const maxH = Math.max(...healths);
  const minH = Math.min(...healths);
  const gradient = maxH - minH;

  if (gradient > 0.3) {
    const best = comms.find(c => c.avgHealth === maxH)!;
    const worst = comms.find(c => c.avgHealth === minH)!;

    patterns.push({
      patternId: 'health_gradient__global',
      name: 'global_health_gradient',
      title: `Health gap: ${pct(maxH)} vs ${pct(minH)} across communities`,
      description: `Community [${best.memberNames.join(', ')}] at ${pct(maxH)} while [${worst.memberNames.join(', ')}] at ${pct(minH)}. Uneven data management.`,
      severity: gradient > 0.5 ? 'warning' : 'info',
      confidence: 0.9,
      impact: 0.5,
      urgency: 0.3,
      affectedEntities: [
        { type: 'Community', name: `Community ${worst.label} (${pct(minH)})` },
        { type: 'Community', name: `Community ${best.label} (${pct(maxH)})` },
      ],
      evidence: comms.map(c => `Community ${c.label} [${c.memberNames.join(', ')}]: ${pct(c.avgHealth)}`),
      suggestedDomains: ['InSuite', 'DataStore'],
      metadata: { gradient, maxHealth: maxH, minHealth: minH },
    });
  }
  return patterns;
}

// ============================================================================
// HELPERS
// ============================================================================

function pct(score: number): string {
  return `${(score * 100).toFixed(0)}%`;
}
