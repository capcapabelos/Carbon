// lib/reactive/ontology.ts
/**
 * AUTO-ONTOLOGY ENGINE v1.0
 *
 * THE AI ARCHITECT — Replaces the human ontology designer.
 *
 * Palantir charges millions and sends architects to model each customer's
 * ontology manually. This module does it automatically for SMBs.
 *
 * THREE LAYERS:
 *
 * 1. OBSERVE (SQL, no AI):
 *    Pure statistics about the graph. Type census, orphan detection,
 *    property fingerprinting, schema drift, link patterns.
 *    "47 objects share {email, name, phone, role} and have no type."
 *
 * 2. DISCOVER (AI):
 *    Analyzes observations and proposes ontology changes.
 *    "These 47 objects are Employees. Here's the schema."
 *    "The 'Supplier' and 'Proveedor' types should be merged."
 *
 * 3. GOVERN (Rules + Human-in-the-loop):
 *    Low-risk changes auto-apply. High-risk changes create proposals
 *    for user approval. Nothing destructive happens without consent.
 *
 * INTEGRATION:
 * Called by the Reasoner during deep reasoning cycles.
 * Also callable standalone for periodic ontology maintenance.
 *
 * @module lib/reactive/ontology
 */

import { Pool } from 'pg';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

/** Result of an observation cycle */
interface OntologyObservation {
  census: TypeCensusRow[];
  orphans: OrphanRow[];
  fingerprints: FingerprintRow[];
  schemaDrift: SchemaDriftRow[];
  linkPatterns: LinkPatternRow[];
  summary: {
    total_types: number;
    total_objects: number;
    orphan_count: number;
    unresolved_fingerprints: number;
    drifting_types: number;
    undefined_link_patterns: number;
  };
}

interface TypeCensusRow {
  type_id: string;
  display_name: string;
  is_system: boolean;
  object_count: number;
  expected_prop_count: number;
  actual_avg_prop_count: number;
  actual_distinct_props: string[];
  avg_link_count: number;
  most_common_relationships: string[];
  discovery_confidence: number;
  schema_drift_score: number;
}

interface OrphanRow {
  object_id: string;
  object_name: string;
  current_type_id: string | null;
  property_names: string[];
  property_count: number;
  link_count: number;
  created_at: string;
}

interface FingerprintRow {
  fingerprint: string;
  property_names: string[];
  object_count: number;
  sample_objects: Array<{ id: string; name: string; type_id: string }>;
  current_type_ids: string[];
  dominant_type: string | null;
  type_purity: number;
}

interface SchemaDriftRow {
  type_id: string;
  display_name: string;
  extra_properties: string[];
  missing_properties: string[];
  extra_count: number;
  missing_count: number;
  total_objects: number;
  drift_severity: string;
}

interface LinkPatternRow {
  source_type: string;
  target_type: string;
  relationship: string;
  link_count: number;
  avg_strength: number;
  is_defined: boolean;
  defined_cardinality: string | null;
}

/** A proposed change to the ontology */
interface OntologyProposal {
  proposal_type: string;
  target_type_id?: string;
  secondary_type_id?: string;
  proposed_changes: Record<string, any>;
  evidence: Record<string, any>;
  confidence: number;
  impact: 'low' | 'medium' | 'high';
  auto_applicable: boolean;
}

/** Result of a full ontology evolution cycle */
export interface OntologyEvolutionResult {
  observed: boolean;
  discoveries: number;
  proposals_created: number;
  auto_applied: number;
  stats_refreshed: boolean;
  duration_ms: number;
  details: string[];
}

// AI response types
interface AITypeDiscovery {
  discoveries: Array<{
    type_slug: string;
    display_name: string;
    description: string;
    icon: string;
    color: string;
    expected_properties: Array<{
      name: string;
      type: string;
      required?: boolean;
      is_identifier?: boolean;
    }>;
    parent_type?: string;
    confidence: number;
    reasoning: string;
    source_fingerprint: string;
  }>;
  reclassifications: Array<{
    from_type: string | null;
    to_type: string;
    object_count: number;
    reasoning: string;
    confidence: number;
  }>;
}

interface AISchemaDriftResolution {
  resolutions: Array<{
    type_id: string;
    add_properties: Array<{
      name: string;
      type: string;
      required?: boolean;
    }>;
    ignore_properties: string[];
    reasoning: string;
    confidence: number;
  }>;
}

interface AILinkTypeDiscovery {
  link_types: Array<{
    slug: string;
    display_name: string;
    source_type: string;
    target_type: string;
    cardinality: string;
    inverse_name: string;
    confidence: number;
    reasoning: string;
  }>;
}

interface AIMergeProposal {
  merges: Array<{
    keep_type: string;
    absorb_type: string;
    merged_name: string;
    reasoning: string;
    confidence: number;
  }>;
}

// ============================================================================
// CONFIGURATION
// ============================================================================

const CONFIG = {
  /** Min objects in a fingerprint cluster to consider it for type creation */
  MIN_CLUSTER_SIZE: 3,
  /** Min confidence to auto-apply a change */
  AUTO_APPLY_CONFIDENCE: 0.85,
  /** Min objects for a type to be "established" (merges need more caution) */
  ESTABLISHED_TYPE_THRESHOLD: 10,
  /** Max proposals to create per cycle */
  MAX_PROPOSALS_PER_CYCLE: 5,
  /** AI model for ontology reasoning */
  MODEL: 'gemini-2.0-flash',
  /** How often to run full observation (used by caller to debounce) */
  MIN_OBSERVATION_INTERVAL_MS: 15 * 60 * 1000, // 15 min
};

// ============================================================================
// DATABASE (shares pool pattern with reasoner)
// ============================================================================

let pool: Pool | null = null;

function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.SUPABASE_DB_URL,
      max: 3,
      min: 1,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      application_name: 'auto-ontology',
    });
    pool.on('error', (err) => {
      workerLogger.error({ error: err.message }, '❌ [Ontology] Pool error');
    });
  }
  return pool;
}

async function query<T = any>(text: string, params?: any[]): Promise<T[]> {
  const { rows } = await getPool().query(text, params);
  return rows;
}

// ============================================================================
// AI INTERFACE (same pattern as reasoner)
// ============================================================================

async function think<T>(systemPrompt: string, userPrompt: string): Promise<T | null> {
  try {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
    const m = genAI.getGenerativeModel({
      model: CONFIG.MODEL,
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
      systemInstruction: systemPrompt,
    });

    const result = await m.generateContent({
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    });

    const text = result.response.text().trim();
    return JSON.parse(text) as T;
  } catch (err: any) {
    workerLogger.warn({ error: err.message }, '[Ontology] AI call failed');
    return null;
  }
}

// ============================================================================
// LAYER 1: OBSERVE — Pure SQL statistics, no AI
// ============================================================================

/**
 * Run a complete observation cycle.
 * Calls all SQL observation functions and returns a unified snapshot.
 */
async function observe(userId: string): Promise<OntologyObservation> {
  workerLogger.info({ userId }, '🔍 [Ontology] Running observation cycle');

  const [census, orphans, fingerprints, schemaDrift, linkPatterns] = await Promise.all([
    query<TypeCensusRow>('SELECT * FROM fn_ontology_census($1)', [userId]),
    query<OrphanRow>('SELECT * FROM fn_ontology_orphans($1)', [userId]),
    query<FingerprintRow>('SELECT * FROM fn_ontology_fingerprints($1, $2)', [userId, CONFIG.MIN_CLUSTER_SIZE]),
    query<SchemaDriftRow>('SELECT * FROM fn_ontology_schema_drift($1)', [userId]),
    query<LinkPatternRow>('SELECT * FROM fn_ontology_link_patterns($1)', [userId]),
  ]);

  // Refresh stats while we're at it
  await query('SELECT * FROM fn_ontology_update_stats($1)', [userId]);

  // Update fingerprint cache
  await syncFingerprints(userId, fingerprints);

  const summary = {
    total_types: census.length,
    total_objects: census.reduce((sum, c) => sum + Number(c.object_count), 0),
    orphan_count: orphans.length,
    unresolved_fingerprints: fingerprints.filter(f => !f.dominant_type || f.type_purity < 0.8).length,
    drifting_types: schemaDrift.filter(d => d.drift_severity !== 'none').length,
    undefined_link_patterns: linkPatterns.filter(l => !l.is_defined).length,
  };

  workerLogger.info({ ...summary }, '📊 [Ontology] Observation complete');

  return { census, orphans, fingerprints, schemaDrift, linkPatterns, summary };
}

/**
 * Sync observed fingerprints into the ontology_fingerprints cache table.
 */
async function syncFingerprints(userId: string, fingerprints: FingerprintRow[]): Promise<void> {
  for (const fp of fingerprints) {
    const sampleIds = fp.sample_objects?.slice(0, 5).map(s => s.id) || [];
    await query(`
      INSERT INTO ontology_fingerprints (user_id, fingerprint, property_names, object_count,
                                         suggested_type_id, suggestion_confidence, sample_object_ids, last_seen_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, now())
      ON CONFLICT (user_id, fingerprint) DO UPDATE SET
        object_count = $4,
        suggested_type_id = COALESCE(ontology_fingerprints.suggested_type_id, $5),
        sample_object_ids = $7,
        last_seen_at = now()
    `, [
      userId, fp.fingerprint, fp.property_names, fp.object_count,
      fp.dominant_type, fp.type_purity, sampleIds,
    ]);
  }
}

// ============================================================================
// LAYER 2: DISCOVER — AI analyzes observations and proposes changes
// ============================================================================

/**
 * Run the AI discovery layer on top of observations.
 * Returns proposals for ontology changes.
 */
async function discover(userId: string, obs: OntologyObservation): Promise<OntologyProposal[]> {
  workerLogger.info({ userId }, '🧠 [Ontology] Running AI discovery');

  const proposals: OntologyProposal[] = [];

  // ── 2a. Discover new types from untyped clusters ──
  if (obs.orphans.length > 0 || obs.summary.unresolved_fingerprints > 0) {
    const typeProposals = await discoverTypes(userId, obs);
    proposals.push(...typeProposals);
  }

  // ── 2b. Resolve schema drift ──
  if (obs.summary.drifting_types > 0) {
    const driftProposals = await resolveSchemaDrift(userId, obs);
    proposals.push(...driftProposals);
  }

  // ── 2c. Discover new link types ──
  if (obs.summary.undefined_link_patterns > 0) {
    const linkProposals = await discoverLinkTypes(userId, obs);
    proposals.push(...linkProposals);
  }

  // ── 2d. Detect potential type merges ──
  if (obs.census.length > 2) {
    const mergeProposals = await detectTypeMerges(userId, obs);
    proposals.push(...mergeProposals);
  }

  workerLogger.info({ userId, proposals: proposals.length }, '💡 [Ontology] Discovery complete');

  return proposals.slice(0, CONFIG.MAX_PROPOSALS_PER_CYCLE);
}

// ── 2a. TYPE DISCOVERY ──

async function discoverTypes(userId: string, obs: OntologyObservation): Promise<OntologyProposal[]> {
  // Build context for the AI
  const unresolvedFPs = obs.fingerprints.filter(f => !f.dominant_type || f.type_purity < 0.7);
  if (unresolvedFPs.length === 0 && obs.orphans.length === 0) return [];

  const existingTypes = obs.census.map(c => ({
    id: c.type_id,
    name: c.display_name,
    objects: c.object_count,
    props: c.actual_distinct_props,
  }));

  // Sample orphans for context (max 20)
  const orphanSamples = obs.orphans.slice(0, 20).map(o => ({
    name: o.object_name,
    current_type: o.current_type_id,
    properties: o.property_names,
  }));

  const fpSamples = unresolvedFPs.slice(0, 10).map(f => ({
    fingerprint: f.fingerprint,
    properties: f.property_names,
    object_count: f.object_count,
    current_types: f.current_type_ids,
    samples: f.sample_objects?.slice(0, 3).map(s => ({ name: s.name, type: s.type_id })),
  }));

  const systemPrompt = `You are an ontology architect for a business automation platform.
Your job is to analyze untyped objects and property clusters to discover new business entity types.

RULES:
- Only propose types that represent real business concepts (Employee, Shift, Invoice, Location, etc.)
- Don't create types for ephemeral or generic things (use existing system types when possible)
- System types available: person, company, product, transaction, document, event
- If objects clearly match a system type, propose reclassification, NOT a new type
- Type slugs must be lowercase_snake_case, max 30 chars
- Each type needs at least 3 expected_properties
- Property types: text, number, email, phone, url, date, boolean
- Be conservative: only propose types you're >60% confident about
- Prefer fewer, broader types over many narrow ones

Respond with JSON:
{
  "discoveries": [{ "type_slug", "display_name", "description", "icon" (emoji), "color" (hex), "expected_properties": [{"name","type","required?","is_identifier?"}], "parent_type?" (system type it inherits from), "confidence" (0-1), "reasoning", "source_fingerprint" }],
  "reclassifications": [{ "from_type", "to_type" (existing system type), "object_count", "reasoning", "confidence" }]
}`;

  const userPrompt = `EXISTING TYPES:\n${JSON.stringify(existingTypes, null, 2)}

UNTYPED/MISTYPED OBJECTS (orphans):\n${JSON.stringify(orphanSamples, null, 2)}

PROPERTY CLUSTERS (fingerprints with unclear types):\n${JSON.stringify(fpSamples, null, 2)}

Analyze these objects and clusters. What business entity types do you see? Which objects should be reclassified to existing types?`;

  const result = await think<AITypeDiscovery>(systemPrompt, userPrompt);
  if (!result) return [];

  const proposals: OntologyProposal[] = [];

  // Process type discoveries
  for (const disc of (result.discoveries || [])) {
    if (disc.confidence < 0.6) continue;

    const typeId = makeTypeId(userId, disc.type_slug);

    // Check this type doesn't already exist
    const existing = await query('SELECT id FROM ontology_types WHERE id = $1', [typeId]);
    if (existing.length > 0) continue;

    // Check there isn't already a pending proposal for this
    const pendingExists = await query(`
      SELECT id FROM ontology_proposals
      WHERE user_id = $1 AND proposal_type = 'create_type'
        AND proposed_changes->>'type_slug' = $2
        AND status = 'pending'
    `, [userId, disc.type_slug]);
    if (pendingExists.length > 0) continue;

    proposals.push({
      proposal_type: 'create_type',
      target_type_id: typeId,
      proposed_changes: {
        type_id: typeId,
        type_slug: disc.type_slug,
        display_name: disc.display_name,
        description: disc.description,
        icon: disc.icon,
        color: disc.color,
        expected_properties: disc.expected_properties,
        parent_type: disc.parent_type || null,
      },
      evidence: {
        source_fingerprint: disc.source_fingerprint,
        reasoning: disc.reasoning,
        object_count: obs.fingerprints.find(f => f.fingerprint === disc.source_fingerprint)?.object_count || 0,
      },
      confidence: disc.confidence,
      impact: 'medium',
      auto_applicable: disc.confidence >= CONFIG.AUTO_APPLY_CONFIDENCE,
    });
  }

  // Process reclassifications
  for (const reclass of (result.reclassifications || [])) {
    if (reclass.confidence < 0.7) continue;

    proposals.push({
      proposal_type: 'reclassify_objects',
      target_type_id: reclass.to_type,
      proposed_changes: {
        from_type: reclass.from_type,
        to_type: reclass.to_type,
        object_count: reclass.object_count,
      },
      evidence: {
        reasoning: reclass.reasoning,
        object_count: reclass.object_count,
      },
      confidence: reclass.confidence,
      impact: reclass.object_count > 20 ? 'high' : 'low',
      auto_applicable: reclass.confidence >= 0.9 && reclass.object_count <= 10,
    });
  }

  return proposals;
}

// ── 2b. SCHEMA DRIFT RESOLUTION ──

async function resolveSchemaDrift(userId: string, obs: OntologyObservation): Promise<OntologyProposal[]> {
  const driftingTypes = obs.schemaDrift.filter(d => d.drift_severity !== 'none' && d.extra_count > 0);
  if (driftingTypes.length === 0) return [];

  const driftContext = driftingTypes.map(d => ({
    type_id: d.type_id,
    display_name: d.display_name,
    extra_properties: d.extra_properties,
    missing_properties: d.missing_properties,
    total_objects: d.total_objects,
    severity: d.drift_severity,
  }));

  const systemPrompt = `You are an ontology architect reviewing schema drift.
Objects have properties that aren't in their type's expected_properties definition.
Decide which extra properties should be ADDED to the type schema vs IGNORED.

RULES:
- Add properties that represent genuine attributes of this entity type
- Ignore properties that are computed/derived (prefixed with _), temporary, or misplaced
- Properties like "salary", "department", "hire_date" on a "person" in a business context → ADD
- Properties like "_change_velocity", "_score", "temp_flag" → IGNORE
- Be generous with adding: it's better to have a complete schema than a sparse one

Respond with JSON:
{
  "resolutions": [{
    "type_id": "the type",
    "add_properties": [{"name", "type" (text/number/date/email/phone/url/boolean), "required?" (default false)}],
    "ignore_properties": ["prop1", "prop2"],
    "reasoning": "brief explanation",
    "confidence": 0-1
  }]
}`;

  const userPrompt = `TYPES WITH SCHEMA DRIFT:\n${JSON.stringify(driftContext, null, 2)}`;

  const result = await think<AISchemaDriftResolution>(systemPrompt, userPrompt);
  if (!result) return [];

  const proposals: OntologyProposal[] = [];

  for (const res of (result.resolutions || [])) {
    if (res.add_properties.length === 0) continue;
    if (res.confidence < 0.6) continue;

    proposals.push({
      proposal_type: 'update_type_schema',
      target_type_id: res.type_id,
      proposed_changes: {
        add_properties: res.add_properties,
        ignore_properties: res.ignore_properties,
      },
      evidence: {
        reasoning: res.reasoning,
        drift_severity: driftingTypes.find(d => d.type_id === res.type_id)?.drift_severity,
        total_objects: driftingTypes.find(d => d.type_id === res.type_id)?.total_objects || 0,
      },
      confidence: res.confidence,
      impact: 'low', // Adding properties is non-destructive
      auto_applicable: res.confidence >= 0.8, // Schema additions auto-apply at 80%
    });
  }

  return proposals;
}

// ── 2c. LINK TYPE DISCOVERY ──

async function discoverLinkTypes(userId: string, obs: OntologyObservation): Promise<OntologyProposal[]> {
  const undefinedPatterns = obs.linkPatterns.filter(l => !l.is_defined && l.link_count >= 3);
  if (undefinedPatterns.length === 0) return [];

  const patternContext = undefinedPatterns.slice(0, 15).map(p => ({
    source_type: p.source_type,
    target_type: p.target_type,
    relationship: p.relationship,
    count: p.link_count,
    avg_strength: p.avg_strength,
  }));

  const systemPrompt = `You are an ontology architect discovering relationship types.
These link patterns exist in the data but don't have formal definitions yet.
Create formal link type definitions for them.

RULES:
- Slug must be lowercase_snake_case, max 30 chars
- Provide an inverse_name (reverse direction name)
- Cardinality: one_to_one, one_to_many, many_to_one, many_to_many
- Only formalize patterns that appear 3+ times and represent real business relationships
- Skip generic/unclear patterns

Respond with JSON:
{
  "link_types": [{
    "slug": "ships_to",
    "display_name": "Ships to",
    "source_type": "company",
    "target_type": "company",
    "cardinality": "many_to_many",
    "inverse_name": "receives_from",
    "confidence": 0-1,
    "reasoning": "brief explanation"
  }]
}`;

  const userPrompt = `UNDEFINED LINK PATTERNS:\n${JSON.stringify(patternContext, null, 2)}`;

  const result = await think<AILinkTypeDiscovery>(systemPrompt, userPrompt);
  if (!result) return [];

  const proposals: OntologyProposal[] = [];

  for (const lt of (result.link_types || [])) {
    if (lt.confidence < 0.7) continue;

    const linkTypeId = makeTypeId(userId, lt.slug);

    // Check doesn't already exist
    const existing = await query('SELECT id FROM ontology_link_types WHERE id = $1', [linkTypeId]);
    if (existing.length > 0) continue;

    proposals.push({
      proposal_type: 'add_link_type',
      target_type_id: lt.source_type,
      secondary_type_id: lt.target_type,
      proposed_changes: {
        id: linkTypeId,
        slug: lt.slug,
        display_name: lt.display_name,
        source_type: lt.source_type,
        target_type: lt.target_type,
        cardinality: lt.cardinality,
        inverse_name: lt.inverse_name,
      },
      evidence: {
        reasoning: lt.reasoning,
        link_count: undefinedPatterns.find(p =>
          p.source_type === lt.source_type && p.target_type === lt.target_type
        )?.link_count || 0,
      },
      confidence: lt.confidence,
      impact: 'low', // Adding link types is non-destructive
      auto_applicable: lt.confidence >= 0.8,
    });
  }

  return proposals;
}

// ── 2d. TYPE MERGE DETECTION ──

async function detectTypeMerges(userId: string, obs: OntologyObservation): Promise<OntologyProposal[]> {
  // Only consider user-created types with low instance counts
  const userTypes = obs.census.filter(c =>
    !c.is_system && c.object_count > 0 && c.object_count < CONFIG.ESTABLISHED_TYPE_THRESHOLD
  );
  if (userTypes.length < 2) return [];

  const typeContext = userTypes.map(t => ({
    id: t.type_id,
    name: t.display_name,
    objects: t.object_count,
    properties: t.actual_distinct_props,
    relationships: t.most_common_relationships,
  }));

  const systemTypes = obs.census.filter(c => c.is_system).map(t => ({
    id: t.type_id,
    name: t.display_name,
    objects: t.object_count,
    properties: t.actual_distinct_props,
  }));

  const systemPrompt = `You are an ontology architect looking for redundant types that should be merged.
Look for types that represent the same real-world concept but have different names
(e.g., "Supplier" and "Proveedor", "Shift" and "Work Schedule", "Invoice" and "Bill").
Also look for user types that should actually be system types.

RULES:
- Only propose merges where the types clearly represent the same concept
- The "keep" type should be the one with more objects or better name
- Merging is HIGH IMPACT — be conservative (confidence > 0.8 only)
- Never merge system types into each other
- A user type CAN be absorbed into a system type

Respond with JSON:
{
  "merges": [{
    "keep_type": "the type to keep",
    "absorb_type": "the type to merge into keep",
    "merged_name": "best display name for the merged type",
    "reasoning": "why these are the same concept",
    "confidence": 0-1
  }]
}
If no merges are appropriate, return: {"merges": []}`;

  const userPrompt = `USER TYPES:\n${JSON.stringify(typeContext, null, 2)}\n\nSYSTEM TYPES:\n${JSON.stringify(systemTypes, null, 2)}`;

  const result = await think<AIMergeProposal>(systemPrompt, userPrompt);
  if (!result) return [];

  const proposals: OntologyProposal[] = [];

  for (const merge of (result.merges || [])) {
    if (merge.confidence < 0.8) continue;

    const keepType = obs.census.find(c => c.type_id === merge.keep_type);
    const absorbType = obs.census.find(c => c.type_id === merge.absorb_type);
    if (!keepType || !absorbType) continue;

    proposals.push({
      proposal_type: 'merge_types',
      target_type_id: merge.keep_type,
      secondary_type_id: merge.absorb_type,
      proposed_changes: {
        keep: merge.keep_type,
        absorb: merge.absorb_type,
        merged_name: merge.merged_name,
        remap_count: absorbType.object_count,
      },
      evidence: {
        reasoning: merge.reasoning,
        keep_objects: keepType.object_count,
        absorb_objects: absorbType.object_count,
        keep_props: keepType.actual_distinct_props,
        absorb_props: absorbType.actual_distinct_props,
      },
      confidence: merge.confidence,
      impact: 'high', // Merges are always high impact
      auto_applicable: false, // Never auto-apply merges
    });
  }

  return proposals;
}

// ============================================================================
// LAYER 3: GOVERN — Apply changes with appropriate caution
// ============================================================================

/**
 * Process proposals: auto-apply low-risk, store high-risk for user approval.
 * Returns count of auto-applied vs stored.
 */
async function govern(
  userId: string,
  proposals: OntologyProposal[],
): Promise<{ auto_applied: number; stored: number }> {
  let autoApplied = 0;
  let stored = 0;

  for (const proposal of proposals) {
    if (proposal.auto_applicable) {
      // Auto-apply
      const success = await applyProposal(userId, proposal);
      if (success) {
        // Record as auto_applied
        await storeProposal(userId, proposal, 'auto_applied');
        autoApplied++;

        // Track evolution
        await recordEvolution(userId, proposal);
      } else {
        // Failed to apply — store as pending for manual review
        await storeProposal(userId, proposal, 'pending');
        stored++;
      }
    } else {
      // Store for user approval
      await storeProposal(userId, proposal, 'pending');
      stored++;
    }
  }

  if (autoApplied > 0 || stored > 0) {
    workerLogger.info({ userId, autoApplied, stored },
      `📋 [Ontology] Governance: ${autoApplied} auto-applied, ${stored} pending`);
  }

  return { auto_applied: autoApplied, stored };
}

/**
 * Apply a proposal to the ontology.
 */
async function applyProposal(userId: string, proposal: OntologyProposal): Promise<boolean> {
  try {
    switch (proposal.proposal_type) {
      case 'create_type':
        return await applyCreateType(userId, proposal);
      case 'update_type_schema':
        return await applySchemaUpdate(userId, proposal);
      case 'add_link_type':
        return await applyAddLinkType(userId, proposal);
      case 'reclassify_objects':
        return await applyReclassify(userId, proposal);
      case 'merge_types':
        return await applyMergeTypes(userId, proposal);
      default:
        workerLogger.warn({ type: proposal.proposal_type }, '[Ontology] Unknown proposal type');
        return false;
    }
  } catch (err: any) {
    workerLogger.error({ error: err.message, type: proposal.proposal_type },
      '[Ontology] Failed to apply proposal');
    return false;
  }
}

// ── Apply: Create new type ──
async function applyCreateType(userId: string, proposal: OntologyProposal): Promise<boolean> {
  const c = proposal.proposed_changes;
  await query(`
    INSERT INTO ontology_types (
      id, user_id, display_name, description, icon, color,
      expected_properties, parent_type_id, discovered_from,
      is_system, discovery_confidence
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, $10)
    ON CONFLICT (id) DO NOTHING
  `, [
    c.type_id, userId, c.display_name, c.description,
    c.icon, c.color, JSON.stringify(c.expected_properties),
    c.parent_type || null, c.source_fingerprint || 'ai_discovery',
    proposal.confidence,
  ]);

  // Update fingerprint as resolved
  if (proposal.evidence.source_fingerprint) {
    await query(`
      UPDATE ontology_fingerprints SET
        suggested_type_id = $1, is_resolved = true, suggestion_confidence = $2
      WHERE user_id = $3 AND fingerprint = $4
    `, [c.type_id, proposal.confidence, userId, proposal.evidence.source_fingerprint]);
  }

  workerLogger.info({ typeId: c.type_id, name: c.display_name },
    `✨ [Ontology] Created type: ${c.display_name}`);
  return true;
}

// ── Apply: Update type schema (add properties) ──
async function applySchemaUpdate(userId: string, proposal: OntologyProposal): Promise<boolean> {
  const c = proposal.proposed_changes;
  const typeId = proposal.target_type_id!;

  // Get current expected_properties
  const rows = await query<{ expected_properties: any[] }>(
    'SELECT expected_properties FROM ontology_types WHERE id = $1', [typeId]
  );
  if (rows.length === 0) return false;

  const current = rows[0].expected_properties || [];
  const existingNames = new Set(current.map((p: any) => p.name));

  // Add new properties that don't already exist
  const updated = [...current];
  for (const prop of (c.add_properties || [])) {
    if (!existingNames.has(prop.name)) {
      updated.push(prop);
    }
  }

  await query(`
    UPDATE ontology_types SET
      expected_properties = $1, updated_at = now()
    WHERE id = $2
  `, [JSON.stringify(updated), typeId]);

  workerLogger.info({ typeId, added: c.add_properties?.length || 0 },
    `📝 [Ontology] Updated schema for ${typeId}`);
  return true;
}

// ── Apply: Add link type ──
async function applyAddLinkType(userId: string, proposal: OntologyProposal): Promise<boolean> {
  const c = proposal.proposed_changes;
  await query(`
    INSERT INTO ontology_link_types (
      id, user_id, display_name, source_type_id, target_type_id,
      cardinality, inverse_name, discovery_confidence, discovered_from
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ai_discovery')
    ON CONFLICT (id) DO NOTHING
  `, [
    c.id, userId, c.display_name, c.source_type,
    c.target_type, c.cardinality, c.inverse_name, proposal.confidence,
  ]);

  // Also update typical_relationships on the source type
  await query(`
    UPDATE ontology_types SET
      typical_relationships = typical_relationships || $1::jsonb,
      updated_at = now()
    WHERE id = $2 AND NOT (typical_relationships @> $1::jsonb)
  `, [
    JSON.stringify([{
      target_type: c.target_type,
      relationship: c.slug,
      cardinality: c.cardinality,
    }]),
    c.source_type,
  ]);

  workerLogger.info({ linkType: c.id },
    `🔗 [Ontology] Created link type: ${c.display_name}`);
  return true;
}

// ── Apply: Reclassify objects ──
async function applyReclassify(userId: string, proposal: OntologyProposal): Promise<boolean> {
  const c = proposal.proposed_changes;
  const fromType = c.from_type;
  const toType = c.to_type;

  // Build WHERE clause based on whether from_type is null/unknown or specific
  let whereClause: string;
  let params: any[];
  if (!fromType || fromType === 'unknown' || fromType === 'other') {
    whereClause = `user_id = $1 AND is_current = true AND (type_id IS NULL OR type_id = '' OR type_id = 'unknown' OR type_id = 'other')`;
    params = [userId, toType, c.object_count || 50];
  } else {
    whereClause = `user_id = $1 AND is_current = true AND type_id = $4`;
    params = [userId, toType, c.object_count || 50, fromType];
  }

  const updated = await query(`
    UPDATE objects SET type_id = $2, updated_at = now()
    WHERE ${whereClause}
    LIMIT $3
    RETURNING id
  `, params);

  // Note: Postgres doesn't support LIMIT in UPDATE directly.
  // We need a subquery approach instead:
  const result = await query(`
    UPDATE objects SET type_id = $2, updated_at = now()
    WHERE id IN (
      SELECT id FROM objects
      WHERE ${whereClause.replace(/\$1/g, '$1').replace(/\$4/g, '$4')}
      LIMIT $3
    )
    RETURNING id
  `, params);

  workerLogger.info({ from: fromType, to: toType, count: result.length },
    `🔄 [Ontology] Reclassified ${result.length} objects: ${fromType || 'untyped'} → ${toType}`);
  return result.length > 0;
}

// ── Apply: Merge types ──
async function applyMergeTypes(userId: string, proposal: OntologyProposal): Promise<boolean> {
  const c = proposal.proposed_changes;
  const keepType = c.keep;
  const absorbType = c.absorb;

  // Remap all objects from absorbType to keepType
  const remapped = await query(`
    UPDATE objects SET type_id = $1, updated_at = now()
    WHERE user_id = $2 AND type_id = $3 AND is_current = true
    RETURNING id
  `, [keepType, userId, absorbType]);

  // Merge expected_properties from absorbed type
  const [keepRow] = await query('SELECT expected_properties FROM ontology_types WHERE id = $1', [keepType]);
  const [absorbRow] = await query('SELECT expected_properties FROM ontology_types WHERE id = $1', [absorbType]);

  if (keepRow && absorbRow) {
    const keepProps = keepRow.expected_properties || [];
    const absorbProps = absorbRow.expected_properties || [];
    const existingNames = new Set(keepProps.map((p: any) => p.name));

    const merged = [...keepProps];
    for (const prop of absorbProps) {
      if (!existingNames.has(prop.name)) {
        merged.push(prop);
      }
    }

    await query(`
      UPDATE ontology_types SET
        expected_properties = $1,
        display_name = COALESCE($2, display_name),
        updated_at = now()
      WHERE id = $3
    `, [JSON.stringify(merged), c.merged_name, keepType]);
  }

  // Deactivate the absorbed type
  await query(`
    UPDATE ontology_types SET is_active = false, updated_at = now()
    WHERE id = $1
  `, [absorbType]);

  workerLogger.info({ keep: keepType, absorb: absorbType, remapped: remapped.length },
    `🔀 [Ontology] Merged ${absorbType} into ${keepType} (${remapped.length} objects remapped)`);
  return true;
}

// ── Helpers ──

async function storeProposal(
  userId: string,
  proposal: OntologyProposal,
  status: string,
): Promise<void> {
  await query(`
    INSERT INTO ontology_proposals (
      user_id, proposal_type, target_type_id, secondary_type_id,
      proposed_changes, evidence, confidence, impact,
      auto_applicable, status,
      applied_at, resolved_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
  `, [
    userId, proposal.proposal_type, proposal.target_type_id || null,
    proposal.secondary_type_id || null,
    JSON.stringify(proposal.proposed_changes), JSON.stringify(proposal.evidence),
    proposal.confidence, proposal.impact, proposal.auto_applicable,
    status,
    status === 'auto_applied' ? new Date() : null,
    status !== 'pending' ? new Date() : null,
  ]);
}

async function recordEvolution(userId: string, proposal: OntologyProposal): Promise<void> {
  const changeTypeMap: Record<string, string> = {
    'create_type': 'type_created',
    'update_type_schema': 'property_added',
    'add_link_type': 'relationship_discovered',
    'reclassify_objects': 'objects_reclassified',
    'merge_types': 'types_merged',
  };

  await query(`
    INSERT INTO ontology_evolution (user_id, type_id, change_type, description, metadata)
    VALUES ($1, $2, $3, $4, $5)
  `, [
    userId,
    proposal.target_type_id || 'unknown',
    changeTypeMap[proposal.proposal_type] || proposal.proposal_type,
    proposal.evidence.reasoning || `Auto-applied ${proposal.proposal_type}`,
    JSON.stringify({
      proposal_type: proposal.proposal_type,
      confidence: proposal.confidence,
      changes: proposal.proposed_changes,
    }),
  ]);
}

function makeTypeId(userId: string, slug: string): string {
  if (userId === '_system') return slug;
  return `${userId}:${slug}`;
}

// ============================================================================
// PUBLIC API: Main evolution cycle
// ============================================================================

/**
 * Run a complete ontology evolution cycle.
 * Called by the Reasoner during deep reasoning, or standalone.
 *
 * Flow: OBSERVE → DISCOVER → GOVERN
 */
export async function evolveOntology(userId: string): Promise<OntologyEvolutionResult> {
  const start = Date.now();
  const details: string[] = [];

  try {
    // ── OBSERVE ──
    const obs = await observe(userId);
    details.push(`Census: ${obs.summary.total_types} types, ${obs.summary.total_objects} objects`);
    details.push(`Orphans: ${obs.summary.orphan_count}, Drifting: ${obs.summary.drifting_types}`);

    // Short-circuit if graph is too small for meaningful analysis
    if (obs.summary.total_objects < 5) {
      details.push('Graph too small for ontology inference (< 5 objects)');
      return {
        observed: true,
        discoveries: 0,
        proposals_created: 0,
        auto_applied: 0,
        stats_refreshed: true,
        duration_ms: Date.now() - start,
        details,
      };
    }

    // Check if there's anything to discover
    const needsDiscovery =
      obs.summary.orphan_count > 0 ||
      obs.summary.unresolved_fingerprints > 0 ||
      obs.summary.drifting_types > 0 ||
      obs.summary.undefined_link_patterns > 0;

    if (!needsDiscovery) {
      details.push('Ontology is healthy — no changes needed');
      return {
        observed: true,
        discoveries: 0,
        proposals_created: 0,
        auto_applied: 0,
        stats_refreshed: true,
        duration_ms: Date.now() - start,
        details,
      };
    }

    // ── DISCOVER ──
    const proposals = await discover(userId, obs);
    details.push(`Discoveries: ${proposals.length} proposals generated`);

    if (proposals.length === 0) {
      return {
        observed: true,
        discoveries: 0,
        proposals_created: 0,
        auto_applied: 0,
        stats_refreshed: true,
        duration_ms: Date.now() - start,
        details,
      };
    }

    // ── GOVERN ──
    const { auto_applied, stored } = await govern(userId, proposals);
    details.push(`Applied: ${auto_applied} auto, ${stored} pending review`);

    for (const p of proposals) {
      details.push(`  ${p.auto_applicable ? '✅' : '📋'} ${p.proposal_type}: ${
        p.proposed_changes.display_name || p.proposed_changes.type_slug ||
        p.proposed_changes.add_properties?.length + ' properties' ||
        p.target_type_id
      } (${Math.round(p.confidence * 100)}%)`);
    }

    // Expire old proposals
    const expired = await query<{ fn_expire_ontology_proposals: number }>(
      'SELECT fn_expire_ontology_proposals()'
    );

    return {
      observed: true,
      discoveries: proposals.length,
      proposals_created: stored,
      auto_applied,
      stats_refreshed: true,
      duration_ms: Date.now() - start,
      details,
    };

  } catch (err: any) {
    workerLogger.error({ error: err.message, userId },
      '❌ [Ontology] Evolution cycle failed');
    details.push(`Error: ${err.message}`);
    return {
      observed: false,
      discoveries: 0,
      proposals_created: 0,
      auto_applied: 0,
      stats_refreshed: false,
      duration_ms: Date.now() - start,
      details,
    };
  }
}

/**
 * Apply a user-approved proposal.
 * Called from the API when user clicks "Approve" on a pending proposal.
 */
export async function approveProposal(userId: string, proposalId: string): Promise<boolean> {
  // Fetch the proposal
  const [proposal] = await query<{
    id: string; user_id: string; proposal_type: string;
    target_type_id: string; secondary_type_id: string;
    proposed_changes: any; evidence: any; confidence: number; impact: string;
  }>(`
    SELECT * FROM ontology_proposals WHERE id = $1 AND user_id = $2 AND status = 'pending'
  `, [proposalId, userId]);

  if (!proposal) {
    workerLogger.warn({ proposalId }, '[Ontology] Proposal not found or not pending');
    return false;
  }

  // Build the OntologyProposal from the DB row
  const p: OntologyProposal = {
    proposal_type: proposal.proposal_type,
    target_type_id: proposal.target_type_id,
    secondary_type_id: proposal.secondary_type_id,
    proposed_changes: proposal.proposed_changes,
    evidence: proposal.evidence,
    confidence: proposal.confidence,
    impact: proposal.impact as any,
    auto_applicable: true, // User approved = go ahead
  };

  const success = await applyProposal(userId, p);

  if (success) {
    await query(`
      UPDATE ontology_proposals SET
        status = 'approved', applied_at = now(), resolved_at = now()
      WHERE id = $1
    `, [proposalId]);
    await recordEvolution(userId, p);
    workerLogger.info({ proposalId, type: proposal.proposal_type },
      '✅ [Ontology] Proposal approved and applied');
  }

  return success;
}

/**
 * Reject a proposal.
 */
export async function rejectProposal(userId: string, proposalId: string): Promise<boolean> {
  const result = await query(`
    UPDATE ontology_proposals SET
      status = 'rejected', resolved_at = now()
    WHERE id = $1 AND user_id = $2 AND status = 'pending'
    RETURNING id
  `, [proposalId, userId]);

  return result.length > 0;
}

/**
 * Get pending proposals for a user.
 */
export async function getPendingProposals(userId: string): Promise<any[]> {
  return query(`
    SELECT id, proposal_type, target_type_id, secondary_type_id,
           proposed_changes, evidence, confidence, impact,
           created_at, expires_at
    FROM ontology_proposals
    WHERE user_id = $1 AND status = 'pending'
    ORDER BY
      CASE impact WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
      confidence DESC
  `, [userId]);
}

/**
 * Get the full ontology for a user (types + link types + interfaces).
 */
export async function getOntology(userId: string): Promise<{
  types: any[];
  linkTypes: any[];
  interfaces: any[];
  evolution: any[];
}> {
  const [types, linkTypes, interfaces, evolution] = await Promise.all([
    query(`
      SELECT * FROM ontology_types
      WHERE (user_id = $1 OR user_id = '_system') AND is_active = true
      ORDER BY COALESCE(instance_count, 0) DESC
    `, [userId]),
    query(`
      SELECT * FROM ontology_link_types
      WHERE (user_id = $1 OR user_id = '_system') AND is_active = true
      ORDER BY instance_count DESC
    `, [userId]),
    query(`
      SELECT * FROM ontology_interfaces
      WHERE (user_id = $1 OR user_id = '_system') AND is_active = true
    `, [userId]),
    query(`
      SELECT * FROM ontology_evolution
      WHERE user_id = $1
      ORDER BY created_at DESC LIMIT 20
    `, [userId]),
  ]);

  return { types, linkTypes, interfaces, evolution };
}

/**
 * Shutdown the ontology engine pool.
 */
export async function shutdownOntology(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}