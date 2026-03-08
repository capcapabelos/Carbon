// ═══════════════════════════════════════════════════════════════════
// lib/ai/twin-scaffolder.ts — Twin Knowledge Scaffold Engine v1.0
// ═══════════════════════════════════════════════════════════════════
//
// Translates the ENTIRE digital twin graph into a navigable
// folder/snippet knowledge structure. Zero LLM — pure deterministic
// engineering from computed graph metrics.
//
// KEY DIFFERENCES FROM ciro-scaffolder.ts:
//
//   1. SCOPE: Operates on the full user graph, not a canvas/lens scope
//   2. SOURCE: Reads from Neo4j directly (ObjectTypes, metrics, vitals)
//      plus the twin synthesis narrative — no CanvasScopeSnapshot
//   3. PERSISTENCE: Writes to `project_files` under the twin project,
//      with `graph_node_id` anchors for delta reconciliation
//   4. DELTA-AWARE: Compares plan vs existing items, never destroys
//      user-edited content (auto_managed flag)
//   5. RICHER: Generates Community folders, Data Flow, Schema snippets,
//      Population snippets — things the canvas scaffolder couldn't do
//      because it only saw the lens projection
//
// TRIGGERED BY: digital-twin.ts after Step 5 (synthesis)
//
// COST: Zero tokens. Zero AI calls. Pure Cypher reads + Supabase writes.
//
// ═══════════════════════════════════════════════════════════════════

import { logger } from '@/lib/logger';
import { neo4jQuery } from '@/lib/db/neo4j';

// ════════════════════════════════════════════════════════════════
// TYPES
// ════════════════════════════════════════════════════════════════

interface PlannedFolder {
  name: string;
  icon: string | null;
  color: string | null;
  purpose: string;
  /** Anchor to a Neo4j node — used for delta reconciliation */
  graphNodeId: string | null;
  graphLabel: string | null;
  children: PlannedSnippet[];
}

interface PlannedSnippet {
  name: string;
  icon: string | null;
  color: string | null;
  metadata: TwinSnippetMeta;
  graphNodeId: string | null;
  graphLabel: string | null;
}

export interface TwinSnippetMeta {
  description: string;
  category: 'overview' | 'entity_profile' | 'schema' | 'population' | 'relationship' | 'community' | 'flow' | 'investigation' | 'monitoring' | 'action';
  focusEntities: string[];
  relatedEntities: string[];
  reason: string;
  suggestedPrompt: string;
  sourcePatterns: string[];
  autoPopulate: boolean;
  tags: string[];
  origin: 'twin_scaffold';
  siblings?: string[];
  /** Pre-built content sections — the REAL content of this snippet.
   *  Each section is rendered as prose, tables, or lists in the frontend.
   *  This is what makes it DeepWiki-like: raw graph data → structured text. */
  content?: ContentSection[];
  // Graph metrics (kept for TOC sidebar, not for main display)
  healthScore?: number;
  hubScore?: number;
  riskCategory?: string;
  [key: string]: any;
}

/** A renderable content section within a snippet */
export interface ContentSection {
  id: string;
  title: string;
  type: 'prose' | 'keyvalue' | 'list' | 'table' | 'diagram';
  body: string;           // For prose: the text paragraph(s). For diagram: Mermaid syntax
  items?: string[];       // For list: bullet items
  rows?: Array<{ key: string; value: string }>; // For keyvalue
  headers?: string[];             // For table: column headers
  tableRows?: string[][];         // For table: row data (each row = array of cell strings)
  diagramType?: 'graph' | 'flowchart' | 'mindmap' | 'pie'; // For diagram
}

interface SchemaDigest {
  columnCount: number;
  primaryKey: string | null;
  foreignKeys: string[];
  identifiers: string[];
  completeness: number;
}

interface PopulationDigest {
  totalActive: number;
  totalInactive: number;
  growthRate: number;
  topSegments: Array<{ name: string; count: number; percentage: number }>;
}

export interface TwinScaffoldResult {
  foldersCreated: number;
  foldersUpdated: number;
  snippetsCreated: number;
  snippetsUpdated: number;
  itemsMarkedStale: number;
  totalItems: number;
  structure: Array<{ folder: string; snippets: string[] }>;
  durationMs: number;
}

// ════════════════════════════════════════════════════════════════
// TWIN INTELLIGENCE — Full graph snapshot for scaffolding
// ════════════════════════════════════════════════════════════════

interface TwinType {
  id: string;
  name: string;
  description: string;
  pluralName: string;
  synthesis: string;
  sourceService: string;
  totalObjects: number;
  healthScore: number;
  riskScore: number;
  riskCategory: string;
  hubScore: number;
  pageRank: number;
  bridgeScore: number;
  influenceScore: number;
  flowRole: string;
  flowDepth: number;
  communityId: number;
  communityLabel: number;
  cascadeImpact: number;
  contagionRisk: number;
  degree: number;
  // Raw facets for digest
  schemaAnalysis: string | null;
  populationAnalysis: string | null;
  crossTypeContext: string | null;
  dataLineage: string | null;
  relationshipTopology: string | null;
}

interface TwinSegment {
  id: string;
  name: string;
  parentTypeId: string;
  parentTypeName: string;
  estimatedCount: number;
  percentage: number;
  description: string;
}

interface TwinAnomaly {
  id: string;
  anomalyType: string;
  severity: string;
  description: string;
  parentTypeId: string;
  parentTypeName: string;
  weight: number;
}

interface TwinConnection {
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  relType: string;
  weight: number;
  confidence: number;
  meaning: string;
  fkProperty: string;
}

interface TwinCommunity {
  label: number;
  memberCount: number;
  memberNames: string[];
  memberIds: string[];
  avgHealth: number;
  totalObjects: number;
}

interface TwinVitals {
  typeCount: number;
  totalObjects: number;
  totalLinks: number;
  segmentCount: number;
  anomalyCount: number;
  communityCount: number;
  avgHealth: number;
  avgRisk: number;
  graphDensity: number;
  criticalTypes: number;
  warningTypes: number;
  synthesis: string | null;
}

interface TwinIntelligence {
  vitals: TwinVitals;
  types: TwinType[];
  segments: TwinSegment[];
  anomalies: TwinAnomaly[];
  connections: TwinConnection[];
  communities: TwinCommunity[];
  criticalPath: Array<{ from: string; to: string }>;
}

// ════════════════════════════════════════════════════════════════
// ICON + COLOR CONSTANTS
// ════════════════════════════════════════════════════════════════

const ICON = {
  overview: 'radar',
  entity: 'cube',
  schema: 'settings',
  population: 'chart',
  relationship: 'link',
  community: 'globe',
  flow: 'workflow',
  investigation: 'flask',
  monitoring: 'pulse',
  action: 'bolt',
  health: 'shield',
  report: 'report',
  alert: 'alert',
  grid: 'grid',
} as const;

/** Folders always use workspace accent — no semantic color */
const FOLDER_COLOR = null; // inherits from --ws-text via CSS

/** Snippet icon colors — semantic, varies by health/severity */
const SC = {
  focus: '#3b82f6',
  context: '#8b5cf6',
  health: '#22c55e',
  risk: '#ef4444',
  warning: '#f97316',
  neutral: '#94a3b8',
  relationship: '#14b8a6',
  community: '#8b5cf6',
  flow: '#06b6d4',
  action: '#eab308',
} as const;

function healthColor(score: number): string {
  if (score < 0.4) return SC.risk;
  if (score < 0.7) return SC.warning;
  return SC.health;
}

// ════════════════════════════════════════════════════════════════
// MAIN ENTRY
// ════════════════════════════════════════════════════════════════

/**
 * Scaffold the entire twin knowledge structure.
 * Called by digital-twin.ts after the 5-step pipeline completes.
 *
 * @param userId          - The tenant
 * @param extractionChanged - Whether extraction processed new types (affects delta strategy)
 */
export async function scaffoldTwinKnowledge(
  userId: string,
  projectId: string,
  extractionChanged: boolean = true,
): Promise<TwinScaffoldResult> {
  const t0 = Date.now();

  // ── Step 1: Build full twin intelligence from Neo4j ──
  const intel = await buildTwinIntelligence(userId);

  if (intel.types.length === 0) {
    logger.info({ userId }, '📁 [TwinScaffold] No types in graph — skipping');
    return emptyResult(t0);
  }

  // ── Step 2: Detect patterns (optional, non-blocking) ──
  let patterns: any[] = [];
  try {
    const { detectGlobalPatterns } = await import('@/lib/neo4j/twin-pattern-detector');
    // The pattern detector expects TwinIntelligence from twin-intelligence.ts
    // which has scope.types, scope.anomalies, etc. We bridge the shapes here.
    const detectorInput = {
      computedAt: new Date().toISOString(),
      computeMs: 0,
      twin: { status: 'alive', lastTwinAt: null, synthesis: intel.vitals.synthesis, synthesisAt: null },
      scope: {
        types: intel.types.map(t => ({
          ...t,
          role: 'focus' as const,
          synthesis: '',
          schemaDigest: digestSchema(t.schemaAnalysis),
          populationDigest: digestPopulation(t.populationAnalysis),
          relationshipDigest: null,
        })),
        relationships: intel.connections.map(c => ({
          sourceId: c.fromId, sourceName: c.fromName,
          targetId: c.toId, targetName: c.toName,
          type: c.relType, weight: c.weight, properties: {},
        })),
        properties: [], // Not needed for pattern detection
        segments: intel.segments.map(seg => ({
          name: seg.name, parentTypeName: seg.parentTypeName,
          memberCount: seg.estimatedCount, percentage: seg.percentage, criteria: '',
        })),
        anomalies: intel.anomalies.map(a => ({
          parentTypeName: a.parentTypeName, anomalyType: a.anomalyType,
          severity: a.severity, description: a.description,
          metric: '', expected: '', actual: '',
        })),
        linkPatterns: [],
        totals: {
          types: intel.types.length,
          objects: intel.types.reduce((s, t) => s + t.totalObjects, 0),
          connections: intel.connections.length,
          properties: 0,
          segments: intel.segments.length,
          anomalies: intel.anomalies.length,
        },
      },
      vitals: {
        health: intel.vitals.avgHealth,
        risk: intel.vitals.avgRisk,
        typeCount: intel.vitals.typeCount,
        totalObjects: intel.vitals.totalObjects,
        totalLinks: intel.vitals.totalLinks,
        segmentCount: intel.vitals.segmentCount,
        anomalyCount: intel.vitals.anomalyCount,
        communityCount: intel.vitals.communityCount,
        graphDensity: intel.vitals.graphDensity,
        criticalTypes: intel.vitals.criticalTypes,
        warningTypes: intel.vitals.warningTypes,
      },
      communities: intel.communities.map(c => ({
        label: c.label, memberCount: c.memberCount,
        memberNames: c.memberNames, avgHealth: c.avgHealth,
        totalObjects: c.totalObjects,
      })),
      criticalPath: intel.criticalPath,
      narrative: { identity: '', state: '', topology: '', intelligence: '', risks: '' },
    };
    patterns = detectGlobalPatterns(detectorInput as any).patterns;
  } catch (err) {
    logger.warn({ userId, err }, '📁 [TwinScaffold] Pattern detection failed — continuing without');
  }

  // ── Step 3: Plan the ideal structure ──
  const plan = planGlobalStructure(intel, patterns);

  // ── Step 3b: Enrich with prose content ──
  // This is the DeepWiki step: transform raw graph data into
  // structured text sections that a human can read and understand.
  enrichWithContent(plan, intel);

  // Inject sibling names into metadata
  for (const folder of plan) {
    const siblingNames = folder.children.map(c => c.name);
    for (const child of folder.children) {
      child.metadata.siblings = siblingNames.filter(n => n !== child.name);
    }
  }

  // ── Step 4: Reconcile with existing items + persist ──
  const result = await reconcileAndPersist(userId, projectId, plan, intel.vitals);

  logger.info({
    userId,
    folders: result.foldersCreated + result.foldersUpdated,
    snippets: result.snippetsCreated + result.snippetsUpdated,
    stale: result.itemsMarkedStale,
    durationMs: Date.now() - t0,
  }, '📁 [TwinScaffold] Knowledge structure synced');

  return { ...result, durationMs: Date.now() - t0 };
}

// ════════════════════════════════════════════════════════════════
// STEP 1: BUILD TWIN INTELLIGENCE
// ════════════════════════════════════════════════════════════════

async function buildTwinIntelligence(userId: string): Promise<TwinIntelligence> {
  // ── Vitals from User node ──
  const vitalsRaw = await neo4jQuery<any>(
    `MATCH (u:User {id: $userId})
     RETURN u.vitalTypeCount AS typeCount,
            u.vitalTotalObjects AS totalObjects,
            u.vitalTotalLinks AS totalLinks,
            u.vitalSegmentCount AS segmentCount,
            u.vitalAnomalyCount AS anomalyCount,
            u.vitalCommunityCount AS communityCount,
            u.vitalAvgHealth AS avgHealth,
            u.vitalAvgRisk AS avgRisk,
            u.vitalGraphDensity AS graphDensity,
            u.vitalCriticalTypes AS criticalTypes,
            u.vitalWarningTypes AS warningTypes,
            u.twinSynthesis AS synthesis`,
    { userId }, 'READ',
  );
  const v = vitalsRaw[0] || {};

  // ── All ObjectTypes with full metrics + prose ──
  const typesRaw = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     RETURN ot.id AS id, ot.name AS name,
            ot.description AS description,
            ot.pluralName AS pluralName,
            ot.synthesis AS synthesis,
            ot.sourceService AS sourceService,
            COALESCE(ot.totalObjects, 0) AS totalObjects,
            COALESCE(ot.healthScore, 0) AS healthScore,
            COALESCE(ot.riskScore, 0) AS riskScore,
            COALESCE(ot.riskCategory, 'healthy') AS riskCategory,
            COALESCE(ot.hubScore, 0) AS hubScore,
            COALESCE(ot.pageRank, 0) AS pageRank,
            COALESCE(ot.bridgeScore, 0) AS bridgeScore,
            COALESCE(ot.influenceScore, 0) AS influenceScore,
            COALESCE(ot.flowRole, 'isolated') AS flowRole,
            COALESCE(ot.flowDepth, 0) AS flowDepth,
            COALESCE(ot.communityId, '') AS communityId,
            COALESCE(ot.communityLabel, 0) AS communityLabel,
            COALESCE(ot.cascadeImpact, 0) AS cascadeImpact,
            COALESCE(ot.contagionRisk, 0) AS contagionRisk,
            COALESCE(ot.degree, 0) AS degree,
            ot.schemaAnalysis AS schemaAnalysis,
            ot.populationAnalysis AS populationAnalysis,
            ot.crossTypeContext AS crossTypeContext,
            ot.dataLineage AS dataLineage,
            ot.relationshipTopology AS relationshipTopology
     ORDER BY ot.influenceScore DESC`,
    { userId }, 'READ',
  );

  // ── Segments ──
  const segmentsRaw = await neo4jQuery<any>(
    `MATCH (seg:Segment {userId: $userId})
     MATCH (ot:ObjectType {id: seg.parentTypeId, userId: $userId})
     RETURN seg.id AS id, seg.name AS name,
            seg.parentTypeId AS parentTypeId, ot.name AS parentTypeName,
            COALESCE(seg.estimatedCount, 0) AS estimatedCount,
            COALESCE(seg.percentage, 0) AS percentage,
            seg.description AS segDescription
     ORDER BY seg.estimatedCount DESC`,
    { userId }, 'READ',
  );

  // ── Anomalies ──
  const anomaliesRaw = await neo4jQuery<any>(
    `MATCH (a:Anomaly {userId: $userId})
     MATCH (ot:ObjectType {id: a.parentTypeId, userId: $userId})
     RETURN a.id AS id, a.anomalyType AS anomalyType,
            a.severity AS severity, a.description AS description,
            a.parentTypeId AS parentTypeId, ot.name AS parentTypeName,
            COALESCE(a.weight, 0) AS weight
     ORDER BY a.weight DESC`,
    { userId }, 'READ',
  );

  // ── Cross-type connections ──
  const connectionsRaw = await neo4jQuery<any>(
    `MATCH (a:ObjectType {userId: $userId})-[r]->(b:ObjectType {userId: $userId})
     WHERE type(r) IN ['INFERRED_FK', 'DEPENDS_ON', 'GRAVITATIONAL_PULL',
                        'TEMPORAL_COHORT', 'SHARED_KEY', 'STRUCTURALLY_SIMILAR']
     RETURN a.id AS fromId, a.name AS fromName,
            b.id AS toId, b.name AS toName,
            type(r) AS relType,
            COALESCE(r.weight, 0.5) AS weight,
            COALESCE(r.confidence, 0.5) AS confidence,
            COALESCE(r.meaning, '') AS meaning,
            COALESCE(r.fkProperty, '') AS fkProperty
     ORDER BY r.weight DESC`,
    { userId }, 'READ',
  );

  // ── Communities ──
  const communitiesRaw = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WITH ot.communityLabel AS label,
          collect(ot.name) AS names,
          collect(ot.id) AS ids,
          count(ot) AS cnt,
          avg(ot.healthScore) AS avgHealth,
          sum(COALESCE(ot.totalObjects, 0)) AS totalObjects
     WHERE label IS NOT NULL
     RETURN label, cnt AS memberCount, names AS memberNames,
            ids AS memberIds, avgHealth, totalObjects
     ORDER BY cnt DESC`,
    { userId }, 'READ',
  );

  // ── Critical path ──
  const critPathRaw = await neo4jQuery<any>(
    `MATCH (a:ObjectType {userId: $userId})-[:CRITICAL_PATH]->(b:ObjectType {userId: $userId})
     RETURN a.name AS from, b.name AS to
     ORDER BY a.flowDepth ASC`,
    { userId }, 'READ',
  );

  return {
    vitals: {
      typeCount: num(v.typeCount),
      totalObjects: num(v.totalObjects),
      totalLinks: num(v.totalLinks),
      segmentCount: num(v.segmentCount),
      anomalyCount: num(v.anomalyCount),
      communityCount: num(v.communityCount),
      avgHealth: num(v.avgHealth),
      avgRisk: num(v.avgRisk),
      graphDensity: num(v.graphDensity),
      criticalTypes: num(v.criticalTypes),
      warningTypes: num(v.warningTypes),
      synthesis: v.synthesis || null,
    },
    types: typesRaw.map((t: any) => ({
      id: t.id, name: t.name,
      description: t.description || '',
      pluralName: t.pluralName || '',
      synthesis: t.synthesis || '',
      sourceService: t.sourceService || '',
      totalObjects: num(t.totalObjects), healthScore: num(t.healthScore),
      riskScore: num(t.riskScore), riskCategory: t.riskCategory || 'healthy',
      hubScore: num(t.hubScore), pageRank: num(t.pageRank),
      bridgeScore: num(t.bridgeScore), influenceScore: num(t.influenceScore),
      flowRole: t.flowRole || 'isolated', flowDepth: num(t.flowDepth),
      communityId: t.communityId, communityLabel: num(t.communityLabel),
      cascadeImpact: num(t.cascadeImpact), contagionRisk: num(t.contagionRisk),
      degree: num(t.degree),
      schemaAnalysis: t.schemaAnalysis || null,
      populationAnalysis: t.populationAnalysis || null,
      crossTypeContext: t.crossTypeContext || null,
      dataLineage: t.dataLineage || null,
      relationshipTopology: t.relationshipTopology || null,
    })),
    segments: segmentsRaw.map((s: any) => ({
      id: s.id, name: s.name,
      parentTypeId: s.parentTypeId, parentTypeName: s.parentTypeName,
      estimatedCount: num(s.estimatedCount), percentage: num(s.percentage),
      description: s.segDescription || '',
    })),
    anomalies: anomaliesRaw.map((a: any) => ({
      id: a.id, anomalyType: a.anomalyType || 'unknown',
      severity: a.severity || 'low', description: a.description || '',
      parentTypeId: a.parentTypeId, parentTypeName: a.parentTypeName,
      weight: num(a.weight),
    })),
    connections: connectionsRaw.map((c: any) => ({
      fromId: c.fromId, fromName: c.fromName,
      toId: c.toId, toName: c.toName,
      relType: c.relType, weight: num(c.weight),
      confidence: num(c.confidence), meaning: c.meaning || '',
      fkProperty: c.fkProperty || '',
    })),
    communities: communitiesRaw.map((c: any) => ({
      label: num(c.label), memberCount: num(c.memberCount),
      memberNames: c.memberNames || [], memberIds: c.memberIds || [],
      avgHealth: num(c.avgHealth), totalObjects: num(c.totalObjects),
    })),
    criticalPath: critPathRaw.map((p: any) => ({ from: p.from, to: p.to })),
  };
}

// ════════════════════════════════════════════════════════════════
// STEP 3: PLAN GLOBAL STRUCTURE — deterministic, zero LLM
// ════════════════════════════════════════════════════════════════

function planGlobalStructure(
  intel: TwinIntelligence,
  patterns: any[],
): PlannedFolder[] {
  const folders: PlannedFolder[] = [];
  const { vitals, types, segments, anomalies, connections, communities, criticalPath } = intel;
  const allNames = types.map(t => t.name);

  // ════════════════════════════════════════════
  // 1. OVERVIEW — Always created
  // ════════════════════════════════════════════

  const overviewSnippets: PlannedSnippet[] = [];

  overviewSnippets.push({
    name: 'Twin Overview',
    icon: ICON.overview, color: SC.focus,
    graphNodeId: null, graphLabel: null,
    metadata: {
      description: `${vitals.typeCount} entity types with ${vitals.totalObjects.toLocaleString()} total objects across ${vitals.communityCount} communities`,
      category: 'overview',
      focusEntities: allNames,
      relatedEntities: [],
      reason: 'Root-level awareness of the entire digital twin',
      suggestedPrompt: 'Give me a complete overview of my data ecosystem. What are the key entities, how healthy are they, and what should I focus on first?',
      sourcePatterns: [],
      autoPopulate: true,
      tags: ['overview', 'twin', 'health', 'scope'],
      origin: 'twin_scaffold',
      objectCount: vitals.totalObjects,
      healthScore: vitals.avgHealth,
      riskScore: vitals.avgRisk,
    },
  });

  if (vitals.synthesis) {
    overviewSnippets.push({
      name: 'AI Narrative',
      icon: ICON.report, color: SC.neutral,
      graphNodeId: null, graphLabel: null,
      metadata: {
        description: 'AI-synthesized briefing on current data state',
        category: 'overview',
        focusEntities: allNames,
        relatedEntities: [],
        reason: 'Twin narrative available from synthesis engine',
        suggestedPrompt: 'What are the most important things I should know about my data ecosystem right now?',
        sourcePatterns: [],
        autoPopulate: false,
        tags: ['narrative', 'briefing', 'synthesis'],
        origin: 'twin_scaffold',
      },
    });
  }

  // Health Map — always if there are types
  overviewSnippets.push({
    name: 'Health Map',
    icon: ICON.health, color: healthColor(vitals.avgHealth),
    graphNodeId: null, graphLabel: null,
    metadata: {
      description: `${vitals.typeCount} types assessed, avg ${pct(vitals.avgHealth)} health`,
      category: 'monitoring',
      focusEntities: allNames,
      relatedEntities: [],
      reason: `Average health ${pct(vitals.avgHealth)}`,
      suggestedPrompt: 'Show me the health of every entity type. Which ones need attention?',
      sourcePatterns: [],
      autoPopulate: true,
      tags: ['health', 'map', 'all-types'],
      origin: 'twin_scaffold',
      healthScore: vitals.avgHealth,
    },
  });

  // Risk Assessment — if any critical/warning types
  if (vitals.criticalTypes > 0 || vitals.warningTypes > 0) {
    overviewSnippets.push({
      name: 'Risk Assessment',
      icon: ICON.alert, color: vitals.criticalTypes > 0 ? SC.risk : SC.warning,
      graphNodeId: null, graphLabel: null,
      metadata: {
        description: `${vitals.criticalTypes} critical, ${vitals.warningTypes} warning types`,
        category: 'investigation',
        focusEntities: types.filter(t => t.riskCategory !== 'healthy').map(t => t.name),
        relatedEntities: allNames,
        reason: `${vitals.criticalTypes + vitals.warningTypes} types at risk`,
        suggestedPrompt: 'Which entity types are at risk? What are the root causes and how do they cascade?',
        sourcePatterns: [],
        autoPopulate: false,
        tags: ['risk', 'critical', 'assessment'],
        origin: 'twin_scaffold',
        riskScore: vitals.avgRisk,
      },
    });
  }

  folders.push({
    name: 'Overview',
    icon: null, color: FOLDER_COLOR,
    purpose: 'Global awareness and strategic view of the digital twin',
    graphNodeId: null, graphLabel: null,
    children: overviewSnippets,
  });

  // ════════════════════════════════════════════
  // 2. ENTITY PROFILES — One folder per ObjectType
  // ════════════════════════════════════════════

  for (const t of types) {
    const typeAnomalies = anomalies.filter(a => a.parentTypeName === t.name);
    const typeSegments = segments.filter(seg => seg.parentTypeName === t.name);
    const typeConnections = connections.filter(c => c.fromName === t.name || c.toName === t.name);
    const relatedNames = new Set<string>();
    for (const c of typeConnections) {
      if (c.fromName !== t.name) relatedNames.add(c.fromName);
      if (c.toName !== t.name) relatedNames.add(c.toName);
    }

    const children: PlannedSnippet[] = [];

    // Profile — always
    children.push({
      name: `${t.name} Profile`,
      icon: ICON.entity, color: healthColor(t.healthScore),
      graphNodeId: t.id, graphLabel: 'ObjectType',
      metadata: {
        description: `${t.totalObjects.toLocaleString()} records, ${pct(t.healthScore)} health, hub=${t.hubScore.toFixed(2)}`,
        category: 'entity_profile',
        focusEntities: [t.name],
        relatedEntities: [...relatedNames],
        reason: `Entity with ${t.totalObjects.toLocaleString()} objects and influence score ${t.influenceScore.toFixed(0)}`,
        suggestedPrompt: `Tell me everything about ${t.name}. Health, anomalies, relationships, role in the ecosystem?`,
        sourcePatterns: [],
        autoPopulate: true,
        tags: ['entity', 'profile', t.name.toLowerCase()],
        origin: 'twin_scaffold',
        hubScore: t.hubScore,
        pageRank: t.pageRank,
        healthScore: t.healthScore,
        riskScore: t.riskScore,
        riskCategory: t.riskCategory,
        flowRole: t.flowRole,
        flowDepth: t.flowDepth,
        cascadeImpact: t.cascadeImpact,
        contagionRisk: t.contagionRisk,
        bridgeScore: t.bridgeScore,
        objectCount: t.totalObjects,
        anomalyCount: typeAnomalies.length,
        segmentCount: typeSegments.length,
      },
    });

    // Schema — if schemaAnalysis exists
    const schemaDig = digestSchema(t.schemaAnalysis);
    if (schemaDig && schemaDig.columnCount > 0) {
      children.push({
        name: `${t.name} Schema`,
        icon: ICON.schema, color: SC.focus,
        graphNodeId: t.id, graphLabel: 'ObjectType',
        metadata: {
          description: `${schemaDig.columnCount} columns${schemaDig.primaryKey ? `, PK: ${schemaDig.primaryKey}` : ''}, ${pct(schemaDig.completeness)} complete`,
          category: 'schema',
          focusEntities: [t.name],
          relatedEntities: [...relatedNames],
          reason: `Schema with ${schemaDig.columnCount} columns`,
          suggestedPrompt: `Analyze the schema of ${t.name}. Key columns, data types, completeness, foreign keys?`,
          sourcePatterns: [],
          autoPopulate: false,
          tags: ['schema', 'columns', t.name.toLowerCase()],
          origin: 'twin_scaffold',
          schemaDigest: schemaDig,
        },
      });
    }

    // Population — if segments exist (≥2)
    const popDig = digestPopulation(t.populationAnalysis);
    if (typeSegments.length >= 2) {
      const segNames = typeSegments.slice(0, 4).map(seg => seg.name).join(', ');
      children.push({
        name: `${t.name} Population`,
        icon: ICON.population, color: SC.community,
        graphNodeId: t.id, graphLabel: 'ObjectType',
        metadata: {
          description: `${typeSegments.length} segments: ${segNames}`,
          category: 'population',
          focusEntities: [t.name],
          relatedEntities: [...relatedNames],
          reason: `${typeSegments.length} population segments`,
          suggestedPrompt: `Break down ${t.name} by segments. Distribution, growth, imbalances?`,
          sourcePatterns: [],
          autoPopulate: false,
          tags: ['population', 'segments', t.name.toLowerCase()],
          origin: 'twin_scaffold',
          segmentCount: typeSegments.length,
          populationDigest: popDig,
        },
      });
    }

    // Quality Issues — if critical/high anomalies
    const critAnomalies = typeAnomalies.filter(a => a.severity === 'critical' || a.severity === 'high');
    if (critAnomalies.length > 0) {
      children.push({
        name: `${t.name} Quality Issues`,
        icon: ICON.alert, color: SC.risk,
        graphNodeId: t.id, graphLabel: 'ObjectType',
        metadata: {
          description: `${critAnomalies.length} critical/high anomalies`,
          category: 'investigation',
          focusEntities: [t.name],
          relatedEntities: [...relatedNames],
          reason: `${critAnomalies.length} high-severity anomalies need attention`,
          suggestedPrompt: `Diagnose the critical issues in ${t.name}. Root causes, impact, and recommended fixes?`,
          sourcePatterns: [],
          autoPopulate: false,
          tags: ['quality', 'anomalies', 'urgent', t.name.toLowerCase()],
          origin: 'twin_scaffold',
          anomalyCount: critAnomalies.length,
        },
      });
    }

    // Relationships — if connected to other types
    if (typeConnections.length > 0) {
      children.push({
        name: `${t.name} Relationships`,
        icon: ICON.relationship, color: SC.relationship,
        graphNodeId: t.id, graphLabel: 'ObjectType',
        metadata: {
          description: `${typeConnections.length} connections to ${relatedNames.size} types`,
          category: 'relationship',
          focusEntities: [t.name],
          relatedEntities: [...relatedNames],
          reason: `${typeConnections.length} inferred relationships`,
          suggestedPrompt: `Analyze all relationships of ${t.name}. Data flow, integrity, dependencies?`,
          sourcePatterns: [],
          autoPopulate: false,
          tags: ['relationships', 'connections', t.name.toLowerCase()],
          origin: 'twin_scaffold',
        },
      });
    }

    folders.push({
      name: t.name,
      icon: null, color: FOLDER_COLOR,
      purpose: `Deep analysis of ${t.name} (${t.totalObjects.toLocaleString()} records)`,
      graphNodeId: t.id, graphLabel: 'ObjectType',
      children,
    });
  }

  // ════════════════════════════════════════════
  // 3. COMMUNITIES — One folder per community (if >1 member)
  // ════════════════════════════════════════════

  const multiMemberComms = communities.filter(c => c.memberCount > 1);
  for (const comm of multiMemberComms) {
    const commName = comm.memberNames.slice(0, 3).join(', ');
    const commChildren: PlannedSnippet[] = [];

    commChildren.push({
      name: 'Community Overview',
      icon: ICON.community, color: SC.community,
      graphNodeId: null, graphLabel: null,
      metadata: {
        description: `${comm.memberCount} types: ${comm.memberNames.join(', ')} — avg health ${pct(comm.avgHealth)}`,
        category: 'community',
        focusEntities: comm.memberNames,
        relatedEntities: allNames.filter(n => !comm.memberNames.includes(n)),
        reason: `Community with ${comm.memberCount} members and ${comm.totalObjects.toLocaleString()} total objects`,
        suggestedPrompt: `Analyze this community cluster. Why are these types grouped? Cohesion, inter-dependencies, shared health patterns?`,
        sourcePatterns: [],
        autoPopulate: false,
        tags: ['community', 'cluster'],
        origin: 'twin_scaffold',
        communityId: comm.label,
        communityMembers: comm.memberNames,
        healthScore: comm.avgHealth,
        objectCount: comm.totalObjects,
      },
    });

    // One snippet per member with their role
    for (const memberName of comm.memberNames) {
      const memberType = types.find(t => t.name === memberName);
      if (!memberType) continue;
      const role = memberType.hubScore > 0.7 ? 'Hub' : memberType.bridgeScore > 0.3 ? 'Bridge' : 'Member';
      commChildren.push({
        name: `${memberName} (${role})`,
        icon: role === 'Hub' ? 'bolt' : role === 'Bridge' ? ICON.relationship : ICON.entity,
        color: role === 'Hub' ? SC.action : role === 'Bridge' ? SC.relationship : SC.neutral,
        graphNodeId: memberType.id, graphLabel: 'ObjectType',
        metadata: {
          description: `${role} — ${memberType.totalObjects.toLocaleString()} records, ${pct(memberType.healthScore)} health`,
          category: 'community',
          focusEntities: [memberName],
          relatedEntities: comm.memberNames.filter(n => n !== memberName),
          reason: `${role} in community ${comm.label}`,
          suggestedPrompt: `What is ${memberName}'s role in this community? How does it connect to other members?`,
          sourcePatterns: [],
          autoPopulate: false,
          tags: ['community', role.toLowerCase(), memberName.toLowerCase()],
          origin: 'twin_scaffold',
          communityId: comm.label,
          hubScore: memberType.hubScore,
          bridgeScore: memberType.bridgeScore,
          healthScore: memberType.healthScore,
        },
      });
    }

    folders.push({
      name: `Community: ${commName}${comm.memberCount > 3 ? ` +${comm.memberCount - 3}` : ''}`,
      icon: null, color: FOLDER_COLOR,
      purpose: `Community cluster with ${comm.memberCount} types`,
      graphNodeId: null, graphLabel: null,
      children: commChildren,
    });
  }

  // ════════════════════════════════════════════
  // 4. DATA FLOW — If types have flow roles
  // ════════════════════════════════════════════

  const sources = types.filter(t => t.flowRole === 'source');
  const transforms = types.filter(t => t.flowRole === 'transform');
  const sinks = types.filter(t => t.flowRole === 'sink');
  const hasFlow = sources.length > 0 || sinks.length > 0;

  if (hasFlow) {
    const flowChildren: PlannedSnippet[] = [];

    flowChildren.push({
      name: 'Flow Overview',
      icon: ICON.flow, color: SC.flow,
      graphNodeId: null, graphLabel: null,
      metadata: {
        description: `${sources.length} source${sources.length !== 1 ? 's' : ''} → ${transforms.length} transform${transforms.length !== 1 ? 's' : ''} → ${sinks.length} sink${sinks.length !== 1 ? 's' : ''}`,
        category: 'flow',
        focusEntities: [...sources, ...transforms, ...sinks].map(t => t.name),
        relatedEntities: allNames,
        reason: 'Data flow topology detected',
        suggestedPrompt: 'Map the data flow. Where does data originate, how is it transformed, and where does it land?',
        sourcePatterns: [],
        autoPopulate: true,
        tags: ['flow', 'sources', 'sinks'],
        origin: 'twin_scaffold',
      },
    });

    if (criticalPath.length > 0) {
      const pathStr = criticalPath.map(p => p.from).concat(criticalPath[criticalPath.length - 1]?.to || '').filter(Boolean).join(' → ');
      flowChildren.push({
        name: 'Critical Path',
        icon: ICON.action, color: SC.risk,
        graphNodeId: null, graphLabel: null,
        metadata: {
          description: pathStr,
          category: 'flow',
          focusEntities: criticalPath.flatMap(p => [p.from, p.to]),
          relatedEntities: allNames,
          reason: `Critical path: ${pathStr}`,
          suggestedPrompt: 'Analyze the critical data path. What happens if any node in this chain degrades?',
          sourcePatterns: [],
          autoPopulate: false,
          tags: ['critical-path', 'cascade'],
          origin: 'twin_scaffold',
        },
      });
    }

    // Individual source/sink snippets
    for (const src of sources.slice(0, 4)) {
      flowChildren.push({
        name: `Source: ${src.name}`,
        icon: ICON.entity, color: SC.flow,
        graphNodeId: src.id, graphLabel: 'ObjectType',
        metadata: {
          description: `Data origin — ${src.totalObjects.toLocaleString()} records, chain length ${src.flowDepth}`,
          category: 'flow',
          focusEntities: [src.name],
          relatedEntities: allNames,
          reason: `Data source with flow depth ${src.flowDepth}`,
          suggestedPrompt: `How does data flow from ${src.name}? What depends on it downstream?`,
          sourcePatterns: [],
          autoPopulate: false,
          tags: ['source', 'flow', src.name.toLowerCase()],
          origin: 'twin_scaffold',
          flowRole: 'source',
          flowDepth: src.flowDepth,
        },
      });
    }

    for (const sink of sinks.slice(0, 4)) {
      flowChildren.push({
        name: `Sink: ${sink.name}`,
        icon: ICON.entity, color: SC.neutral,
        graphNodeId: sink.id, graphLabel: 'ObjectType',
        metadata: {
          description: `Data destination — ${sink.totalObjects.toLocaleString()} records`,
          category: 'flow',
          focusEntities: [sink.name],
          relatedEntities: allNames,
          reason: `Data sink at end of flow`,
          suggestedPrompt: `What feeds into ${sink.name}? Is the data arriving complete and healthy?`,
          sourcePatterns: [],
          autoPopulate: false,
          tags: ['sink', 'flow', sink.name.toLowerCase()],
          origin: 'twin_scaffold',
          flowRole: 'sink',
        },
      });
    }

    folders.push({
      name: 'Data Flow',
      icon: null, color: FOLDER_COLOR,
      purpose: 'Data flow analysis: sources, transforms, sinks, critical path',
      graphNodeId: null, graphLabel: null,
      children: flowChildren,
    });
  }

  // ════════════════════════════════════════════
  // 5. CONNECTIONS — Cross-type relationships
  // ════════════════════════════════════════════

  if (connections.length > 0) {
    const seen = new Set<string>();
    const connChildren: PlannedSnippet[] = [];

    for (const conn of connections.slice(0, 12)) {
      const key = [conn.fromName, conn.toName].sort().join('↔');
      if (seen.has(key)) continue;
      seen.add(key);

      const desc = conn.fkProperty
        ? `${conn.relType}: ${conn.fkProperty}`
        : `${conn.relType}${conn.meaning ? ` — ${conn.meaning}` : ''}`;

      connChildren.push({
        name: `${conn.fromName} ↔ ${conn.toName}`,
        icon: ICON.relationship, color: SC.relationship,
        graphNodeId: null, graphLabel: null,
        metadata: {
          description: desc,
          category: 'relationship',
          focusEntities: [conn.fromName, conn.toName],
          relatedEntities: allNames.filter(n => n !== conn.fromName && n !== conn.toName),
          reason: `${conn.relType} relationship (weight: ${conn.weight.toFixed(2)})`,
          suggestedPrompt: `Analyze the relationship between ${conn.fromName} and ${conn.toName}. Data integrity, coverage, dependency direction?`,
          sourcePatterns: [],
          autoPopulate: false,
          tags: ['relationship', conn.relType.toLowerCase()],
          origin: 'twin_scaffold',
        },
      });
    }

    if (connChildren.length > 0) {
      folders.push({
        name: 'Connections',
        icon: null, color: FOLDER_COLOR,
        purpose: `${connChildren.length} cross-type relationships`,
        graphNodeId: null, graphLabel: null,
        children: connChildren,
      });
    }
  }

  // ════════════════════════════════════════════
  // 6. INVESTIGATIONS — Detected patterns
  // ════════════════════════════════════════════

  const actionable = patterns.filter(p =>
    (p.severity === 'critical' || p.severity === 'warning') && p.confidence > 0.6
  );

  if (actionable.length > 0) {
    const invChildren: PlannedSnippet[] = [];
    const groups = groupPatternsByEntity(actionable);

    for (const [, entityPatterns] of groups.entries()) {
      if (invChildren.length >= 8) break;
      const top = entityPatterns[0];
      const isCrit = entityPatterns.some(p => p.severity === 'critical');

      invChildren.push({
        name: top.title.length > 45 ? top.title.slice(0, 42) + '…' : top.title,
        icon: ICON.investigation,
        color: isCrit ? SC.risk : SC.warning,
        graphNodeId: null, graphLabel: null,
        metadata: {
          description: `${entityPatterns.length} pattern(s) — ${top.severity}`,
          category: 'investigation',
          focusEntities: entityPatterns.flatMap((p: any) =>
            (p.affectedEntities || [])
              .filter((e: any) => e.type === 'ObjectType')
              .map((e: any) => e.name)
          ),
          relatedEntities: allNames,
          reason: top.description,
          suggestedPrompt: `Investigate: ${top.title}. Root cause, impact, and recommended fix?`,
          sourcePatterns: entityPatterns.map((p: any) => p.patternId),
          autoPopulate: false,
          tags: ['investigation', 'pattern', top.severity],
          origin: 'twin_scaffold',
        },
      });
    }

    if (invChildren.length > 0) {
      folders.push({
        name: 'Investigations',
        icon: null, color: FOLDER_COLOR,
        purpose: `${invChildren.length} detected patterns needing investigation`,
        graphNodeId: null, graphLabel: null,
        children: invChildren,
      });
    }
  }

  // ════════════════════════════════════════════
  // 7. MONITORING — Health tracking
  // ════════════════════════════════════════════

  if (vitals.avgHealth < 0.7 || vitals.anomalyCount > 5 || vitals.criticalTypes > 0) {
    const monChildren: PlannedSnippet[] = [];

    monChildren.push({
      name: 'Health Dashboard',
      icon: ICON.monitoring,
      color: vitals.avgHealth < 0.5 ? SC.risk : SC.health,
      graphNodeId: null, graphLabel: null,
      metadata: {
        description: `Health: ${pct(vitals.avgHealth)}, Risk: ${pct(vitals.avgRisk)}, ${vitals.anomalyCount} anomalies`,
        category: 'monitoring',
        focusEntities: allNames,
        relatedEntities: [],
        reason: `Overall health at ${pct(vitals.avgHealth)}`,
        suggestedPrompt: 'Run a full health check across all entity types. What changed, trends, what needs attention?',
        sourcePatterns: [],
        autoPopulate: true,
        tags: ['monitoring', 'health', 'dashboard'],
        origin: 'twin_scaffold',
        healthScore: vitals.avgHealth,
        riskScore: vitals.avgRisk,
        anomalyCount: vitals.anomalyCount,
      },
    });

    // Monitor per unhealthy entity
    for (const t of types.filter(t => t.healthScore < 0.6)) {
      monChildren.push({
        name: `Monitor: ${t.name}`,
        icon: ICON.monitoring, color: SC.risk,
        graphNodeId: t.id, graphLabel: 'ObjectType',
        metadata: {
          description: `Health: ${pct(t.healthScore)}, ${anomalies.filter(a => a.parentTypeName === t.name).length} anomalies`,
          category: 'monitoring',
          focusEntities: [t.name],
          relatedEntities: allNames.filter(n => n !== t.name),
          reason: `${t.name} health below 60%`,
          suggestedPrompt: `What's the latest on ${t.name}? Has health improved? What's still broken?`,
          sourcePatterns: [],
          autoPopulate: false,
          tags: ['monitoring', 'entity', t.name.toLowerCase()],
          origin: 'twin_scaffold',
          healthScore: t.healthScore,
          objectCount: t.totalObjects,
        },
      });
    }

    folders.push({
      name: 'Monitoring',
      icon: null, color: FOLDER_COLOR,
      purpose: 'Health tracking, anomaly monitoring, drift detection',
      graphNodeId: null, graphLabel: null,
      children: monChildren,
    });
  }

  return folders;
}

// ════════════════════════════════════════════════════════════════
// CONTENT ENRICHMENT — Raw graph → DeepWiki-style prose sections
//
// This is the core transformation: takes the planned structure
// with its numeric metadata and enriches each snippet with
// readable, structured content sections derived from the actual
// twin data (synthesis narratives, parsed facets, anomaly
// descriptions, relationship meanings, segment breakdowns).
//
// Like DeepWiki transforms raw code into structured documentation,
// this transforms raw graph metrics into structured knowledge.
// ════════════════════════════════════════════════════════════════

// ════════════════════════════════════════════════════════════════
// HUMANIZE PROSE — Transform robotic "I am a digital twin" into
// third-person, Ciro-voiced, actionable prose.
//
// The graph-synthesis.ts generates text in first person ("I am...",
// "My types..."). This function transforms it into helpful third-
// person language that gives real value, not raw metrics.
//
// ZERO AI CALLS. Pure deterministic text transformation.
// ════════════════════════════════════════════════════════════════

function humanizeProse(text: string): string {
  if (!text) return text;
  let out = text;

  // ── First person → Third person (clean replacements) ──
  out = out.replace(/\bI am a digital twin representing\b/gi, 'This twin represents');
  out = out.replace(/\bI am a digital twin\b/gi, 'This twin is');
  out = out.replace(/\bI represent\b/gi, 'This twin represents');
  out = out.replace(/\bI encompass\b/gi, 'The ecosystem encompasses');
  out = out.replace(/\bI contain\b/gi, 'The ecosystem contains');
  out = out.replace(/\bI have\b/gi, 'The ecosystem has');
  out = out.replace(/\bI exist\b/gi, 'The data exists');
  out = out.replace(/\bI track\b/gi, 'The twin tracks');
  out = out.replace(/\bI monitor\b/gi, 'The twin monitors');
  out = out.replace(/\bI serve\b/gi, 'The data serves');
  out = out.replace(/\bMy singular\b/gi, 'The');
  out = out.replace(/\bMy (\w+) type\b/gi, 'The $1 type');
  out = out.replace(/\bMy types\b/gi, 'The entity types');
  out = out.replace(/\bMy health\b/gi, 'Overall health');
  out = out.replace(/\bMy data\b/gi, 'The data');
  out = out.replace(/\bMy ecosystem\b/gi, 'The ecosystem');
  out = out.replace(/\bMy \b/gi, 'The ');

  // ── Strip raw metric variable names — replace with nothing,
  //    the surrounding prose already gives context ──
  out = out.replace(/\s*(?:with\s+)?hubScore\s*[\d.]+/gi, '');
  out = out.replace(/\s*(?:and\s+)?pageRank\s*[\d.]+/gi, '');
  out = out.replace(/\s*bridgeScore\s*[\d.]+/gi, '');
  out = out.replace(/\s*influenceScore\s*[\d.]+/gi, '');
  out = out.replace(/\s*structuralHoleScore\s*[\d.]+/gi, '');
  out = out.replace(/\s*contagionRisk\s*[\d.]+/gi, '');
  out = out.replace(/\s*healthScore\s*[\d.]+/gi, '');

  // ── Soften dramatic/robotic phrasing ──
  out = out.replace(/commands absolute dominance/gi, 'is the primary type');
  out = out.replace(/not through network influence but by default,?\s*/gi, '');
  out = out.replace(/being the only actor in this disconnected ecosystem\.?\s*/gi, '');
  out = out.replace(/in perfect isolation with zero connectivity/gi, 'currently without cross-type connections');
  out = out.replace(/existing in perfect isolation/gi, 'currently standalone');
  out = out.replace(/a data archipelago of disconnected \w+/gi, 'a collection of standalone records');
  out = out.replace(/This isn't a living.*?silos,?\s*/gi, '');
  out = out.replace(/incapable of supporting.*?reasoning\.?\s*/gi, '');
  out = out.replace(/trapped in disconnected silos/gi, 'stored independently');
  out = out.replace(/lurk within/gi, 'exist within');
  out = out.replace(/paint a concerning picture:?\s*/gi, 'indicate: ');
  out = out.replace(/a? ?density of\s*[\d.]+/gi, '');

  // ── Simplify "The complete absence of links..." pattern ──
  out = out.replace(/The complete absence of links.*?\./gi,
    'No cross-type connections have been established yet.');
  out = out.replace(/complete isolation means no data enters from external sources,?\s*/gi, '');
  out = out.replace(/no transformations occur between entities,? ?and no downstream systems receive enriched.*?intelligence\.?\s*/gi, '');

  // ── Clean up artifacts ──
  out = out.replace(/ {2,}/g, ' ');
  out = out.replace(/,\s*,/g, ',');
  out = out.replace(/\.\s*\./g, '.');
  out = out.replace(/\s+\./g, '.');
  out = out.replace(/\s+,/g, ',');
  out = out.replace(/— —/g, '—');
  out = out.replace(/\s*—\s*—\s*/g, ' — ');

  return out.trim();
}

// ════════════════════════════════════════════════════════════════
// DIAGRAM GENERATORS — Graph data → Mermaid syntax
//
// Deterministic: no AI, pure data transformation.
// Each function reads the TwinIntelligence and produces valid
// Mermaid syntax that the frontend renders as SVG.
// ════════════════════════════════════════════════════════════════

function generateEcosystemDiagram(intel: TwinIntelligence): string {
  const { types, connections, communities, segments, anomalies } = intel;
  if (types.length === 0) return '';
  const safe = (n: string) => n.replace(/[^a-zA-Z0-9_]/g, '_');

  const lines: string[] = ['graph TB'];
  lines.push('  classDef core fill:#3b82f6,stroke:#2563eb,color:#fff,stroke-width:2px');
  lines.push('  classDef healthy fill:#059669,stroke:#047857,color:#fff');
  lines.push('  classDef moderate fill:#d97706,stroke:#b45309,color:#fff');
  lines.push('  classDef degraded fill:#dc2626,stroke:#b91c1c,color:#fff');
  lines.push('  classDef potential fill:#6366f1,stroke:#4f46e5,color:#fff,stroke-dasharray:5 5');
  lines.push('  classDef segment fill:#0f172a20,stroke:#475569,color:#cbd5e1');
  lines.push('  classDef anomaly fill:#ef444420,stroke:#ef4444,color:#ef4444');

  // Collect all potential types from crossTypeContext
  const potentialTypes = new Set<string>();
  const potentialRels: Array<{ from: string; to: string; label: string; strength: string }> = [];

  for (const t of types) {
    const ctx = safeParse(t.crossTypeContext, null);
    if (ctx?.relatedTypes) {
      for (const r of ctx.relatedTypes) {
        if (!types.some(tt => tt.name === r.name)) {
          potentialTypes.add(r.name);
          potentialRels.push({ from: t.name, to: r.name, label: r.relationship || 'related', strength: r.strength });
        }
      }
    }
  }

  // Subgraph per community (or just "Twin" if only 1 community)
  const hasCommunities = communities.length > 1;

  if (hasCommunities) {
    for (const comm of communities) {
      lines.push(`  subgraph Community_${comm.label}["${comm.memberNames.join(' + ')}"]`);
      lines.push('    direction LR');
      for (const name of comm.memberNames) {
        const t = types.find(tt => tt.name === name);
        if (!t) continue;
        const cls = t.healthScore >= 0.7 ? 'healthy' : t.healthScore >= 0.4 ? 'moderate' : 'degraded';
        lines.push(`    ${safe(t.name)}["${t.name}<br/>${t.totalObjects.toLocaleString()} records"]:::${cls}`);
      }
      lines.push('  end');
    }
  } else {
    // Single subgraph for current types
    lines.push('  subgraph Current["Current Ecosystem"]');
    lines.push('    direction LR');
    for (const t of types) {
      const cls = t.healthScore >= 0.7 ? 'healthy' : t.healthScore >= 0.4 ? 'moderate' : 'degraded';
      const role = t.hubScore > 0.7 ? ' ⬡' : t.bridgeScore > 0.3 ? ' ⬢' : '';
      lines.push(`    ${safe(t.name)}["${t.name}${role}<br/>${t.totalObjects.toLocaleString()} records"]:::${cls}`);
      // Add segments as child nodes (max 4)
      const typeSegs = segments.filter(s => s.parentTypeName === t.name).slice(0, 4);
      for (const seg of typeSegs) {
        const segId = `seg_${safe(t.name)}_${safe(seg.name)}`;
        lines.push(`    ${segId}["${seg.name}<br/>${seg.estimatedCount}"]:::segment`);
        lines.push(`    ${safe(t.name)} --- ${segId}`);
      }
    }
    lines.push('  end');
  }

  // Potential types subgraph
  if (potentialTypes.size > 0) {
    lines.push('  subgraph Potential["Potential Connections"]');
    lines.push('    direction LR');
    for (const name of potentialTypes) {
      lines.push(`    ${safe(name)}["${name}<br/>not yet connected"]:::potential`);
    }
    lines.push('  end');
  }

  // Real connections
  const seen = new Set<string>();
  for (const c of connections) {
    const key = `${safe(c.fromName)}-${safe(c.toName)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`  ${safe(c.fromName)} -->|${c.relType.replace(/_/g, ' ')}| ${safe(c.toName)}`);
  }

  // Potential connections (dashed)
  for (const r of potentialRels) {
    const key = `${safe(r.from)}-${safe(r.to)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const arrow = r.strength === 'strong' ? '==>' : r.strength === 'moderate' ? '-->' : '-.->';
    lines.push(`  ${safe(r.from)} ${arrow}|${r.label}| ${safe(r.to)}`);
  }

  // Anomaly indicators
  const critAnomalies = anomalies.filter(a => a.severity === 'critical' || a.severity === 'high');
  if (critAnomalies.length > 0) {
    const anomByType = new Map<string, number>();
    for (const a of critAnomalies) {
      anomByType.set(a.parentTypeName, (anomByType.get(a.parentTypeName) || 0) + 1);
    }
    for (const [typeName, count] of anomByType) {
      const anomId = `anom_${safe(typeName)}`;
      lines.push(`  ${anomId}["⚠ ${count} issue${count > 1 ? 's' : ''}"]:::anomaly`);
      lines.push(`  ${safe(typeName)} -.- ${anomId}`);
    }
  }

  return lines.join('\n');
}

function generateFlowDiagram(intel: TwinIntelligence): string {
  const { types, criticalPath } = intel;
  const safe = (n: string) => n.replace(/[^a-zA-Z0-9_]/g, '_');

  // Even without explicit flow roles, show the data architecture
  const lines: string[] = ['graph TB'];
  lines.push('  classDef source fill:#0ea5e9,stroke:#0284c7,color:#fff');
  lines.push('  classDef transform fill:#8b5cf6,stroke:#7c3aed,color:#fff');
  lines.push('  classDef sink fill:#f97316,stroke:#ea580c,color:#fff');
  lines.push('  classDef hub fill:#3b82f6,stroke:#2563eb,color:#fff,stroke-width:3px');
  lines.push('  classDef default fill:#64748b,stroke:#475569,color:#fff');

  // Group by flow role
  const sources = types.filter(t => t.flowRole === 'source');
  const transforms = types.filter(t => t.flowRole === 'transform');
  const sinks = types.filter(t => t.flowRole === 'sink');
  const hubs = types.filter(t => t.hubScore > 0.7 && t.flowRole === 'isolated');
  const rest = types.filter(t => !sources.includes(t) && !transforms.includes(t) && !sinks.includes(t) && !hubs.includes(t));

  if (sources.length > 0) {
    lines.push('  subgraph Sources["Data Sources"]');
    for (const t of sources) lines.push(`    ${safe(t.name)}(["${t.name}<br/>${t.totalObjects.toLocaleString()}"]):::source`);
    lines.push('  end');
  }
  if (transforms.length > 0) {
    lines.push('  subgraph Processing["Processing"]');
    for (const t of transforms) lines.push(`    ${safe(t.name)}["${t.name}<br/>${t.totalObjects.toLocaleString()}"]:::transform`);
    lines.push('  end');
  }
  if (hubs.length > 0) {
    lines.push('  subgraph Core["Core Entities"]');
    for (const t of hubs) lines.push(`    ${safe(t.name)}(("${t.name}<br/>${t.totalObjects.toLocaleString()}")):::hub`);
    lines.push('  end');
  }
  if (sinks.length > 0) {
    lines.push('  subgraph Outputs["Data Outputs"]');
    for (const t of sinks) lines.push(`    ${safe(t.name)}(["${t.name}<br/>${t.totalObjects.toLocaleString()}"]):::sink`);
    lines.push('  end');
  }
  if (rest.length > 0) {
    lines.push('  subgraph Entities["Entities"]');
    for (const t of rest) lines.push(`    ${safe(t.name)}["${t.name}<br/>${t.totalObjects.toLocaleString()}"]:::default`);
    lines.push('  end');
  }

  // Critical path
  for (const p of criticalPath) {
    lines.push(`  ${safe(p.from)} ==>|critical| ${safe(p.to)}`);
  }

  // If no critical path, connect sources → transforms → sinks
  if (criticalPath.length === 0) {
    for (const s of sources) {
      for (const tr of transforms.length > 0 ? transforms : hubs.length > 0 ? hubs : rest) {
        lines.push(`  ${safe(s.name)} --> ${safe(tr.name)}`);
      }
    }
    for (const tr of transforms) {
      for (const sk of sinks.length > 0 ? sinks : rest.slice(0, 2)) {
        lines.push(`  ${safe(tr.name)} --> ${safe(sk.name)}`);
      }
    }
  }

  // Only return if we have meaningful content (more than just styles)
  return lines.length > 6 ? lines.join('\n') : '';
}

function generatePopulationPie(t: TwinType, intel: TwinIntelligence): string {
  const pop = safeParse(t.populationAnalysis, null);
  if (!pop?.segments?.length) return '';

  const lines: string[] = ['pie showData'];
  lines.push(`  title ${t.name} Segments`);
  for (const seg of pop.segments) {
    const count = seg.estimatedCount || 0;
    if (count > 0) {
      lines.push(`  "${seg.name}" : ${count}`);
    }
  }

  return lines.length > 2 ? lines.join('\n') : '';
}

function generateRelationshipDiagram(t: TwinType): string {
  const ctx = safeParse(t.crossTypeContext, null);
  const topo = safeParse(t.relationshipTopology, null);
  if (!ctx?.relatedTypes?.length && !topo?.linkTypes?.length) return '';

  const safe = (n: string) => n.replace(/[^a-zA-Z0-9_]/g, '_');
  const lines: string[] = ['graph LR'];
  lines.push('  classDef center fill:#3b82f6,stroke:#2563eb,color:#fff,stroke-width:3px');
  lines.push('  classDef strong fill:#059669,stroke:#047857,color:#fff');
  lines.push('  classDef moderate fill:#d97706,stroke:#b45309,color:#fff');
  lines.push('  classDef weak fill:#94a3b8,stroke:#64748b,color:#fff');
  lines.push('  classDef missing fill:#ef444430,stroke:#ef4444,color:#ef4444,stroke-dasharray:5 5');

  // Center node
  const centerLabel = `${t.name}<br/>${t.totalObjects.toLocaleString()} records`;
  lines.push(`  ${safe(t.name)}(("${centerLabel}")):::center`);

  const added = new Set<string>();

  // Related types from crossTypeContext (rich data)
  if (ctx?.relatedTypes) {
    for (const r of ctx.relatedTypes) {
      const target = safe(r.name);
      if (added.has(target)) continue;
      added.add(target);
      const cls = r.strength === 'strong' ? 'strong' : r.strength === 'moderate' ? 'moderate' : 'weak';
      const arrow = r.strength === 'strong' ? '==>' : r.strength === 'moderate' ? '-->' : '-.->';
      lines.push(`  ${target}["${r.name}"]:::${cls}`);
      lines.push(`  ${safe(t.name)} ${arrow}|"${r.relationship || r.name}"| ${target}`);
    }
  }

  // Link types from topology (may have types not in crossTypeContext)
  if (topo?.linkTypes) {
    for (const l of topo.linkTypes) {
      if (!l.targetType) continue;
      const target = safe(l.targetType);
      if (added.has(target)) continue;
      added.add(target);
      lines.push(`  ${target}["${l.targetType}"]:::weak`);
      lines.push(`  ${safe(t.name)} -.->|"${l.name || 'link'}"| ${target}`);
    }
  }

  // Missing relationships as warning nodes
  if (topo?.missingRelationships?.length > 0) {
    for (let i = 0; i < Math.min(topo.missingRelationships.length, 3); i++) {
      const desc = topo.missingRelationships[i];
      // Extract a short label (first ~40 chars)
      const shortDesc = desc.length > 45 ? desc.slice(0, 42) + '...' : desc;
      const missId = `miss_${i}`;
      lines.push(`  ${missId}>"${shortDesc}"]:::missing`);
      lines.push(`  ${safe(t.name)} -.- ${missId}`);
    }
  }

  return lines.length > 6 ? lines.join('\n') : '';
}

function enrichWithContent(plan: PlannedFolder[], intel: TwinIntelligence): void {
  const { vitals, types, segments, anomalies, connections, communities, criticalPath } = intel;
  const typeMap = new Map(types.map(t => [t.name, t]));

  // Pre-humanize all synthesis text — transform "I am a digital twin..." into Ciro voice
  const globalSynthesis = humanizeProse(vitals.synthesis || '');
  const typeSynthesis = new Map(types.map(t => [t.name, humanizeProse(t.synthesis || '')]));

  /** Parse a JSON-string property from Neo4j safely */
  const jp = (raw: string | null | undefined): any => {
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  };

  for (const folder of plan) {
    for (const snippet of folder.children) {
      const meta = snippet.metadata;
      const sections: ContentSection[] = [];

      // ══════════════════════════════════════════════════════════
      // OVERVIEW SNIPPETS
      // ══════════════════════════════════════════════════════════

      if (meta.category === 'overview' && snippet.name === 'Twin Overview') {
        // AI synthesis — the global twin narrative
        if (globalSynthesis) {
          sections.push({ id: 'narrative', title: 'Twin Narrative', type: 'prose', body: globalSynthesis });
        }
        // Rich ecosystem description from crossTypeContext of each type
        for (const t of types) {
          const ctx = jp(t.crossTypeContext);
          let typeText = `**${t.name}**`;
          if (t.description) typeText += ` — ${t.description}`;
          typeText += ` (${t.totalObjects.toLocaleString()} records`;
          if (t.sourceService) typeText += `, from ${t.sourceService}`;
          typeText += ')';
          if (ctx?.workspaceRole) typeText += `\n${ctx.workspaceRole}`;
          if (ctx?.dataFlow) typeText += `\n${ctx.dataFlow}`;
          sections.push({ id: `type-${t.name}`, title: t.name, type: 'prose', body: typeText });
        }
        // Communities
        if (communities.length > 0) {
          const commTexts = communities.map(c =>
            `**${c.memberNames.join(', ')}** — ${c.memberCount} types, ${c.totalObjects.toLocaleString()} records`
          );
          sections.push({ id: 'communities', title: 'Community Structure', type: 'prose', body: commTexts.join('\n\n') });
        }

        // Ecosystem diagram — visual map of the twin
        const ecosystemDiagram = generateEcosystemDiagram(intel);
        if (ecosystemDiagram) {
          sections.push({ id: 'diagram-ecosystem', title: 'Ecosystem Map', type: 'diagram', body: ecosystemDiagram, diagramType: 'graph' });
        }
      }

      // AI Narrative
      if (meta.category === 'overview' && snippet.name === 'AI Narrative') {
        if (globalSynthesis) {
          sections.push({ id: 'synthesis', title: 'AI Synthesis', type: 'prose', body: globalSynthesis });
        }
        // Also pull each type's synthesis
        for (const t of types) {
          if (typeSynthesis.get(t.name)) {
            sections.push({ id: `syn-${t.name}`, title: t.name, type: 'prose', body: typeSynthesis.get(t.name) || "" });
          }
        }
      }

      // Health Map
      if (meta.category === 'monitoring' && snippet.name === 'Health Map') {
        // Summary table — all types at a glance
        if (types.length >= 2) {
          const healthRows = types.map(t => {
            const qual = t.healthScore >= 0.8 ? 'Healthy' : t.healthScore >= 0.6 ? 'Moderate' : t.healthScore >= 0.4 ? 'Degraded' : 'Critical';
            const typeAnoms = anomalies.filter(a => a.parentTypeName === t.name);
            return [
              t.name,
              t.totalObjects.toLocaleString(),
              `${(t.healthScore * 100).toFixed(0)}%`,
              qual,
              typeAnoms.length > 0 ? `${typeAnoms.length}` : '—',
              t.riskCategory || 'healthy',
            ];
          });
          sections.push({
            id: 'health-table', title: 'Health Overview', type: 'table', body: '',
            headers: ['Entity', 'Records', 'Health', 'Status', 'Issues', 'Risk'],
            tableRows: healthRows,
          });
        }

        // Per-type detail prose
        for (const t of types) {
          const lineage = jp(t.dataLineage);
          let text = `**${t.name}** — ${t.totalObjects.toLocaleString()} records`;
          const qual = t.healthScore >= 0.8 ? 'Healthy' : t.healthScore >= 0.6 ? 'Moderate' : t.healthScore >= 0.4 ? 'Degraded' : 'Critical';
          text += `, ${qual} (${(t.healthScore * 100).toFixed(0)}%)`;
          const typeAnoms = anomalies.filter(a => a.parentTypeName === t.name);
          if (typeAnoms.length > 0) text += `\n${typeAnoms.length} issues: ${typeAnoms.map(a => a.description).filter(Boolean).join('; ')}`;
          if (lineage?.reliability?.concerns?.length > 0) {
            text += `\nReliability concerns: ${lineage.reliability.concerns.join('; ')}`;
          }
          sections.push({ id: `health-${t.name}`, title: t.name, type: 'prose', body: text });
        }
      }

      // Risk Assessment
      if (meta.category === 'investigation' && snippet.name === 'Risk Assessment') {
        const atRisk = types.filter(t => t.riskCategory !== 'healthy');
        if (atRisk.length > 0) {
          for (const t of atRisk) {
            const pop = jp(t.populationAnalysis);
            let text = `**${t.name}** — ${t.riskCategory}`;
            const typeAnoms = anomalies.filter(a => a.parentTypeName === t.name);
            if (typeAnoms.length > 0) {
              text += `\n${typeAnoms.map(a => `${a.severity}: ${a.description}`).join('\n')}`;
            }
            if (pop?.dataQualityIssues?.length > 0) {
              text += `\nQuality issues: ${pop.dataQualityIssues.join(', ')}`;
            }
            if (t.contagionRisk > 0.5) {
              text += `\nCascade risk: ${(t.contagionRisk * 100).toFixed(0)}% — problems here affect connected types`;
            }
            sections.push({ id: `risk-${t.name}`, title: t.name, type: 'prose', body: text });
          }
        }
      }

      // ══════════════════════════════════════════════════════════
      // ENTITY PROFILE — Parse ALL facets for maximum richness
      // ══════════════════════════════════════════════════════════

      if (meta.category === 'entity_profile' && snippet.name.endsWith('Profile')) {
        const entityName = meta.focusEntities?.[0];
        const t = entityName ? typeMap.get(entityName) : null;
        if (t) {
          // 1. Synthesis — AI-generated prose (richest source)
          if (typeSynthesis.get(t.name)) {
            sections.push({ id: 'about', title: 'About', type: 'prose', body: typeSynthesis.get(t.name) || "" });
          } else if (t.description) {
            sections.push({ id: 'about', title: 'About', type: 'prose', body: t.description });
          }

          // 2. Schema Analysis — parse FULL JSON
          const schema = jp(t.schemaAnalysis);
          if (schema) {
            let text = '';
            if (schema.purpose) text += schema.purpose + '\n\n';
            if (schema.domainInsights?.length > 0) {
              text += schema.domainInsights.join('\n\n') + '\n\n';
            }
            if (schema.identitySignature) {
              text += `**Identity**: ${schema.identitySignature}\n\n`;
            }
            if (schema.propertySemantics?.length > 0) {
              const props = schema.propertySemantics
                .filter((p: any) => p.meaning)
                .map((p: any) => `**${p.column}** (${p.category}): ${p.meaning}`);
              if (props.length > 0) text += 'Properties:\n' + props.join('\n') + '\n\n';
            }
            if (schema.dataProfile) {
              const dp = schema.dataProfile;
              const parts: string[] = [];
              if (dp.completenessScore != null) parts.push(`Completeness: ${(dp.completenessScore * 100).toFixed(0)}%`);
              if (dp.mostPopulated) parts.push(`Most populated: ${dp.mostPopulated}`);
              if (dp.leastPopulated) parts.push(`Least populated: ${dp.leastPopulated}`);
              if (parts.length > 0) text += parts.join(' · ');
            }
            if (text.trim()) {
              sections.push({ id: 'schema', title: 'Schema & Properties', type: 'prose', body: text.trim() });
            }

            // Schema properties as TABLE — when there are enough properties
            if (schema.propertySemantics?.length >= 3) {
              const propRows = schema.propertySemantics
                .filter((p: any) => p.column && p.meaning)
                .map((p: any) => [
                  p.column,
                  p.category || '—',
                  p.meaning,
                  p.importance || '—',
                ]);
              if (propRows.length >= 3) {
                sections.push({
                  id: 'schema-table', title: 'Property Reference', type: 'table', body: '',
                  headers: ['Column', 'Category', 'Meaning', 'Importance'],
                  tableRows: propRows,
                });
              }
            }
          }

          // 3. Population Analysis — parse FULL JSON
          const pop = jp(t.populationAnalysis);
          if (pop) {
            let text = '';
            if (pop.segments?.length > 0) {
              const segs = pop.segments.map((seg: any) => {
                let s = `**${seg.name}**`;
                if (seg.estimatedCount) s += ` — ${seg.estimatedCount} records`;
                if (seg.criteria) s += `\n${seg.criteria}`;
                if (seg.significance) s += `\n*${seg.significance}*`;
                return s;
              });
              text += segs.join('\n\n');
            }
            if (pop.temporalPatterns) text += `\n\n**Temporal patterns**: ${pop.temporalPatterns}`;
            if (pop.anomalies?.length > 0) {
              text += '\n\n**Issues detected**:\n' + pop.anomalies.map((a: any) => {
                let s = `${a.severity}: ${a.description}`;
                if (a.affectedCount) s += ` (${a.affectedCount} affected)`;
                return s;
              }).join('\n');
            }
            if (pop.dataQualityIssues?.length > 0) {
              text += `\n\n**Quality concerns**: ${pop.dataQualityIssues.join(', ')}`;
            }
            if (text.trim()) {
              sections.push({ id: 'population', title: 'Population & Segments', type: 'prose', body: text.trim() });
            }

            // Population segments as TABLE — when there are defined segments
            if (pop.segments?.length >= 2) {
              const segRows = pop.segments.map((seg: any) => [
                seg.name,
                seg.estimatedCount ? seg.estimatedCount.toLocaleString() : '—',
                seg.percentage != null ? `${seg.percentage}%` : '—',
                seg.significance || seg.criteria || '—',
              ]);
              sections.push({
                id: 'segments-table', title: 'Segment Breakdown', type: 'table', body: '',
                headers: ['Segment', 'Records', '%', 'Description'],
                tableRows: segRows,
              });
            }
          }

          // 4. Cross-Type Context — parse FULL JSON
          const ctx = jp(t.crossTypeContext);
          if (ctx) {
            let text = '';
            if (ctx.dataFlow) text += ctx.dataFlow + '\n\n';
            if (ctx.workspaceRole) text += `**Role**: ${ctx.workspaceRole}\n\n`;
            if (ctx.relatedTypes?.length > 0) {
              text += '**Related entities**:\n' + ctx.relatedTypes.map((r: any) =>
                `**${r.name}** (${r.strength}): ${r.relationship}`
              ).join('\n') + '\n\n';
            }
            if (ctx.crossTypeInsights?.length > 0) {
              text += '**Insights**:\n' + ctx.crossTypeInsights.join('\n');
            }
            if (text.trim()) {
              sections.push({ id: 'context', title: 'Ecosystem Context', type: 'prose', body: text.trim() });
            }
          }

          // 5. Relationship Topology — parse FULL JSON
          const topo = jp(t.relationshipTopology);
          if (topo) {
            let text = '';
            if (topo.linkTypes?.length > 0) {
              text += topo.linkTypes.map((l: any) => {
                let s = `**${l.name}** → ${l.targetType || 'unknown'}`;
                if (l.meaning) s += `: ${l.meaning}`;
                if (l.coverage) s += ` (coverage: ${l.coverage})`;
                if (l.patterns) s += `\n${l.patterns}`;
                return s;
              }).join('\n\n') + '\n\n';
            }
            if (topo.topologyInsights?.length > 0) {
              text += topo.topologyInsights.join('\n') + '\n\n';
            }
            if (topo.missingRelationships?.length > 0) {
              text += '**Missing relationships**:\n' + topo.missingRelationships.join('\n');
            }
            if (text.trim()) {
              sections.push({ id: 'topology', title: 'Relationships & Topology', type: 'prose', body: text.trim() });
            }
          }

          // 6. Data Lineage — parse FULL JSON
          const lineage = jp(t.dataLineage);
          if (lineage) {
            let text = '';
            if (lineage.source?.description) text += lineage.source.description;
            else if (lineage.source?.service) text += `Sourced from ${lineage.source.service}`;
            if (lineage.source?.dataset) text += ` (dataset: ${lineage.source.dataset})`;
            if (lineage.freshness) {
              if (lineage.freshness.updatePattern) text += `\n\n**Freshness**: ${lineage.freshness.updatePattern}`;
              if (lineage.freshness.staleness) text += ` (staleness: ${lineage.freshness.staleness})`;
            }
            if (lineage.reliability) {
              if (lineage.reliability.score != null) text += `\n\n**Reliability**: ${(lineage.reliability.score * 100).toFixed(0)}%`;
              if (lineage.reliability.concerns?.length > 0) {
                text += '\n' + lineage.reliability.concerns.join('\n');
              }
            }
            if (text.trim()) {
              sections.push({ id: 'lineage', title: 'Data Lineage', type: 'prose', body: text.trim() });
            }
          }

          // Relationship diagram — visual map of this entity's connections
          const relDiagram = generateRelationshipDiagram(t);
          if (relDiagram) {
            sections.push({ id: 'diagram-rels', title: 'Relationship Map', type: 'diagram', body: relDiagram, diagramType: 'graph' });
          }

          // Population pie chart
          const pieDiagram = generatePopulationPie(t, intel);
          if (pieDiagram) {
            sections.push({ id: 'diagram-pop', title: 'Population Distribution', type: 'diagram', body: pieDiagram, diagramType: 'pie' });
          }
        }
      }

      // ══════════════════════════════════════════════════════════
      // SCHEMA SNIPPETS
      // ══════════════════════════════════════════════════════════

      if (meta.category === 'schema') {
        const entityName = meta.focusEntities?.[0];
        const t = entityName ? typeMap.get(entityName) : null;
        if (t) {
          const schema = jp(t.schemaAnalysis);
          if (schema) {
            if (schema.purpose) sections.push({ id: 'purpose', title: 'Purpose', type: 'prose', body: schema.purpose });
            if (schema.domainInsights?.length > 0) {
              sections.push({ id: 'insights', title: 'Domain Insights', type: 'prose', body: schema.domainInsights.join('\n\n') });
            }
            if (schema.propertySemantics?.length > 0) {
              const props = schema.propertySemantics.map((p: any) =>
                `**${p.column}** (${p.category}, importance: ${p.importance}): ${p.meaning}`
              );
              sections.push({ id: 'properties', title: 'Property Definitions', type: 'prose', body: props.join('\n\n') });
            }
            if (schema.identitySignature) {
              sections.push({ id: 'identity', title: 'Identity Signature', type: 'prose', body: schema.identitySignature });
            }
          }
        }
      }

      // ══════════════════════════════════════════════════════════
      // POPULATION SNIPPETS
      // ══════════════════════════════════════════════════════════

      if (meta.category === 'population') {
        const entityName = meta.focusEntities?.[0];
        const t = entityName ? typeMap.get(entityName) : null;
        if (t) {
          const pop = jp(t.populationAnalysis);
          if (pop?.segments?.length > 0) {
            const segs = pop.segments.map((seg: any) => {
              let s = `**${seg.name}** — ${seg.estimatedCount || '?'} records`;
              if (seg.criteria) s += `\n${seg.criteria}`;
              if (seg.significance) s += `\n*${seg.significance}*`;
              return s;
            });
            sections.push({ id: 'segments', title: 'Segments', type: 'prose', body: segs.join('\n\n') });
          }
          if (pop?.temporalPatterns) {
            sections.push({ id: 'temporal', title: 'Temporal Patterns', type: 'prose', body: pop.temporalPatterns });
          }
        }
      }

      // ══════════════════════════════════════════════════════════
      // QUALITY ISSUES SNIPPETS
      // ══════════════════════════════════════════════════════════

      if (meta.category === 'investigation' && snippet.name.includes('Quality')) {
        const entityName = meta.focusEntities?.[0];
        const t = entityName ? typeMap.get(entityName) : null;
        if (t) {
          const pop = jp(t.populationAnalysis);
          if (pop?.anomalies?.length > 0) {
            const texts = pop.anomalies.map((a: any) => {
              let s = `**${a.severity}**: ${a.description}`;
              if (a.affectedCount) s += ` — ${a.affectedCount} records affected`;
              return s;
            });
            sections.push({ id: 'anomalies', title: 'Detected Anomalies', type: 'prose', body: texts.join('\n\n') });
          }
          if (pop?.dataQualityIssues?.length > 0) {
            sections.push({ id: 'quality', title: 'Quality Concerns', type: 'prose', body: pop.dataQualityIssues.join('\n\n') });
          }
        }
      }

      // ══════════════════════════════════════════════════════════
      // RELATIONSHIP SNIPPETS
      // ══════════════════════════════════════════════════════════

      if (meta.category === 'relationship') {
        const entities = meta.focusEntities || [];
        // Try to get topology from the primary entity
        for (const name of entities) {
          const t = typeMap.get(name);
          if (!t) continue;
          const topo = jp(t.relationshipTopology);
          const ctx = jp(t.crossTypeContext);
          if (topo?.linkTypes?.length > 0) {
            const texts = topo.linkTypes.map((l: any) => {
              let s = `**${l.name}** → ${l.targetType || 'unknown'}`;
              if (l.meaning) s += `: ${l.meaning}`;
              if (l.coverage) s += ` (coverage: ${l.coverage})`;
              return s;
            });
            sections.push({ id: `links-${name}`, title: `${name} Link Types`, type: 'prose', body: texts.join('\n\n') });
          }
          if (ctx?.relatedTypes?.length > 0) {
            const texts = ctx.relatedTypes.map((r: any) =>
              `**${r.name}** (${r.strength}): ${r.relationship}`
            );
            sections.push({ id: `related-${name}`, title: `${name} Related Types`, type: 'prose', body: texts.join('\n\n') });
          }
        }
      }

      // ══════════════════════════════════════════════════════════
      // COMMUNITY SNIPPETS
      // ══════════════════════════════════════════════════════════

      if (meta.category === 'community') {
        const members = meta.communityMembers || meta.focusEntities || [];
        for (const name of members) {
          const t = typeMap.get(name);
          if (!t) continue;
          const ctx = jp(t.crossTypeContext);
          let text = `**${t.name}** — ${t.totalObjects.toLocaleString()} records`;
          if (t.description) text += `\n${t.description}`;
          if (ctx?.workspaceRole) text += `\n*${ctx.workspaceRole}*`;
          sections.push({ id: `member-${name}`, title: name, type: 'prose', body: text });
        }
      }

      // ══════════════════════════════════════════════════════════
      // MONITORING SNIPPETS
      // ══════════════════════════════════════════════════════════

      if (meta.category === 'monitoring' && snippet.name.startsWith('Monitor:')) {
        const entityName = meta.focusEntities?.[0];
        const t = entityName ? typeMap.get(entityName) : null;
        if (t) {
          if (typeSynthesis.get(t.name)) sections.push({ id: 'about', title: 'About', type: 'prose', body: typeSynthesis.get(t.name) || "" });
          const typeAnoms = anomalies.filter(a => a.parentTypeName === t.name);
          if (typeAnoms.length > 0) {
            const texts = typeAnoms.map(a => `**${a.severity}**: ${a.description}`);
            sections.push({ id: 'issues', title: 'Active Issues', type: 'prose', body: texts.join('\n\n') });
          }
          const lineage = jp(t.dataLineage);
          if (lineage?.reliability?.concerns?.length > 0) {
            sections.push({ id: 'reliability', title: 'Reliability Concerns', type: 'prose', body: lineage.reliability.concerns.join('\n\n') });
          }
        }
      }

      // Health Dashboard
      if (meta.category === 'monitoring' && snippet.name === 'Health Dashboard') {
        for (const t of types) {
          const qual = t.healthScore >= 0.8 ? 'Healthy' : t.healthScore >= 0.6 ? 'Moderate' : t.healthScore >= 0.4 ? 'Degraded' : 'Critical';
          let text = `**${t.name}** — ${qual}, ${t.totalObjects.toLocaleString()} records`;
          const typeAnoms = anomalies.filter(a => a.parentTypeName === t.name);
          if (typeAnoms.length > 0) text += `, ${typeAnoms.length} issues`;
          sections.push({ id: `dash-${t.name}`, title: t.name, type: 'prose', body: text });
        }
      }

      // ══════════════════════════════════════════════════════════
      // FLOW SNIPPETS
      // ══════════════════════════════════════════════════════════

      if (meta.category === 'flow') {
        const sources = types.filter(t => t.flowRole === 'source');
        const transforms = types.filter(t => t.flowRole === 'transform');
        const sinks = types.filter(t => t.flowRole === 'sink');

        if (snippet.name.includes('Overview') || snippet.name.includes('Flow')) {
          // Flow diagram
          const flowDiagram = generateFlowDiagram(intel);
          if (flowDiagram) {
            sections.push({ id: 'diagram-flow', title: 'Data Flow', type: 'diagram', body: flowDiagram, diagramType: 'flowchart' });
          }

          let text = '';
          if (sources.length > 0) text += `**Sources**: ${sources.map(t => `${t.name} (${t.totalObjects.toLocaleString()} records)`).join(', ')}`;
          if (transforms.length > 0) text += `\n\n**Transforms**: ${transforms.map(t => `${t.name} (${t.totalObjects.toLocaleString()} records)`).join(', ')}`;
          if (sinks.length > 0) text += `\n\n**Sinks**: ${sinks.map(t => `${t.name} (${t.totalObjects.toLocaleString()} records)`).join(', ')}`;
          if (criticalPath.length > 0) {
            const pathStr = criticalPath.map(p => p.from).concat(criticalPath[criticalPath.length - 1]?.to || '').filter(Boolean).join(' → ');
            text += `\n\n**Critical path**: ${pathStr}`;
          }
          if (text) sections.push({ id: 'flow-detail', title: 'Flow Details', type: 'prose', body: text.trim() });
        }
      }

      // ══════════════════════════════════════════════════════════
      // INVESTIGATION (pattern-based)
      // ══════════════════════════════════════════════════════════

      if (meta.category === 'investigation' && !snippet.name.includes('Quality') && snippet.name !== 'Risk Assessment') {
        if (meta.reason) sections.push({ id: 'reason', title: 'Investigation', type: 'prose', body: meta.reason });
        for (const name of (meta.focusEntities || []).slice(0, 3)) {
          const t = typeMap.get(name);
          if (typeSynthesis.get(name)) sections.push({ id: `ctx-${name}`, title: `${name} Context`, type: 'prose', body: typeSynthesis.get(name) || "" });
        }
      }

      if (sections.length > 0) {
        meta.content = sections;
      }
    }
  }
}


// ════════════════════════════════════════════════════════════════
// STEP 4: RECONCILE + PERSIST (delta-aware)
// ════════════════════════════════════════════════════════════════

async function reconcileAndPersist(
  userId: string,
  projectId: string,
  plan: PlannedFolder[],
  vitals: TwinVitals,
): Promise<TwinScaffoldResult> {
  const { default: supabaseAdmin } = await import('@/lib/db/client');

  const result: TwinScaffoldResult = {
    foldersCreated: 0, foldersUpdated: 0,
    snippetsCreated: 0, snippetsUpdated: 0,
    itemsMarkedStale: 0, totalItems: 0,
    structure: [], durationMs: 0,
  };

  // ── Load existing knowledge items in this project ──
  // We identify knowledge items by auto_managed = true OR metadata->origin = 'twin_scaffold'
  const { data: existing } = await supabaseAdmin
    .from('project_files')
    .select('id, name, type, parent_id, graph_node_id, graph_label, auto_managed, trash_status, metadata, twin_gen')
    .eq('project_id', projectId)
    .eq('user_id', userId)
    .eq('trash_status', 'active')
    .eq('auto_managed', true);

  const existingItems = existing || [];

  // Build lookup maps
  const folderByName = new Map<string, any>();
  const snippetByKey = new Map<string, any>();
  for (const item of existingItems) {
    if (item.type === 'folder') {
      folderByName.set(item.name, item);
    } else {
      // Key: parentId + name (unique within folder)
      const key = `${item.parent_id || 'root'}::${item.name}`;
      snippetByKey.set(key, item);
    }
  }

  const currentTwinGen = Date.now();
  const touchedIds = new Set<string>();

  // ── Process each planned folder ──
  for (let fi = 0; fi < plan.length; fi++) {
    const folder = plan[fi];
    let folderId: string;

    const existingFolder = folderByName.get(folder.name);

    if (existingFolder) {
      folderId = existingFolder.id;
      touchedIds.add(folderId);

      // Update metadata if auto_managed
      if (existingFolder.auto_managed) {
        await supabaseAdmin
          .from('project_files')
          .update({
            metadata: { purpose: folder.purpose, origin: 'twin_scaffold' },
            graph_node_id: folder.graphNodeId,
            graph_label: folder.graphLabel,
            twin_gen: currentTwinGen,
            sort_order: fi,
            source_id: folder.graphNodeId || '',
            updated_at: new Date().toISOString(),
          })
          .eq('id', folderId);
        result.foldersUpdated++;
      }
    } else {
      // Create new folder
      const { data: folderRow, error: folderErr } = await supabaseAdmin
        .from('project_files')
        .insert({
          project_id: projectId,
          user_id: userId,
          parent_id: null,
          name: folder.name,
          type: 'folder',
          pinned: fi === 0,
          sort_order: fi,
          metadata: { purpose: folder.purpose, origin: 'twin_scaffold' },
          source_id: folder.graphNodeId || '',
          graph_node_id: folder.graphNodeId,
          graph_label: folder.graphLabel,
          twin_gen: currentTwinGen,
          auto_managed: true,
          trash_status: 'active',
        })
        .select('id')
        .single();

      if (folderErr || !folderRow) {
        logger.warn({ userId, folder: folder.name, error: folderErr }, '📁 [TwinScaffold] Folder create failed');
        continue;
      }
      folderId = folderRow.id;
      touchedIds.add(folderId);
      result.foldersCreated++;
    }

    // ── Process children (knowledge snippets) ──
    const snippetNames: string[] = [];

    for (let si = 0; si < folder.children.length; si++) {
      const snippet = folder.children[si];
      const snippetKey = `${folderId}::${snippet.name}`;
      const existingSnippet = snippetByKey.get(snippetKey);

      if (existingSnippet) {
        touchedIds.add(existingSnippet.id);

        // Update metadata only if auto_managed
        if (existingSnippet.auto_managed) {
          await supabaseAdmin
            .from('project_files')
            .update({
              metadata: snippet.metadata,
              graph_node_id: snippet.graphNodeId,
              graph_label: snippet.graphLabel,
              twin_gen: currentTwinGen,
              sort_order: si,
              source_id: snippet.graphNodeId || '',
              trash_status: 'active', // Revive if was trashed
              updated_at: new Date().toISOString(),
            })
            .eq('id', existingSnippet.id);
          result.snippetsUpdated++;
        }
        snippetNames.push(snippet.name);
      } else {
        // Create new knowledge file
        const { data: snippetRow, error: sErr } = await supabaseAdmin
          .from('project_files')
          .insert({
            project_id: projectId,
            user_id: userId,
            parent_id: folderId,
            name: snippet.name,
            type: 'knowledge',
            pinned: snippet.metadata.autoPopulate || false,
            sort_order: si,
            metadata: snippet.metadata,
            source_id: snippet.graphNodeId || '',
            graph_node_id: snippet.graphNodeId,
            graph_label: snippet.graphLabel,
            twin_gen: currentTwinGen,
            auto_managed: true,
            trash_status: 'active',
          })
          .select('id')
          .single();

        if (!sErr && snippetRow) {
          touchedIds.add(snippetRow.id);
          result.snippetsCreated++;
          snippetNames.push(snippet.name);
        }
      }
    }

    result.structure.push({ folder: folder.name, snippets: snippetNames });
  }

  // ── Mark untouched auto_managed items as trashed ──
  // Only touch items that are auto_managed and in this project
  for (const item of existingItems) {
    if (!touchedIds.has(item.id) && item.auto_managed && item.trash_status === 'active') {
      await supabaseAdmin
        .from('project_files')
        .update({ trash_status: 'trashed', trashed_at: new Date().toISOString() })
        .eq('id', item.id);
      result.itemsMarkedStale++;
    }
  }

  result.totalItems = result.foldersCreated + result.foldersUpdated + result.snippetsCreated + result.snippetsUpdated;
  return result;
}

// ════════════════════════════════════════════════════════════════
// FACET DIGESTERS
// ════════════════════════════════════════════════════════════════

function digestSchema(raw: string | null): SchemaDigest | null {
  const data = safeParse(raw, null);
  if (!data) return null;

  const columns = data.columns || data.properties || data.fields || [];
  if (!Array.isArray(columns)) return null;

  const pk = columns.find((c: any) => c.role === 'primary' || c.role === 'identifier');
  const fks = columns
    .filter((c: any) => c.role === 'foreign_key' || c.role === 'fk' || String(c.name || '').endsWith('_id'))
    .map((c: any) => String(c.name));
  const ids = columns
    .filter((c: any) => c.role === 'identifier' || c.role === 'primary')
    .map((c: any) => String(c.name));

  const completenessArr = columns
    .filter((c: any) => typeof c.completeness === 'number')
    .map((c: any) => c.completeness);
  const avgCompleteness = completenessArr.length > 0
    ? completenessArr.reduce((a: number, b: number) => a + b, 0) / completenessArr.length
    : 0;

  return {
    columnCount: columns.length,
    primaryKey: pk ? String(pk.name) : null,
    foreignKeys: fks,
    identifiers: ids,
    completeness: avgCompleteness,
  };
}

function digestPopulation(raw: string | null): PopulationDigest | null {
  const data = safeParse(raw, null);
  if (!data) return null;

  const segs = Array.isArray(data.segments) ? data.segments : [];

  return {
    totalActive: num(data.totalActive || data.total || data.count),
    totalInactive: num(data.totalInactive || data.inactive),
    growthRate: num(data.growthRate || data.growth),
    topSegments: segs.slice(0, 5).map((s: any) => ({
      name: s.name || 'Unknown',
      count: num(s.count || s.memberCount),
      percentage: num(s.percentage || s.pct),
    })),
  };
}

// ════════════════════════════════════════════════════════════════
// HELPERS
// ════════════════════════════════════════════════════════════════

function num(val: any): number {
  if (val == null) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  const n = Number(val);
  return isNaN(n) ? 0 : n;
}

function pct(score: number): string {
  return `${(score * 100).toFixed(0)}%`;
}

function safeParse(json: string | null | undefined, fallback: any): any {
  if (!json) return fallback;
  try { return JSON.parse(json); } catch { return fallback; }
}

function groupPatternsByEntity(patterns: any[]): Map<string, any[]> {
  const g = new Map<string, any[]>();
  for (const p of patterns) {
    const e = p.affectedEntities?.find((e: any) => e.type === 'ObjectType')?.name || 'global';
    if (!g.has(e)) g.set(e, []);
    g.get(e)!.push(p);
  }
  for (const [, pats] of g) {
    pats.sort((a: any, b: any) => (b.impact * b.confidence) - (a.impact * a.confidence));
  }
  return g;
}

function emptyResult(t0: number): TwinScaffoldResult {
  return {
    foldersCreated: 0, foldersUpdated: 0,
    snippetsCreated: 0, snippetsUpdated: 0,
    itemsMarkedStale: 0, totalItems: 0,
    structure: [], durationMs: Date.now() - t0,
  };
}