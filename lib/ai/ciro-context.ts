// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-context.ts — Ciro's Eyes
//
// Builds the complete context that Ciro needs to understand:
//   1. What evaluation are we discussing?
//   2. What types/data are affected? (full schema, anomalies, etc.)
//   3. What capabilities does the platform have?
//   4. What is the current workflow draft?
//
// This is NOT a prompt — it's structured context that the agent
// layer formats differently for Gemini (conversation) vs Claude
// (workflow editing).
// ═══════════════════════════════════════════════════════════════════

import type {
  CanvasIntelligence,
  TypeIntelligence,
  AnomalyProfile,
  PropertyProfile,
  SegmentProfile,
  LinkPatternProfile,
} from '@/lib/neo4j/canvas-intelligence';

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

  /** ALL available capabilities — organized by domain */
  capabilities: CapabilityManifest;

  /** Current workflow draft */
  workflow: {
    steps: WorkflowStepContext[];
    fullyAutomatable: boolean;
  };

  /** Canvas narrative — domain understanding */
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
  /** Total counts */
  totalDomains: number;
  totalNodes: number;
  totalActions: number;

  /** All domains with their tools */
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
// BUILD CONTEXT
// ============================================================================

/**
 * Build the complete context Ciro needs.
 *
 * @param evaluation — The evaluation from Neo4j
 * @param intel — Live canvas intelligence
 * @param currentWorkflow — The workflow draft from the frontend
 */
export async function buildCiroContext(
  evaluation: {
    id: string;
    level: string;
    title: string;
    insight: string;
    reasoning: string;
    patternName: string;
    suggestedActions: any[];
  },
  intel: CanvasIntelligence,
  currentWorkflow: { steps: WorkflowStepContext[]; fullyAutomatable: boolean },
): Promise<CiroContext> {
  // 1. Identify affected types from evaluation
  const affectedTypes = extractAffectedTypes(evaluation, intel);

  // 2. Build deep profiles for affected types
  const typeProfiles = affectedTypes.map(typeName =>
    buildTypeProfile(typeName, intel)
  );

  // 3. Resolve ALL capabilities
  const capabilities = await resolveAllCapabilities();

  return {
    evaluation: {
      id: evaluation.id,
      level: evaluation.level,
      title: evaluation.title,
      insight: evaluation.insight,
      reasoning: evaluation.reasoning || '',
      patternName: evaluation.patternName,
      affectedTypes,
    },
    typeProfiles,
    capabilities,
    workflow: currentWorkflow,
    narrative: {
      identity: intel.narrative.identity,
      state: intel.narrative.state,
      topology: intel.narrative.topology,
      intelligence: intel.narrative.intelligence,
      drift: (intel.narrative as any).drift || undefined,
    },
  };
}

// ============================================================================
// CANVAS-LEVEL CONTEXT — For the main Ciro chat (no evaluation needed)
// ============================================================================

/**
 * Build a CiroContext for the canvas-level chat.
 * Unlike buildCiroContext, this doesn't require an evaluation.
 * It uses the full organism state + intent to create a rich context.
 */
export async function buildCanvasLevelContext(
  canvasId: string,
  userId: string,
  intel: any | null,
  intent: any | null,
  activeTypeName?: string | null,
): Promise<CiroContext> {
  // Build type profiles from ALL types (or focused type)
  const typeProfiles: TypeProfile[] = [];
  if (intel?.types) {
    for (const t of intel.types) {
      if (activeTypeName && t.name !== activeTypeName && intel.types.length > 3) {
        // If focused and many types, only include the focused one + summaries
        continue;
      }
      typeProfiles.push(buildTypeProfile(t.name, intel));
    }
  }

  // Resolve capabilities
  const capabilities = await resolveAllCapabilities();

  // Build a synthetic evaluation from the canvas state
  const syntheticEvaluation = {
    id: `canvas-${canvasId}`,
    level: 'canvas',
    title: intent?.primaryGoal || 'Canvas data workspace',
    insight: intel?.narrative?.intelligence || 'Data loaded and ready for analysis.',
    reasoning: intent
      ? `User's goal: ${intent.primaryGoal}. Domain: ${intent.domainContext || 'not specified'}. Confidence: ${Math.round((intent.confidenceLevel || 0) * 100)}%.`
      : '',
    patternName: 'canvas_overview',
    affectedTypes: intel?.types?.map((t: any) => t.name) || [],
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
 * THREE SECTIONS — each answers a different question:
 *   <world>     — What entities exist, how they relate, what's their domain meaning
 *   <situation> — What's happening right now, risks, opportunities, events
 *   <actions>   — What Ciro can DO about it — tools, transformations, generators
 *
 * NO schema language leaks through here. Everything is in domain terms.
 */
export function renderContextForAI(ctx: CiroContext): string {
  const sections: string[] = [];

  // ── WORLD — What are we looking at? ──
  sections.push('<world>');
  sections.push(ctx.narrative.identity);
  if (ctx.narrative.topology) sections.push(ctx.narrative.topology);

  // Entity descriptions — synthesis is AI-generated domain language (the gold)
  for (const tp of ctx.typeProfiles) {
    if (tp.synthesis) {
      sections.push(`${tp.name} (${tp.totalObjects.toLocaleString()} records): ${tp.synthesis}`);
    } else {
      sections.push(`${tp.name}: ${tp.totalObjects.toLocaleString()} records.`);
    }

    // Segments as meaningful real-world groups (skip empty ones)
    const nonEmptySegs = tp.segments.filter(s => s.count > 0);
    if (nonEmptySegs.length > 0) {
      const segParts = nonEmptySegs.map(s =>
        `${s.name} (${s.count.toLocaleString()}${s.criteria ? ` — ${s.criteria}` : ''})`
      );
      sections.push(`Groups within ${tp.name}: ${segParts.join(', ')}.`);
    }

    // Connections as real-world relationships
    const rels: string[] = [];
    for (const r of tp.relationships.outgoing) rels.push(`relates to ${r.target}`);
    for (const r of tp.relationships.incoming) rels.push(`connected from ${r.source}`);
    if (rels.length > 0) sections.push(`${tp.name} ${rels.join(', ')}.`);
  }
  sections.push('</world>');

  // ── SITUATION — What's happening right now? ──
  // narrative.state has translated risks via translateAnomaly()
  // narrative.intelligence has population dynamics + improvement opportunities (no synthesis)
  sections.push('<situation>');
  sections.push(ctx.narrative.state);
  if (ctx.narrative.drift && !ctx.narrative.drift.includes('stable')) {
    sections.push(ctx.narrative.drift);
  }
  if (ctx.narrative.intelligence) {
    sections.push(ctx.narrative.intelligence);
  }

  // Current evaluation context (if any — adds fresh per-request insight)
  if (ctx.evaluation.insight && ctx.evaluation.insight !== 'Data loaded and ready for analysis.') {
    sections.push(ctx.evaluation.insight);
  }
  sections.push('</situation>');

  // ── ACTIONS — What can Ciro DO about all this? ──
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
// INTERNAL HELPERS
// ============================================================================

/** Extract type names affected by this evaluation */
function extractAffectedTypes(
  evaluation: { patternName: string; title: string; insight: string; suggestedActions: any[] },
  intel: CanvasIntelligence,
): string[] {
  const names = new Set<string>();

  // Parse from pattern name: "health_critical__Technology" → "Technology"
  const parts = evaluation.patternName.split('__');
  if (parts.length > 1 && parts[1] !== 'global') {
    names.add(parts[1]);
  }

  // Also check if type names appear in title/insight
  for (const t of intel.scope.types) {
    if (
      evaluation.title.includes(t.name) ||
      evaluation.insight.includes(t.name)
    ) {
      names.add(t.name);
    }
  }

  // If still empty, include all types
  if (names.size === 0) {
    for (const t of intel.scope.types) {
      names.add(t.name);
    }
  }

  return Array.from(names);
}

/** Build a deep profile for a single type */
function buildTypeProfile(
  typeName: string,
  intel: CanvasIntelligence,
): TypeProfile {
  const type = intel.scope.types.find(t => t.name === typeName);

  // Properties for this type
  const properties = intel.scope.properties.filter(p => p.parentTypeName === typeName);

  // Anomalies for this type
  const anomalies = intel.scope.anomalies.filter(a => a.parentTypeName === typeName);

  // Segments for this type
  const segments = intel.scope.segments.filter(s => s.parentTypeName === typeName);

  // Link patterns for this type
  const outgoing = intel.scope.linkPatterns
    .filter(lp => lp.sourceName === typeName)
    .map(lp => ({ target: lp.targetName, type: lp.linkType, coverage: lp.coverage }));

  const incoming = intel.scope.linkPatterns
    .filter(lp => lp.targetName === typeName)
    .map(lp => ({ source: lp.sourceName, type: lp.linkType, coverage: lp.coverage }));

  // Also add relationship edges
  for (const r of intel.scope.relationships) {
    if (r.sourceName === typeName && !outgoing.find(o => o.target === r.targetName && o.type === r.type)) {
      outgoing.push({ target: r.targetName, type: r.type, coverage: 1 });
    }
    if (r.targetName === typeName && !incoming.find(i => i.source === r.sourceName && i.type === r.type)) {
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
      columns: properties.map(p => ({
        name: p.name,
        type: p.dataType,
        role: p.role,
        completeness: p.completeness,
      })),
    },
    anomalies: anomalies.map(a => ({
      type: a.anomalyType,
      severity: a.severity,
      description: a.description,
      metric: a.metric,
      expected: a.expected,
      actual: a.actual,
    })),
    segments: segments.map(s => ({
      name: s.name,
      count: s.memberCount,
      percentage: s.percentage,
      criteria: s.criteria,
    })),
    relationships: { outgoing, incoming },
  };
}

/** Resolve ALL capabilities from Neo4j — the full manifest */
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

  // Organize into domain → node → action tree
  const domainMap = new Map<string, DomainCapability>();

  for (const row of results) {
    if (!row.domainName) continue;

    // Ensure domain exists
    if (!domainMap.has(row.domainName)) {
      domainMap.set(row.domainName, {
        name: row.domainName,
        intent: row.domainIntent || '',
        nodes: [],
      });
    }
    const domain = domainMap.get(row.domainName)!;

    if (!row.nodeName) continue;

    // Ensure node exists in domain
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

    // Add action if not duplicate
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

  return {
    totalDomains: domains.length,
    totalNodes,
    totalActions,
    domains,
  };
}