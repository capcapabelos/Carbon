// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-context.ts — Ciro's Eyes v5.0
// ═══════════════════════════════════════════════════════════════════
//
// v5.0: Intent absorbed into CiroMind.
//
// REMOVED:
//   - `intent` parameter from buildCanvasLevelContext()
//   - All references to the separate intent model
//
// The mind IS the intent now. Title and domain reasoning come from
// mind.understanding.domainModel instead of intent.primaryGoal.
//
// This module builds the structured context that Ciro's cognitive
// core uses to reason. It answers three questions:
//
//   1. What entities exist and how do they relate? → <world>
//   2. What's happening right now? → <situation>
//   3. What can Ciro do about it? → <available_actions>
//
// CiroMind is rendered separately (renderMindForPrompt in
// ciro-mind.ts) and prepended by route.ts — this module
// handles the world/situation/actions layers.
//
// ═══════════════════════════════════════════════════════════════════

import type { CiroMind } from '@/lib/ai/ciro-mind';

// ============================================================================
// TYPES
// ============================================================================

export interface CiroContext {
  /** The evaluation being discussed */
  evaluation: {
    id: string;
    level: string;
    title: string;
    insight: string;
    reasoning: string;
    patternName: string;
    affectedTypes: string[];
  };

  /** Deep data about affected types */
  typeProfiles: TypeProfile[];

  /** What Ciro CAN DO */
  capabilities: CapabilityManifest;

  /** Active workflow (if any) */
  workflow: { steps: WorkflowStepContext[]; fullyAutomatable: boolean };

  /** AI-generated narratives */
  narrative: {
    identity: string;
    state: string;
    topology: string;
    intelligence: string;
    drift?: string;
  };
}

export interface TypeProfile {
  name: string;
  role: string;
  totalObjects: number;
  synthesis: string;
  schema: {
    primaryKey: string | null;
    foreignKeys: string[];
    columns: Array<{
      name: string;
      type: string;
      role: string;
      completeness: number;
    }>;
  };
  anomalies: Array<{
    type: string;
    severity: string;
    description: string;
    metric: string;
    expected: string;
    actual: string;
  }>;
  segments: Array<{
    name: string;
    count: number;
    percentage: number;
    criteria: string;
  }>;
  relationships: {
    outgoing: Array<{ target: string; type: string; coverage: number }>;
    incoming: Array<{ source: string; type: string; coverage: number }>;
  };
}

export interface CapabilityManifest {
  totalDomains: number;
  totalNodes: number;
  totalActions: number;
  domains: DomainCapability[];
}

export interface DomainCapability {
  name: string;
  intent: string;
  nodes: NodeCapability[];
}

export interface NodeCapability {
  name: string;
  displayName: string;
  description: string;
  isInSuite: boolean;
  actions: ActionCapability[];
}

export interface ActionCapability {
  actionId: string;
  displayName: string;
  intent: string;
  sideEffect: string;
  complexity: number;
}

export interface WorkflowStepContext {
  id: string;
  index: number;
  actionId: string;
  nodeName: string;
  description: string;
  automatable: boolean;
  domain: string;
}

// ============================================================================
// BUILD CONTEXT — Evaluation-level (for eval chat)
// ============================================================================

export async function buildCiroContext(
  evalId: string,
  userId: string,
): Promise<CiroContext> {
  const { neo4jQuery } = await import('@/lib/db/neo4j');
  const { buildLiveContext } = await import('@/lib/neo4j/canvas-intelligence');

  const evalResult = await neo4jQuery<any>(
    `MATCH (e:Evaluation {id: $evalId, userId: $userId})
     OPTIONAL MATCH (e)-[:GENERATED_BY]->(l:Lens)-[:LENS_FOCUS]->(ot:ObjectType)
     RETURN e.title AS title, e.insight AS insight, e.reasoning AS reasoning,
            e.patternName AS patternName, e.level AS level,
            collect(DISTINCT ot.name) AS focusTypes`,
    { evalId, userId },
    'READ',
  );

  if (evalResult.length === 0) {
    return {
      evaluation: { id: evalId, level: 'unknown', title: '', insight: '', reasoning: '', patternName: '', affectedTypes: [] },
      typeProfiles: [],
      capabilities: { totalDomains: 0, totalNodes: 0, totalActions: 0, domains: [] },
      workflow: { steps: [], fullyAutomatable: false },
      narrative: { identity: '', state: '', topology: '', intelligence: '' },
    };
  }

  const row = evalResult[0];
  const lensResult = await neo4jQuery<any>(
    `MATCH (e:Evaluation {id: $evalId})-[:GENERATED_BY]->(l:Lens)
     RETURN l.canvasId AS canvasId`,
    { evalId },
    'READ',
  );

  const canvasId = lensResult[0]?.canvasId;
  let intel: any = null;
  if (canvasId) {
    try {
      intel = await buildLiveContext(userId, canvasId);
    } catch {}
  }

  const evaluation = {
    id: evalId,
    level: row.level || 'type',
    title: row.title || '',
    insight: row.insight || '',
    reasoning: row.reasoning || '',
    patternName: row.patternName || '',
    affectedTypes: intel ? extractAffectedTypes(
      { ...row, suggestedActions: [] }, intel,
    ) : row.focusTypes || [],
  };

  const typeProfiles = evaluation.affectedTypes.map((name: string) =>
    intel ? buildTypeProfile(name, intel) : emptyTypeProfile(name),
  );

  const capabilities = await resolveAllCapabilities();

  return {
    evaluation,
    typeProfiles,
    capabilities,
    workflow: { steps: [], fullyAutomatable: false },
    narrative: intel?.narrative || { identity: '', state: '', topology: '', intelligence: '' },
  };
}

// ============================================================================
// BUILD CONTEXT — Canvas-level (mind-aware)
// ============================================================================

/**
 * Build CiroContext for canvas-level chat.
 *
 * v5.0: Intent parameter removed. The synthetic evaluation's title and
 * reasoning are now derived from CiroMind.understanding.domainModel.
 *
 * If mind has a domainModel → that's the workspace title/goal.
 * If no mind → generic "Canvas data workspace".
 *
 * This function builds the world/situation/actions layers.
 */
export async function buildCanvasLevelContext(
  canvasId: string,
  userId: string,
  intel: any | null,
  _intent: any | null,  // DEPRECATED — kept for signature compat, ignored
  activeTypeName?: string | null,
  ciroMind?: CiroMind | null,
): Promise<CiroContext> {
  const typeProfiles: TypeProfile[] = [];

  if (intel?.types || intel?.scope?.types) {
    // ── Determine which types get deep vs shallow profiles ──
    const deepFocusSet = new Set<string>();
    const types = intel.types || intel.scope?.types || [];
    const allTypeNames = types.map((t: any) => t.name);

    // 1. UI focus always gets deep profile
    if (activeTypeName) {
      deepFocusSet.add(activeTypeName);
    }

    // 2. Mind-driven focus: types with high attention weight
    if (ciroMind) {
      const weights = ciroMind.attention.attentionWeights;
      for (const [name, weight] of Object.entries(weights)) {
        if (weight >= 0.4 && allTypeNames.includes(name)) {
          deepFocusSet.add(name);
        }
      }
      // Mind's primary entity always gets deep profile
      if (ciroMind.attention.primaryEntity &&
          allTypeNames.includes(ciroMind.attention.primaryEntity)) {
        deepFocusSet.add(ciroMind.attention.primaryEntity);
      }
    }

    // 3. If no mind and no focus, and few types: all get deep profiles
    if (deepFocusSet.size === 0 && allTypeNames.length <= 4) {
      for (const name of allTypeNames) deepFocusSet.add(name);
    }

    // 4. If still no deep focus, at least include focus-role types
    if (deepFocusSet.size === 0 && intel.scope?.types) {
      for (const t of intel.scope.types) {
        if (t.role === 'focus') deepFocusSet.add(t.name);
      }
    }

    // ── Build profiles ──
    for (const t of types) {
      if (deepFocusSet.has(t.name)) {
        typeProfiles.push(buildTypeProfile(t.name, intel));
      } else {
        typeProfiles.push(buildLightTypeProfile(t.name, intel));
      }
    }
  }

  const capabilities = await resolveAllCapabilities();

  // ── Derive title and reasoning from CiroMind, not intent ──
  const domainModel = ciroMind?.understanding?.domainModel || '';
  const entityCount = Object.keys(ciroMind?.understanding?.entitySemantics || {}).length;
  const patternCount = ciroMind?.understanding?.knownPatterns?.length || 0;

  const syntheticEvaluation = {
    id: `canvas-${canvasId}`,
    level: 'canvas',
    title: domainModel || 'Canvas data workspace',
    insight: intel?.narrative?.intelligence || 'Data loaded and ready for analysis.',
    reasoning: domainModel
      ? `Domain: ${domainModel}. ${entityCount} entities understood. ${patternCount} patterns detected.`
      : '',
    patternName: 'canvas_overview',
    affectedTypes: (intel?.types || intel?.scope?.types || []).map((t: any) => t.name),
  };

  return {
    evaluation: syntheticEvaluation,
    typeProfiles,
    capabilities,
    workflow: { steps: [], fullyAutomatable: false },
    narrative: {
      identity: intel?.narrative?.identity || '',
      state: intel?.narrative?.state || '',
      topology: intel?.narrative?.topology || '',
      intelligence: intel?.narrative?.intelligence || '',
      drift: intel?.narrative?.drift || undefined,
    },
  };
}

// ============================================================================
// RENDER CONTEXT FOR AI
// ============================================================================

/**
 * Render the CiroContext into a structured prompt string.
 *
 * THREE SECTIONS:
 *   <world>     — What entities exist, relationships, domain meaning
 *   <situation> — What's happening right now, risks, opportunities
 *   <available_actions> — What Ciro can DO
 *
 * Note: <ciro_mind> is NOT rendered here — it's prepended by route.ts
 * from renderMindForPrompt(). This keeps the rendering pipeline clean:
 *   route.ts: <ciro_mind> + renderContextForAI() → full prompt context
 */
export function renderContextForAI(ctx: CiroContext): string {
  const sections: string[] = [];

  // ── WORLD — What are we looking at? ──
  sections.push('<world>');
  sections.push(ctx.narrative.identity);
  if (ctx.narrative.topology) sections.push(ctx.narrative.topology);

  for (const tp of ctx.typeProfiles) {
    if (tp.synthesis) {
      sections.push(`${tp.name} (${tp.totalObjects.toLocaleString()} records): ${tp.synthesis}`);
    } else {
      sections.push(`${tp.name}: ${tp.totalObjects.toLocaleString()} records.`);
    }

    // Segments as meaningful real-world groups
    const nonEmptySegs = tp.segments.filter(s => s.count > 0);
    if (nonEmptySegs.length > 0) {
      const segParts = nonEmptySegs.map(s =>
        `${s.name} (${s.count.toLocaleString()}${s.criteria ? ` — ${s.criteria}` : ''})`
      );
      sections.push(`Groups within ${tp.name}: ${segParts.join(', ')}.`);
    }

    // Schema detail — only for deep profiles (those with columns)
    if (tp.schema.columns.length > 0) {
      const lowCompleteness = tp.schema.columns
        .filter(c => c.completeness < 0.7)
        .map(c => `${c.name} (${(c.completeness * 100).toFixed(0)}%)`)
        .slice(0, 5);
      if (lowCompleteness.length > 0) {
        sections.push(`${tp.name} fields with gaps: ${lowCompleteness.join(', ')}.`);
      }
    }

    // Connections
    const rels: string[] = [];
    for (const r of tp.relationships.outgoing) rels.push(`relates to ${r.target}`);
    for (const r of tp.relationships.incoming) rels.push(`connected from ${r.source}`);
    if (rels.length > 0) sections.push(`${tp.name} ${rels.join(', ')}.`);
  }
  sections.push('</world>');

  // ── SITUATION — What's happening right now? ──
  sections.push('<situation>');
  sections.push(ctx.narrative.state);
  if (ctx.narrative.drift && !ctx.narrative.drift.includes('stable')) {
    sections.push(ctx.narrative.drift);
  }
  if (ctx.narrative.intelligence) {
    sections.push(ctx.narrative.intelligence);
  }

  // Per-type anomalies — concrete, actionable
  for (const tp of ctx.typeProfiles) {
    if (tp.anomalies.length > 0) {
      const anomSummary = tp.anomalies
        .slice(0, 4)
        .map(a => `${a.description || a.type} (${a.severity})`)
        .join('; ');
      sections.push(`${tp.name} issues: ${anomSummary}.`);
    }
  }

  // Current evaluation context (if fresh insight exists)
  if (ctx.evaluation.insight && ctx.evaluation.insight !== 'Data loaded and ready for analysis.') {
    sections.push(ctx.evaluation.insight);
  }
  sections.push('</situation>');

  // ── ACTIONS — What can Ciro DO? ──
  sections.push('<available_actions>');
  sections.push(`You have workspace tools to act on this data directly:`);
  sections.push(`ANALYZE: distributions, trends, correlations, audits, relationship maps — understand what the data is telling you.`);
  sections.push(`TRANSFORM: deduplicate, normalize, derive new information, merge entities, fill gaps — improve the data.`);
  sections.push(`REASON: explain patterns with AI, predict outcomes, classify records — extract meaning.`);
  sections.push(`CREATE: reports (Word/PDF), summaries, communications, monitoring alerts — produce deliverables.`);
  sections.push(`AUTOMATE: build workflows connecting databases, APIs, Slack, email — make it run on its own.`);
  if (ctx.capabilities.totalNodes > 0) {
    sections.push(`Plus ${ctx.capabilities.totalNodes} integration connectors available.`);
  }
  sections.push('</available_actions>');

  // ── Current workflow (only if exists) ──
  if (ctx.workflow.steps.length > 0) {
    sections.push('<current_workflow>');
    for (const step of ctx.workflow.steps) {
      sections.push(`Step ${step.index + 1}: ${step.description}`);
    }
    sections.push('</current_workflow>');
  }

  return sections.join('\n');
}

// ============================================================================
// INTERNAL: Type Profile Builders
// ============================================================================

/**
 * Build a DEEP profile for a type: full schema, anomalies, segments, rels.
 * Used for types Ciro is focused on (high attention weight or UI focus).
 *
 * NOTE: `intel` is typed as `any` because CanvasIntelligence may nest data
 * under `scope` or at the top level depending on the version. The defensive
 * fallback pattern (`intel.X || intel.scope?.X`) handles both shapes.
 */
function buildTypeProfile(
  typeName: string,
  intel: any,
): TypeProfile {
  const types = intel.types || intel.scope?.types || [];
  const type = types.find((t: any) => t.name === typeName);
  const properties = (intel.properties || intel.scope?.properties || [])
    .filter((p: any) => p.parentTypeName === typeName);
  const anomalies = (intel.anomalies || intel.scope?.anomalies || [])
    .filter((a: any) => a.parentTypeName === typeName);
  const segments = (intel.segments || intel.scope?.segments || [])
    .filter((s: any) => s.parentTypeName === typeName);

  const linkPatterns = intel.linkPatterns || intel.scope?.linkPatterns || [];
  const relationships = intel.relationships || intel.scope?.relationships || [];

  const outgoing = linkPatterns
    .filter((lp: any) => lp.sourceName === typeName)
    .map((lp: any) => ({ target: lp.targetName, type: lp.linkType, coverage: lp.coverage }));

  const incoming = linkPatterns
    .filter((lp: any) => lp.targetName === typeName)
    .map((lp: any) => ({ source: lp.sourceName, type: lp.linkType, coverage: lp.coverage }));

  for (const r of relationships) {
    if (r.sourceName === typeName && !outgoing.find((o: any) => o.target === r.targetName && o.type === r.type)) {
      outgoing.push({ target: r.targetName, type: r.type, coverage: 1 });
    }
    if (r.targetName === typeName && !incoming.find((i: any) => i.source === r.sourceName && i.type === r.type)) {
      incoming.push({ source: r.sourceName, type: r.type, coverage: 1 });
    }
  }

  return {
    name: typeName,
    role: type?.role || 'context',
    totalObjects: type?.totalObjects || 0,
    synthesis: type?.synthesis || '',
    schema: {
      primaryKey: type?.schemaDigest?.primaryKey || null,
      foreignKeys: type?.schemaDigest?.foreignKeys || [],
      columns: properties.map((p: any) => ({
        name: p.name,
        type: p.dataType,
        role: p.role,
        completeness: p.completeness,
      })),
    },
    anomalies: anomalies.map((a: any) => ({
      type: a.anomalyType,
      severity: a.severity,
      description: a.description,
      metric: a.metric,
      expected: a.expected,
      actual: a.actual,
    })),
    segments: segments.map((s: any) => ({
      name: s.name,
      count: s.memberCount,
      percentage: s.percentage,
      criteria: s.criteria,
    })),
    relationships: { outgoing, incoming },
  };
}

/**
 * Build a LIGHT profile for a type: totals, synthesis, anomaly count, rels.
 * NO columns, NO full anomaly details, NO segment details.
 * Used for types Ciro is peripherally aware of (low attention weight).
 *
 * NOTE: `intel` is typed as `any` — see buildTypeProfile note.
 */
function buildLightTypeProfile(
  typeName: string,
  intel: any,
): TypeProfile {
  const types = intel.types || intel.scope?.types || [];
  const type = types.find((t: any) => t.name === typeName);
  const allAnomalies = intel.anomalies || intel.scope?.anomalies || [];
  const allSegments = intel.segments || intel.scope?.segments || [];

  const anomalyCount = allAnomalies.filter((a: any) => a.parentTypeName === typeName).length;
  const segmentCount = allSegments.filter((s: any) => s.parentTypeName === typeName).length;

  // Only high-severity anomalies for light profiles
  const criticalAnomalies = allAnomalies
    .filter((a: any) => a.parentTypeName === typeName && (a.severity === 'critical' || a.severity === 'high'))
    .slice(0, 2);

  const linkPatterns = intel.linkPatterns || intel.scope?.linkPatterns || [];
  const relationships = intel.relationships || intel.scope?.relationships || [];

  const outgoing = linkPatterns
    .filter((lp: any) => lp.sourceName === typeName)
    .map((lp: any) => ({ target: lp.targetName, type: lp.linkType, coverage: lp.coverage }));

  const incoming = linkPatterns
    .filter((lp: any) => lp.targetName === typeName)
    .map((lp: any) => ({ source: lp.sourceName, type: lp.linkType, coverage: lp.coverage }));

  for (const r of relationships) {
    if (r.sourceName === typeName && !outgoing.find((o: any) => o.target === r.targetName)) {
      outgoing.push({ target: r.targetName, type: r.type, coverage: 1 });
    }
    if (r.targetName === typeName && !incoming.find((i: any) => i.source === r.sourceName)) {
      incoming.push({ source: r.sourceName, type: r.type, coverage: 1 });
    }
  }

  return {
    name: typeName,
    role: type?.role || 'context',
    totalObjects: type?.totalObjects || 0,
    synthesis: type?.synthesis
      ? `${type.synthesis} (${anomalyCount} anomalies, ${segmentCount} segments)`
      : `${anomalyCount} anomalies, ${segmentCount} segments.`,
    schema: {
      primaryKey: type?.schemaDigest?.primaryKey || null,
      foreignKeys: [],
      columns: [], // No columns for light profiles
    },
    anomalies: criticalAnomalies.map((a: any) => ({
      type: a.anomalyType,
      severity: a.severity,
      description: a.description,
      metric: a.metric,
      expected: a.expected,
      actual: a.actual,
    })),
    segments: [], // No segment details for light profiles
    relationships: { outgoing, incoming },
  };
}

// ============================================================================
// INTERNAL: Affected Type Extraction
// ============================================================================

function extractAffectedTypes(
  evaluation: { patternName: string; title: string; insight: string; suggestedActions: any[] },
  intel: any,
): string[] {
  const names = new Set<string>();

  const parts = evaluation.patternName.split('__');
  if (parts.length > 1 && parts[1] !== 'global') {
    names.add(parts[1]);
  }

  const types = intel.types || intel.scope?.types || [];
  for (const t of types) {
    if (evaluation.title.includes(t.name) || evaluation.insight.includes(t.name)) {
      names.add(t.name);
    }
  }

  if (names.size === 0) {
    for (const t of types) names.add(t.name);
  }

  return Array.from(names);
}

// ============================================================================
// INTERNAL: Capability Resolution
// ============================================================================

async function resolveAllCapabilities(): Promise<CapabilityManifest> {
  const { neo4jQuery } = await import('@/lib/db/neo4j');

  const results = await neo4jQuery<any>(`
    MATCH (cd:CapabilityDomain)
    OPTIONAL MATCH (cd)-[:HAS_NODE]->(nc:NodeCapability)
    OPTIONAL MATCH (nc)-[:HAS_ACTION]->(na:NodeAction)
    RETURN
      cd.name AS domainName,
      cd.intent AS domainIntent,
      nc.name AS nodeName,
      nc.displayName AS nodeDisplayName,
      nc.description AS nodeDescription,
      nc.isInSuite AS isInSuite,
      na.actionId AS actionId,
      na.displayName AS actionDisplayName,
      na.intent AS actionIntent,
      na.sideEffect AS sideEffect,
      na.complexity AS complexity
    ORDER BY cd.name, nc.name, na.complexity
  `, {}, 'READ');

  const domainMap = new Map<string, DomainCapability>();

  for (const row of results) {
    if (!row.domainName) continue;

    if (!domainMap.has(row.domainName)) {
      domainMap.set(row.domainName, {
        name: row.domainName,
        intent: row.domainIntent || '',
        nodes: [],
      });
    }
    const domain = domainMap.get(row.domainName)!;

    if (!row.nodeName) continue;

    let node = domain.nodes.find(n => n.name === row.nodeName);
    if (!node) {
      node = {
        name: row.nodeName,
        displayName: row.nodeDisplayName || row.nodeName,
        description: row.nodeDescription || '',
        isInSuite: row.isInSuite === true,
        actions: [],
      };
      domain.nodes.push(node);
    }

    if (!row.actionId) continue;
    if (!node.actions.find(a => a.actionId === row.actionId)) {
      node.actions.push({
        actionId: row.actionId,
        displayName: row.actionDisplayName || '',
        intent: row.actionIntent || '',
        sideEffect: row.sideEffect || 'mixed',
        complexity: row.complexity || 3,
      });
    }
  }

  const domains = Array.from(domainMap.values());
  let totalNodes = 0;
  let totalActions = 0;
  for (const d of domains) {
    totalNodes += d.nodes.length;
    for (const n of d.nodes) totalActions += n.actions.length;
  }

  return { totalDomains: domains.length, totalNodes, totalActions, domains };
}

// ============================================================================
// HELPERS
// ============================================================================

function emptyTypeProfile(name: string): TypeProfile {
  return {
    name,
    role: 'context',
    totalObjects: 0,
    synthesis: '',
    schema: { primaryKey: null, foreignKeys: [], columns: [] },
    anomalies: [],
    segments: [],
    relationships: { outgoing: [], incoming: [] },
  };
}