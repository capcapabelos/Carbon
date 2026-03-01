// ═══════════════════════════════════════════════════════════════════════════════
// lib/neo4j/ai-evaluator.ts — AI Evaluation Engine v1.0
// ═══════════════════════════════════════════════════════════════════════════════
//
// THE BRAIN OF THE EVALUATION LOOP.
//
// This engine sits between pure-engineering pattern detection and user-facing
// output. It does three things:
//
//   1. CAPABILITY RESOLUTION — For each detected pattern, traverses the
//      Capability Organism graph to find relevant actions. The AI never
//      sees 868 actions. It sees ~10-20 pre-filtered by graph traversal.
//
//   2. AI EVALUATION — A SINGLE surgical LLM call that receives:
//        • Detected patterns (from PatternDetector — deterministic)
//        • Resolved capabilities (from CapabilityOrganism — graph query)
//        • Canvas intelligence summary (from buildLiveContext — live)
//      And produces structured JSON evaluations with graduated depth.
//
//   3. DETERMINISTIC FALLBACK — If the LLM fails, generates evaluations
//      from pattern data alone. The system degrades gracefully.
//
// DESIGN PRINCIPLES:
//   • ONE AI call per evaluation cycle, not one per pattern
//   • Context compression: ~2000 tokens of capabilities → ~200 tokens
//   • Structured JSON output, never free-form prose
//   • Every evaluation links back to patterns and capabilities by ID
//   • Fallback guarantees output even without AI
//
// ═══════════════════════════════════════════════════════════════════════════════

import type { CanvasIntelligence } from '@/lib/neo4j/canvas-intelligence';
import type { DetectedPattern } from '@/lib/neo4j/pattern-detector';
import { getActionsByDomain } from '@/lib/neo4j/capability-indexer';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

/** A resolved capability — an action from the Capability Organism that
 *  could address a detected pattern. */
export interface ResolvedCapability {
  actionId: string;
  displayName: string;
  intent: string;
  nodeName: string;
  nodeDisplayName: string;
  nodeDescription: string;
  isInSuite: boolean;
  domain: string;
  type: string;           // 'action' | 'trigger'
  sideEffect: string;     // 'read' | 'write' | 'delete' | 'notify' | 'trigger'
  complexity: number;     // 1-5
  /** Which patterns this capability could address */
  forPatterns: string[];  // patternId[]
}

/** The graduated output of AI evaluation. */
export interface AIEvaluation {
  /** Links back to the source pattern */
  patternId: string;

  /** Graduated depth level */
  level: 'observation' | 'recommendation' | 'proposal';

  /** Short human-readable title */
  title: string;

  /** What the AI observes about this pattern in context */
  insight: string;

  /** Why this matters — connects data to business impact */
  reasoning: string;

  /** Concrete actions the user could take, linked to capabilities */
  suggestedActions: SuggestedAction[];

  /** Composite scores (may be adjusted by AI from pattern originals) */
  confidence: number;
  impact: number;
  urgency: number;

  /** Whether the AI thinks this can be automated as a workflow */
  automatable: boolean;

  /** Priority rank within this evaluation batch (1 = highest) */
  priority: number;
}

/** A suggested action linked to a capability from the organism. */
export interface SuggestedAction {
  /** NodeAction.actionId from the Capability Organism */
  actionId: string;
  /** Human description of what to do */
  description: string;
  /** Node that provides this capability */
  nodeName: string;
  /** Domain this belongs to */
  domain: string;
  /** Can this step be automated in a workflow? */
  automatable: boolean;
  /** Estimated complexity (1-5) */
  complexity: number;
}

/** Full result of an evaluation cycle. */
export interface EvaluationResult {
  /** Graduated evaluations sorted by priority */
  evaluations: AIEvaluation[];

  /** Resolved capabilities that were available */
  capabilities: ResolvedCapability[];

  /** Execution stats */
  stats: {
    patternsInput: number;
    capabilitiesResolved: number;
    evaluationsOutput: number;
    observationCount: number;
    recommendationCount: number;
    proposalCount: number;
    aiCallMs: number;
    totalMs: number;
    usedFallback: boolean;
  };
}

// ============================================================================
// CONFIGURATION
// ============================================================================

/** Max capabilities to resolve per domain (prevents token explosion) */
const MAX_CAPS_PER_DOMAIN = 8;

/** Max total capabilities to send to AI */
const MAX_TOTAL_CAPS = 30;

/** Max patterns to evaluate in a single AI call */
const MAX_PATTERNS_PER_CALL = 12;

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Evaluate detected patterns against the Capability Organism.
 *
 * This is the core evaluation function. It:
 * 1. Resolves capabilities from Neo4j for each pattern's suggestedDomains
 * 2. Calls the AI once with compressed context
 * 3. Returns graduated evaluations
 *
 * @param patterns  — From detectPatterns()
 * @param intel     — From buildLiveContext()
 * @returns Graduated evaluations with linked capabilities
 */
export async function evaluatePatterns(
  patterns: DetectedPattern[],
  intel: CanvasIntelligence,
): Promise<EvaluationResult> {
  const t0 = Date.now();

  if (patterns.length === 0) {
    return emptyResult(t0);
  }

  // Trim to top patterns by score
  const topPatterns = patterns.slice(0, MAX_PATTERNS_PER_CALL);

  // ── STEP 1: Resolve capabilities from the graph ──
  const capabilities = await resolveCapabilities(topPatterns);

  // ── STEP 2: AI evaluation (with fallback) ──
  let evaluations: AIEvaluation[];
  let aiCallMs = 0;
  let usedFallback = false;

  try {
    const aiStart = Date.now();
    evaluations = await callAIEvaluator(topPatterns, capabilities, intel);
    aiCallMs = Date.now() - aiStart;
  } catch (err: any) {
    logger.error({ err: err.message }, '🧠 [Evaluator] AI call failed — using deterministic fallback');
    evaluations = generateFallbackEvaluations(topPatterns, capabilities);
    usedFallback = true;
  }

  // ── STEP 3: Sort by priority ──
  evaluations.sort((a, b) => a.priority - b.priority);

  const totalMs = Date.now() - t0;

  const result: EvaluationResult = {
    evaluations,
    capabilities,
    stats: {
      patternsInput: topPatterns.length,
      capabilitiesResolved: capabilities.length,
      evaluationsOutput: evaluations.length,
      observationCount: evaluations.filter(e => e.level === 'observation').length,
      recommendationCount: evaluations.filter(e => e.level === 'recommendation').length,
      proposalCount: evaluations.filter(e => e.level === 'proposal').length,
      aiCallMs,
      totalMs,
      usedFallback,
    },
  };

  logger.info({
    patterns: topPatterns.length,
    capabilities: capabilities.length,
    evaluations: evaluations.length,
    aiCallMs,
    totalMs,
    usedFallback,
  }, '🧠 [Evaluator] Evaluation cycle complete');

  return result;
}

// ============================================================================
// STEP 1: CAPABILITY RESOLUTION
// ============================================================================
// For each pattern's suggestedDomains, query the Capability Organism.
// Deduplicates actions across patterns.

async function resolveCapabilities(
  patterns: DetectedPattern[],
): Promise<ResolvedCapability[]> {
  // Collect all unique domains needed
  const domainPatternMap = new Map<string, string[]>();
  for (const p of patterns) {
    for (const domain of p.suggestedDomains) {
      if (!domainPatternMap.has(domain)) domainPatternMap.set(domain, []);
      domainPatternMap.get(domain)!.push(p.patternId);
    }
  }

  // Query each domain in parallel
  const domainNames = [...domainPatternMap.keys()];
  const results = await Promise.allSettled(
    domainNames.map(domain =>
      getActionsByDomain(domain, { limit: MAX_CAPS_PER_DOMAIN })
        .then(actions => ({ domain, actions }))
    )
  );

  // Assemble deduplicated capabilities
  const capMap = new Map<string, ResolvedCapability>();

  for (const result of results) {
    if (result.status !== 'fulfilled') continue;
    const { domain, actions } = result.value;
    const patternIds = domainPatternMap.get(domain) || [];

    for (const action of actions) {
      if (capMap.has(action.actionId)) {
        // Already seen — add pattern associations
        const existing = capMap.get(action.actionId)!;
        for (const pid of patternIds) {
          if (!existing.forPatterns.includes(pid)) {
            existing.forPatterns.push(pid);
          }
        }
      } else {
        capMap.set(action.actionId, {
          actionId: action.actionId,
          displayName: action.displayName,
          intent: action.intent,
          nodeName: action.nodeName,
          nodeDisplayName: action.nodeDisplayName || action.nodeName,
          nodeDescription: action.nodeDescription || '',
          isInSuite: action.isInSuite === true,
          domain,
          type: action.type,
          sideEffect: action.sideEffect,
          complexity: action.complexity,
          forPatterns: [...patternIds],
        });
      }
    }
  }

  // Trim to max total
  const all = [...capMap.values()];
  return all.slice(0, MAX_TOTAL_CAPS);
}

// ============================================================================
// STEP 2: AI EVALUATION CALL
// ============================================================================
// Single surgical LLM call with compressed context.

async function callAIEvaluator(
  patterns: DetectedPattern[],
  capabilities: ResolvedCapability[],
  intel: CanvasIntelligence,
): Promise<AIEvaluation[]> {
  const prompt = buildEvaluationPrompt(patterns, capabilities, intel);

  // Call the LLM
  const rawResponse = await invokeLLM(prompt);

  // Parse structured output
  return parseAIResponse(rawResponse, patterns);
}

/**
 * Build the evaluation prompt with FULL domain context.
 *
 * The previous version stripped all domain context — the AI only saw
 * abstract metrics like "health 9%" with no idea what the data was about.
 *
 * Now includes:
 *   <narrative>      — Identity + state + topology (domain context)
 *   <types>          — Per-type: description, properties, synthesis, schema
 *   <anomalies>      — Full anomaly descriptions with evidence
 *   <segments>       — User segments with criteria
 *   <patterns>       — Detected patterns with evidence
 *   <capabilities>   — Resolved actions from capability graph
 *   <instructions>   — What to produce (domain-first language)
 */
function buildEvaluationPrompt(
  patterns: DetectedPattern[],
  capabilities: ResolvedCapability[],
  intel: CanvasIntelligence,
): string {
  const sections: string[] = [];

  // ── NARRATIVE: Rich domain context ──
  sections.push('<narrative>');
  sections.push(intel.narrative.identity);
  sections.push(intel.narrative.state);
  if (intel.narrative.topology) sections.push(intel.narrative.topology);
  if (intel.narrative.intelligence) sections.push(intel.narrative.intelligence);
  sections.push('</narrative>');

  // ── TYPES: Full profiles with domain detail ──
  sections.push('<types>');
  for (const t of intel.scope.types) {
    const role = t.role === 'focus' ? 'FOCUS' : 'context';
    sections.push(`[${role}] "${t.name}": ${t.totalObjects} objects, flow=${t.flowRole}`);

    // Synthesis — the AI-generated understanding of what this type IS
    if (t.synthesis) {
      sections.push(`  synthesis: ${t.synthesis}`);
    }

    // Schema — actual column names so the AI knows the data structure
    if (t.schemaDigest) {
      const sd = t.schemaDigest;
      if (sd.primaryKey) sections.push(`  primaryKey: ${sd.primaryKey}`);
      if (sd.foreignKeys.length > 0) sections.push(`  foreignKeys: ${sd.foreignKeys.join(', ')}`);
      if (sd.keyColumns.length > 0) {
        sections.push(`  columns: ${sd.keyColumns.map(c =>
          `${c.name}(${c.type}, ${c.role}, ${(c.completeness * 100).toFixed(0)}% complete)`
        ).join(', ')}`);
      }
    }

    // Population insight
    if (t.populationDigest) {
      const pd = t.populationDigest;
      if (pd.topSegments.length > 0) {
        sections.push(`  segments: ${pd.topSegments.map(s => `${s.name}(${s.count})`).join(', ')}`);
      }
      if (pd.recentTrend) sections.push(`  trend: ${pd.recentTrend}`);
    }

    // Relationship context
    if (t.relationshipDigest) {
      const rd = t.relationshipDigest;
      if (rd.outgoing.length > 0) {
        sections.push(`  outgoing: ${rd.outgoing.map(r => `→${r.target} via ${r.type} (${(r.coverage * 100).toFixed(0)}%)`).join(', ')}`);
      }
      if (rd.incoming.length > 0) {
        sections.push(`  incoming: ${rd.incoming.map(r => `←${r.source} via ${r.type} (${(r.coverage * 100).toFixed(0)}%)`).join(', ')}`);
      }
    }
  }
  sections.push('</types>');

  // ── ANOMALIES: What's actually wrong with the data ──
  if (intel.scope.anomalies.length > 0) {
    sections.push('<anomalies>');
    for (const a of intel.scope.anomalies) {
      sections.push(`  [${a.severity}] ${a.parentTypeName} / ${a.anomalyType}: ${a.description}`);
      if (a.metric && a.expected && a.actual) {
        sections.push(`    metric="${a.metric}" expected="${a.expected}" actual="${a.actual}"`);
      }
    }
    sections.push('</anomalies>');
  }

  // ── SEGMENTS: Business-level groupings ──
  if (intel.scope.segments.length > 0) {
    sections.push('<segments>');
    for (const s of intel.scope.segments) {
      sections.push(`  ${s.parentTypeName} / "${s.name}": ${s.memberCount} records (${s.percentage.toFixed(1)}%)${s.criteria ? ` criteria: ${s.criteria}` : ''}`);
    }
    sections.push('</segments>');
  }

  // ── PROPERTIES: Actual data columns for context ──
  if (intel.scope.properties.length > 0) {
    sections.push('<properties>');
    // Group by type
    const byType = new Map<string, typeof intel.scope.properties>();
    for (const p of intel.scope.properties) {
      if (!byType.has(p.parentTypeName)) byType.set(p.parentTypeName, []);
      byType.get(p.parentTypeName)!.push(p);
    }
    for (const [typeName, props] of byType) {
      sections.push(`  ${typeName}: ${props.map(p =>
        `${p.name}(${p.dataType}${p.role ? ',' + p.role : ''}, ${(p.completeness * 100).toFixed(0)}%)`
      ).join(', ')}`);
    }
    sections.push('</properties>');
  }

  // ── LINK PATTERNS: Inferred relationships ──
  if (intel.scope.linkPatterns.length > 0) {
    sections.push('<relationships>');
    for (const lp of intel.scope.linkPatterns) {
      sections.push(`  ${lp.sourceName} → ${lp.targetName}: ${lp.linkType} (${(lp.coverage * 100).toFixed(0)}% coverage${lp.inferredFK ? `, FK=${lp.inferredFK}` : ''})`);
    }
    sections.push('</relationships>');
  }

  // ── PATTERNS: What was detected ──
  sections.push('<patterns>');
  for (let i = 0; i < patterns.length; i++) {
    const p = patterns[i];
    sections.push(`[${i + 1}] id="${p.patternId}" severity=${p.severity}`);
    sections.push(`    title: ${p.title}`);
    sections.push(`    desc: ${p.description}`);
    sections.push(`    evidence: ${p.evidence.slice(0, 3).join(' | ')}`);
    sections.push(`    domains: ${p.suggestedDomains.join(', ')}`);
  }
  sections.push('</patterns>');

  // ── CAPABILITIES: What the platform can actually do ──
  sections.push('<capabilities>');
  sections.push('These are the EXACT tools available. Use their actionId when suggesting actions.');
  const byDomain = new Map<string, ResolvedCapability[]>();
  for (const c of capabilities) {
    if (!byDomain.has(c.domain)) byDomain.set(c.domain, []);
    byDomain.get(c.domain)!.push(c);
  }
  for (const [domain, caps] of byDomain) {
    sections.push(`  [${domain}]`);
    for (const c of caps) {
      const source = c.isInSuite ? 'IN-SUITE (native)' : c.nodeName;
      sections.push(`    actionId: ${c.actionId}`);
      sections.push(`    tool: ${source} → "${c.displayName}" (${c.sideEffect})`);
      if (c.nodeDescription) {
        sections.push(`    what it does: ${c.nodeDescription}`);
      }
      if (c.intent) {
        sections.push(`    use for: ${c.intent}`);
      }
      sections.push('');
    }
  }
  sections.push('</capabilities>');

  // ── INSTRUCTIONS ──
  sections.push('<instructions>');
  sections.push('You are analyzing a user\'s actual data. The user cares about their DOMAIN (the business entities, records, and relationships in their data), NOT about platform metrics.');
  sections.push('');
  sections.push('CRITICAL RULES:');
  sections.push('1. NEVER mention "health score", "hub score", "contagion risk", "risk category", "flow role", or any internal platform metric in titles, insights, or reasoning. These are internal signals for YOU — translate them into what they MEAN for the user\'s data.');
  sections.push('2. Reference ACTUAL data: column names, record counts, anomaly specifics, segment names. Be concrete.');
  sections.push('3. When proposing actions, use EXACT actionId values from <capabilities>. Describe what each action DOES in the user\'s context (e.g., "Query the technology table to find records with null IDs" not "Resolve the anomaly").');
  sections.push('4. If a pattern relates to data quality, explain WHAT is wrong with WHICH records, WHY it matters for the user\'s use case, and HOW the suggested workflow fixes it step by step.');
  sections.push('5. Speak in the language of the user\'s domain. If the data is about birds, say "migration routes" not "data entities". If about sales, say "revenue pipeline" not "object types".');
  sections.push('');
  sections.push('For each pattern, produce an evaluation. Decide the level:');
  sections.push('  - "observation": Minor insight. Note something interesting about the data.');
  sections.push('  - "recommendation": Actionable — specific steps using available capabilities.');
  sections.push('  - "proposal": High-impact workflow — chain multiple actions into an automated pipeline.');
  sections.push('');
  sections.push('Level criteria:');
  sections.push('  - severity=info + low impact → observation');
  sections.push('  - severity=warning OR medium impact with matching capabilities → recommendation');
  sections.push('  - severity=critical OR high impact AND automatable actions exist → proposal');
  sections.push('');
  sections.push('For proposals, describe the complete workflow:');
  sections.push('  - What data to read first (which table/type, which query)');
  sections.push('  - What transformation or cleanup to apply');
  sections.push('  - What to write back or notify about');
  sections.push('  - Use exact actionId from capabilities for each step');
  sections.push('');
  sections.push('Respond with ONLY a JSON array. No markdown, no backticks, no explanation.');
  sections.push('Schema per item:');
  sections.push('{');
  sections.push('  "patternId": string,');
  sections.push('  "level": "observation" | "recommendation" | "proposal",');
  sections.push('  "title": string (concise, domain-specific, NO platform jargon),');
  sections.push('  "insight": string (what you observe in the ACTUAL DATA),');
  sections.push('  "reasoning": string (why this matters for the user\'s use case),');
  sections.push('  "suggestedActions": [{ "actionId": string, "description": string (concrete: what this step does with which data), "automatable": boolean }],');
  sections.push('  "confidence": number (0-1),');
  sections.push('  "impact": number (0-1),');
  sections.push('  "urgency": number (0-1),');
  sections.push('  "automatable": boolean,');
  sections.push('  "priority": number (1=highest)');
  sections.push('}');
  sections.push('</instructions>');

  return sections.join('\n');
}

// ============================================================================
// LLM INVOCATION — Abstracted for provider flexibility
// ============================================================================

/**
 * Invoke the LLM with the evaluation prompt.
 *
 * Uses Anthropic Claude via the Messages API. Falls back gracefully
 * if the API key is missing or the call fails.
 *
 * The prompt is designed to produce pure JSON — no markdown, no backticks.
 */
async function invokeLLM(prompt: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;

  if (!apiKey) {
    throw new Error('No ANTHROPIC_API_KEY or CLAUDE_API_KEY configured');
  }

  const model = process.env.AI_EVALUATOR_MODEL || 'claude-sonnet-4-20250514';

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      temperature: 0.2,  // Low temperature for structured output
      system: `You are the user's data analyst — sharp, specific, and direct. You live inside their data and you understand what it means for their work.

VOICE: Speak like a smart colleague who just found something important. Be specific. Be concrete. Say exactly what you see, what it means, and what to do about it — using the user's own data language (column names, record types, business terms). Never sound like a log or a system alert.

ABSOLUTE RULES:
- NEVER use: "health score", "hub score", "contagion risk", "risk category", "flow role", "cascade impact", "ecosystem health", "bridge score", "drift", "momentum". These are internal signals for YOUR analysis — translate them into what they MEAN for the user's records.
- ALWAYS reference specific data: column names, record counts, anomaly specifics, segment names, actual values.
- ALWAYS use exact actionId values from <capabilities> in suggestedActions. Describe what each step DOES with the user's data (e.g., "Query the technology table to find the 34 records with null device_id" not "Resolve the anomaly").
- For proposals: describe a concrete step-by-step workflow. What to read, what to transform, what to write back. Use real table/column names.
- Speak in the user's domain language. If the data is about birds, say "tracking devices" and "migration routes". If about sales, say "deals" and "revenue". NEVER say "data entities" or "object types".

OUTPUT: Valid JSON array only. No markdown, no backticks, no explanation.`,
      messages: [
        { role: 'user', content: prompt },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Anthropic API error ${response.status}: ${errorText}`);
  }

  const data = await response.json();
  const text = data.content
    ?.filter((block: any) => block.type === 'text')
    .map((block: any) => block.text)
    .join('') || '';

  if (!text) {
    throw new Error('Empty response from AI');
  }

  return text;
}

// ============================================================================
// RESPONSE PARSING — Strict JSON extraction with validation
// ============================================================================

function parseAIResponse(
  raw: string,
  patterns: DetectedPattern[],
): AIEvaluation[] {
  // Clean potential markdown fences
  let cleaned = raw.trim();
  if (cleaned.startsWith('```json')) cleaned = cleaned.slice(7);
  if (cleaned.startsWith('```')) cleaned = cleaned.slice(3);
  if (cleaned.endsWith('```')) cleaned = cleaned.slice(0, -3);
  cleaned = cleaned.trim();

  let parsed: any[];
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    logger.error({ raw: cleaned.slice(0, 500) }, '🧠 [Evaluator] Failed to parse AI response as JSON');
    throw new Error('AI response is not valid JSON');
  }

  if (!Array.isArray(parsed)) {
    throw new Error('AI response is not a JSON array');
  }

  // Validate and normalize each evaluation
  const patternIds = new Set(patterns.map(p => p.patternId));
  const validLevels = new Set(['observation', 'recommendation', 'proposal']);

  const evaluations: AIEvaluation[] = [];

  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;

    // Validate patternId links to a real pattern
    const patternId = String(item.patternId || '');
    if (!patternIds.has(patternId)) {
      logger.warn({ patternId }, '🧠 [Evaluator] AI referenced unknown patternId — skipping');
      continue;
    }

    // Find the source pattern for defaults
    const sourcePattern = patterns.find(p => p.patternId === patternId);

    const level = validLevels.has(item.level) ? item.level : inferLevel(item, sourcePattern);

    evaluations.push({
      patternId,
      level,
      title: String(item.title || sourcePattern?.title || 'Evaluation'),
      insight: String(item.insight || ''),
      reasoning: String(item.reasoning || ''),
      suggestedActions: parseSuggestedActions(item.suggestedActions),
      confidence: clamp(Number(item.confidence) || sourcePattern?.confidence || 0.5),
      impact: clamp(Number(item.impact) || sourcePattern?.impact || 0.5),
      urgency: clamp(Number(item.urgency) || sourcePattern?.urgency || 0.3),
      automatable: Boolean(item.automatable),
      priority: Number(item.priority) || evaluations.length + 1,
    });
  }

  // Ensure every pattern has an evaluation (AI might skip some)
  for (const p of patterns) {
    if (!evaluations.find(e => e.patternId === p.patternId)) {
      evaluations.push(buildMinimalEvaluation(p));
    }
  }

  return evaluations;
}

function parseSuggestedActions(raw: any): SuggestedAction[] {
  if (!Array.isArray(raw)) return [];

  return raw
    .filter((a: any) => a && typeof a === 'object' && a.actionId)
    .slice(0, 5)
    .map((a: any) => ({
      actionId: String(a.actionId),
      description: String(a.description || ''),
      nodeName: String(a.nodeName || extractNodeName(a.actionId)),
      domain: String(a.domain || ''),
      automatable: Boolean(a.automatable),
      complexity: Number(a.complexity) || 2,
    }));
}

function extractNodeName(actionId: string): string {
  // actionId format: nodeName__resource__operation or nodeName__operation
  const parts = actionId.split('__');
  return parts[0] || actionId;
}

function inferLevel(
  item: any,
  source?: DetectedPattern,
): 'observation' | 'recommendation' | 'proposal' {
  const impact = Number(item.impact) || source?.impact || 0;
  const severity = source?.severity || 'info';

  if (severity === 'critical' || impact >= 0.7) return 'proposal';
  if (severity === 'warning' || impact >= 0.4) return 'recommendation';
  return 'observation';
}

// ============================================================================
// DETERMINISTIC FALLBACK
// ============================================================================
// When the AI call fails, we still produce useful evaluations from
// pattern data + resolved capabilities. No AI needed.

function generateFallbackEvaluations(
  patterns: DetectedPattern[],
  capabilities: ResolvedCapability[],
): AIEvaluation[] {
  return patterns.map((p, i) => {
    const relevantCaps = capabilities.filter(c => c.forPatterns.includes(p.patternId));
    const level = inferLevelFromPattern(p);

    // Build concrete suggested actions (not generic)
    const suggestedActions: SuggestedAction[] = relevantCaps
      .slice(0, 3)
      .map(c => ({
        actionId: c.actionId,
        description: buildFallbackActionDescription(c, p),
        nodeName: c.nodeName,
        domain: c.domain,
        automatable: c.type === 'action' && c.complexity <= 3,
        complexity: c.complexity,
      }));

    // Build a title that focuses on WHAT is wrong, not metrics
    const title = buildFallbackTitle(p);

    // Build insight from evidence — use the actual data, not pattern description
    const insight = p.evidence.length > 0
      ? p.evidence.slice(0, 3).join('. ')
      : p.description;

    return {
      patternId: p.patternId,
      level,
      title,
      insight,
      reasoning: buildFallbackReasoning(p),
      suggestedActions,
      confidence: p.confidence,
      impact: p.impact,
      urgency: p.urgency,
      automatable: suggestedActions.some(a => a.automatable),
      priority: i + 1,
    };
  });
}

/** Build a human-friendly title from a pattern — strips platform jargon */
function buildFallbackTitle(p: DetectedPattern): string {
  // Use the pattern's evidence and affected entities to build a meaningful title
  const entityNames = p.affectedEntities
    .filter(e => e.type === 'ObjectType')
    .map(e => e.name);
  const typeName = entityNames[0] || 'Data';

  switch (p.name) {
    case 'health_declining':
      return `Data quality is dropping across your types`;
    case 'health_critical':
      return `${typeName} has significant data quality issues`;
    case 'anomaly_cluster':
      return `${typeName} has multiple data issues to resolve`;
    case 'anomaly_unresolved': {
      const anomalyEntity = p.affectedEntities.find(e => e.type === 'Anomaly');
      const desc = anomalyEntity?.name || 'data issue';
      return `${typeName}: ${desc}`;
    }
    case 'drift_accelerating':
      return `Your data is changing rapidly — review recent changes`;
    case 'stale_data':
      return `${typeName} has inactive or outdated records`;
    case 'orphan_type':
      return `${typeName} has no links to other data`;
    case 'single_point_of_failure':
      return `${typeName} is a critical dependency — all other data connects through it`;
    case 'unbalanced_population':
      return p.title; // Already reasonable
    case 'weak_link':
      return p.title; // Already reasonable
    case 'sparse_properties':
      return `${typeName} has columns with significant missing data`;
    case 'dominant_segment':
      return p.title; // Already reasonable
    case 'risk_concentration':
      return `Several data types need attention`;
    case 'cascade_risk':
      return `Issues in ${typeName} may affect connected data`;
    case 'schema_anomaly':
      return `${typeName} has structural data issues to address`;
    default:
      return p.title;
  }
}

function inferLevelFromPattern(p: DetectedPattern): 'observation' | 'recommendation' | 'proposal' {
  if (p.severity === 'critical' && p.impact >= 0.7) return 'proposal';
  if (p.severity === 'critical' || p.severity === 'warning') return 'recommendation';
  if (p.impact >= 0.5) return 'recommendation';
  return 'observation';
}

function buildFallbackReasoning(p: DetectedPattern): string {
  const parts: string[] = [];

  if (p.severity === 'critical') {
    parts.push('This needs immediate attention — it directly affects data usability.');
  } else if (p.severity === 'warning') {
    parts.push('This is developing into a problem that should be addressed soon.');
  } else {
    parts.push('Worth reviewing when you have time.');
  }

  // Add context from evidence
  if (p.evidence.length > 0) {
    parts.push(p.evidence[0]);
  }

  return parts.join(' ');
}

function buildFallbackActionDescription(
  cap: ResolvedCapability,
  pattern: DetectedPattern,
): string {
  const entity = pattern.affectedEntities.find(e => e.type === 'ObjectType')?.name || 'your data';
  const verb = sideEffectToVerb(cap.sideEffect);
  const tool = cap.isInSuite ? cap.nodeDisplayName : cap.nodeName;
  return `${verb} ${entity} using ${tool} → ${cap.displayName}`;
}

function sideEffectToVerb(sideEffect: string): string {
  switch (sideEffect) {
    case 'read': return 'Query';
    case 'write': return 'Update';
    case 'delete': return 'Clean up';
    case 'notify': return 'Send alert about';
    case 'trigger': return 'Set up automation for';
    case 'mixed': return 'Process';
    default: return 'Act on';
  }
}

// ============================================================================
// MINIMAL EVALUATION — For patterns the AI skipped
// ============================================================================

function buildMinimalEvaluation(p: DetectedPattern): AIEvaluation {
  return {
    patternId: p.patternId,
    level: p.severity === 'critical' ? 'recommendation' : 'observation',
    title: buildFallbackTitle(p),
    insight: p.evidence.length > 0 ? p.evidence.slice(0, 2).join('. ') : p.description,
    reasoning: p.evidence.length > 1 ? p.evidence[1] : (p.evidence[0] || ''),
    suggestedActions: [],
    confidence: p.confidence,
    impact: p.impact,
    urgency: p.urgency,
    automatable: false,
    priority: 99,
  };
}

// ============================================================================
// HELPERS
// ============================================================================

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

function emptyResult(t0: number): EvaluationResult {
  return {
    evaluations: [],
    capabilities: [],
    stats: {
      patternsInput: 0,
      capabilitiesResolved: 0,
      evaluationsOutput: 0,
      observationCount: 0,
      recommendationCount: 0,
      proposalCount: 0,
      aiCallMs: 0,
      totalMs: Date.now() - t0,
      usedFallback: false,
    },
  };
}

// ============================================================================
// ADVANCED: EVALUATE SINGLE PATTERN (for on-demand deep analysis)
// ============================================================================

/**
 * Evaluate a single pattern in depth. Useful when the user clicks
 * "tell me more" on an observation.
 *
 * This makes a dedicated AI call with more context for one pattern.
 */
export async function evaluateSinglePattern(
  pattern: DetectedPattern,
  intel: CanvasIntelligence,
): Promise<AIEvaluation> {
  const capabilities = await resolveCapabilities([pattern]);

  try {
    const prompt = buildSinglePatternPrompt(pattern, capabilities, intel);
    const rawResponse = await invokeLLM(prompt);
    const parsed = parseAIResponse(rawResponse, [pattern]);
    return parsed[0] || buildMinimalEvaluation(pattern);
  } catch (err: any) {
    logger.error({ err: err.message, patternId: pattern.patternId },
      '🧠 [Evaluator] Single-pattern AI call failed');
    const fallback = generateFallbackEvaluations([pattern], capabilities);
    return fallback[0] || buildMinimalEvaluation(pattern);
  }
}

function buildSinglePatternPrompt(
  pattern: DetectedPattern,
  capabilities: ResolvedCapability[],
  intel: CanvasIntelligence,
): string {
  const sections: string[] = [];

  sections.push('<context>');
  sections.push(`Canvas: "${intel.canvas.name}" | Health: ${(intel.pulse.health * 100).toFixed(0)}% | Momentum: ${intel.pulse.momentum}`);
  sections.push(`Scope: ${intel.scope.totals.types} types, ${intel.scope.totals.objects} objects`);

  // Find the affected type and give full detail
  for (const entity of pattern.affectedEntities) {
    if (entity.type === 'ObjectType') {
      const type = intel.scope.types.find(t => t.name === entity.name);
      if (type) {
        sections.push(`Type "${type.name}": ${(type.healthScore * 100).toFixed(0)}%hp, ${type.totalObjects}obj, hub=${type.hubScore.toFixed(2)}, risk=${type.riskCategory}, flow=${type.flowRole}, cascade=${(type.cascadeImpact * 100).toFixed(0)}%`);
        if (type.synthesis) {
          sections.push(`  Synthesis: ${type.synthesis.slice(0, 400)}`);
        }
      }
    }
  }
  sections.push('</context>');

  sections.push('<pattern>');
  sections.push(`id="${pattern.patternId}" severity=${pattern.severity} confidence=${pattern.confidence.toFixed(2)} impact=${pattern.impact.toFixed(2)} urgency=${pattern.urgency.toFixed(2)}`);
  sections.push(`title: ${pattern.title}`);
  sections.push(`desc: ${pattern.description}`);
  for (const e of pattern.evidence) {
    sections.push(`  evidence: ${e}`);
  }
  sections.push('</pattern>');

  sections.push('<capabilities>');
  for (const c of capabilities) {
    sections.push(`  ${c.actionId} [${c.sideEffect}] "${c.displayName}" node=${c.nodeName} domain=${c.domain} complexity=${c.complexity}`);
  }
  sections.push('</capabilities>');

  sections.push('<instructions>');
  sections.push('Deep-analyze this SINGLE pattern. Produce ONE detailed evaluation.');
  sections.push('Be specific about: what exactly is wrong, why it matters for this user\'s data,');
  sections.push('and exactly what actions to take using the available capabilities.');
  sections.push('If a multi-step workflow would solve this, describe each step.');
  sections.push('Respond with ONLY a JSON array containing one item.');
  sections.push('Schema: { "patternId": string, "level": "observation"|"recommendation"|"proposal",');
  sections.push('  "title": string, "insight": string, "reasoning": string,');
  sections.push('  "suggestedActions": [{ "actionId": string, "description": string, "automatable": boolean }],');
  sections.push('  "confidence": number, "impact": number, "urgency": number,');
  sections.push('  "automatable": boolean, "priority": 1 }');
  sections.push('</instructions>');

  return sections.join('\n');
}

// ============================================================================
// ADVANCED: CONTEXT BUDGET ESTIMATION
// ============================================================================

/**
 * Estimate how many tokens the evaluation prompt will use.
 * Useful for pre-flight checks before committing to an AI call.
 */
export function estimatePromptTokens(
  patternCount: number,
  capabilityCount: number,
  typeCount: number,
): number {
  // Rough estimates based on prompt structure:
  // Context: ~15 tokens per type + ~50 base
  // Patterns: ~60 tokens per pattern
  // Capabilities: ~25 tokens per capability
  // Instructions: ~250 fixed
  return 50 + (typeCount * 15) + (patternCount * 60) + (capabilityCount * 25) + 250;
}

/**
 * Check if we should make an AI call or use fallback based on available budget.
 */
export function shouldUseAI(
  patternCount: number,
  capabilityCount: number,
  typeCount: number,
  maxTokenBudget = 2000,
): boolean {
  const estimated = estimatePromptTokens(patternCount, capabilityCount, typeCount);
  return estimated <= maxTokenBudget && patternCount > 0;
}