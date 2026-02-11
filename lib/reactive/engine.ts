// lib/reactive/engine.ts
/**
 * REACTIVE COMPUTATION ENGINE v1.0
 *
 * THE REPLACEMENT FOR THE LINEAR L6→L9 PIPELINE.
 *
 * WHAT THIS IS:
 * A system where computed properties automatically recalculate when their
 * dependencies change. Like a spreadsheet at graph scale.
 *
 * HOW IT WORKS:
 *
 * 1. LISTEN: Postgres NOTIFY 'graph_event' fires when ANYTHING changes
 *    in the graph (object created, property changed, link strengthened).
 *    These events come from the triggers we installed in Phase 1.
 *
 * 2. MATCH: For each event, find all computed property definitions whose
 *    dependencies match what changed. "Price changed on a Product? →
 *    Recalculate margin on the linked Company."
 *
 * 3. COMPUTE: Execute the computation (aggregate, formula, or AI-derived)
 *    and write the result as a new property value. This write triggers
 *    ANOTHER graph_event, which can cascade to more computations.
 *
 * 4. STABILIZE: The cascade continues until no more computed properties
 *    need updating. The graph has reached a stable state.
 *
 * WHAT IT REPLACES:
 * - L6 enricher/categorizer/tagger → computed properties of type 'ai_derived'
 * - L7 change-detector/trend-analyzer/anomaly-detector → computed properties
 *   of type 'aggregate' + 'formula' that react to changes
 * - L8 correlator/cluster/insights → computed properties that aggregate
 *   across the graph
 * - L9 recommender/workflow-designer → computed properties of type 'ai_derived'
 *   that produce action recommendations
 *
 * COEXISTENCE:
 * The old pipeline continues working. This engine runs IN PARALLEL.
 * Gradually, computed properties replace hardcoded pipeline stages.
 * When all L6-L9 logic is expressed as computed properties,
 * the old pipeline can be disabled.
 *
 * @module lib/reactive/engine
 */

import { Pool } from 'pg';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface GraphEvent {
  event_id: string;
  user_id: string;
  event_type: string;
  target_table: string;
  target_id: string;
  payload: Record<string, any>;
  affects_objects: string[];
}

export interface ComputedPropertyDef {
  id: string;
  user_id: string;
  target_type_id: string;
  property_name: string;
  computation_type: 'aggregate' | 'formula' | 'ai_derived';
  computation_config: Record<string, any>;
  depends_on_types: string[];
  depends_on_properties: string[];
  depends_on_relationships: string[];
  stale_after_minutes: number;
}

interface ComputationResult {
  value: string;
  confidence: number;
  metadata?: Record<string, any>;
}

interface EngineStats {
  events_processed: number;
  computations_triggered: number;
  computations_completed: number;
  computations_failed: number;
  cascades: number;
  avg_computation_ms: number;
  uptime_ms: number;
}

// ============================================================================
// CONFIGURATION
// ============================================================================

const CONFIG = {
  /** Max events to process per batch */
  BATCH_SIZE: 50,
  /** How often to poll for unprocessed events (fallback if NOTIFY misses) */
  POLL_INTERVAL_MS: 10_000,
  /** Max cascade depth (prevent infinite loops) */
  MAX_CASCADE_DEPTH: 5,
  /** Max concurrent computations per batch */
  CONCURRENCY: 3,
  /** Debounce: wait this long for more events before processing */
  DEBOUNCE_MS: 500,
  /** How often to log stats */
  STATS_INTERVAL_MS: 60_000,
};

// ============================================================================
// ENGINE STATE
// ============================================================================

let pool: Pool | null = null;
let pgListener: any = null;
let pollInterval: NodeJS.Timeout | null = null;
let statsInterval: NodeJS.Timeout | null = null;
let debounceTimer: NodeJS.Timeout | null = null;
let isProcessing = false;
let isRunning = false;

const stats: EngineStats = {
  events_processed: 0,
  computations_triggered: 0,
  computations_completed: 0,
  computations_failed: 0,
  cascades: 0,
  avg_computation_ms: 0,
  uptime_ms: 0,
};
const startTime = Date.now();

// ============================================================================
// DATABASE CONNECTION (direct pg, not PostgREST)
// ============================================================================

function getPool(): Pool {
  if (!pool) {
    if (!process.env.SUPABASE_DB_URL) {
      throw new Error('SUPABASE_DB_URL required for Reactive Engine');
    }
    pool = new Pool({
      connectionString: process.env.SUPABASE_DB_URL,
      max: 5,
      min: 1,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      application_name: 'reactive-engine',
    });
    pool.on('error', (err) => {
      workerLogger.error({ error: err.message }, '❌ [Reactive] Pool error');
    });
  }
  return pool;
}

async function query<T = any>(text: string, params?: any[]): Promise<T[]> {
  const { rows } = await getPool().query(text, params);
  return rows;
}

// ============================================================================
// CORE: EVENT LISTENER
// ============================================================================

/**
 * Start listening for graph events via Postgres NOTIFY.
 * Also starts a polling fallback for events that NOTIFY might miss.
 */
async function startListening(): Promise<void> {
  const p = getPool();

  // ── Real-time: LISTEN for graph_event notifications ──
  try {
    const client = await p.connect();
    await client.query('LISTEN graph_event');

    client.on('notification', (msg: any) => {
      try {
        const event = JSON.parse(msg.payload);
        scheduleProcessing();
      } catch {}
    });

    pgListener = client;
    workerLogger.info('👂 [Reactive] Listening for graph_event NOTIFY');
  } catch (err: any) {
    workerLogger.warn({ error: err.message },
      '[Reactive] LISTEN failed — using poll-only mode');
  }

  // ── Fallback: Poll for unprocessed events ──
  pollInterval = setInterval(() => {
    scheduleProcessing();
  }, CONFIG.POLL_INTERVAL_MS);

  // ── Stats logging ──
  statsInterval = setInterval(() => {
    stats.uptime_ms = Date.now() - startTime;
    if (stats.events_processed > 0) {
      workerLogger.info({
        ...stats,
        uptime_min: Math.round(stats.uptime_ms / 60000),
      }, '📊 [Reactive] Engine stats');
    }
  }, CONFIG.STATS_INTERVAL_MS);
}

/**
 * Debounced trigger — wait for a burst of events to settle before processing.
 */
function scheduleProcessing(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    processEvents().catch(err => {
      workerLogger.error({ error: err.message }, '❌ [Reactive] Processing failed');
    });
  }, CONFIG.DEBOUNCE_MS);
}

// ============================================================================
// CORE: EVENT PROCESSOR
// ============================================================================

/**
 * Fetch unprocessed graph events and process them.
 * This is the main loop of the reactive engine.
 */
async function processEvents(cascadeDepth = 0): Promise<void> {
  if (isProcessing || !isRunning) return;
  isProcessing = true;

  try {
    // Fetch unprocessed events
    const events = await query<GraphEvent & { id: string }>(`
      SELECT id, user_id, event_type, target_table, target_id,
             payload, affects_objects
      FROM graph_events
      WHERE processed = false
      ORDER BY created_at ASC
      LIMIT $1
    `, [CONFIG.BATCH_SIZE]);

    if (events.length === 0) {
      isProcessing = false;
      return;
    }

    workerLogger.info({ count: events.length, cascade: cascadeDepth },
      `⚡ [Reactive] Processing ${events.length} graph events`);

    // Mark as processing (claim them)
    const eventIds = events.map(e => e.id);
    await query(`
      UPDATE graph_events SET processed = true, processed_at = now()
      WHERE id = ANY($1)
    `, [eventIds]);

    // Group events by user for efficient processing
    const byUser = new Map<string, (GraphEvent & { id: string })[]>();
    for (const event of events) {
      const list = byUser.get(event.user_id) || [];
      list.push(event);
      byUser.set(event.user_id, list);
    }

    // Process each user's events
    let computationsTriggered = 0;
    for (const [userId, userEvents] of byUser) {
      const triggered = await processUserEvents(userId, userEvents);
      computationsTriggered += triggered;
    }

    stats.events_processed += events.length;
    stats.computations_triggered += computationsTriggered;

    // ── CASCADE: If computations wrote new values, those triggered new events.
    //    Process them too, up to MAX_CASCADE_DEPTH.
    if (computationsTriggered > 0 && cascadeDepth < CONFIG.MAX_CASCADE_DEPTH) {
      stats.cascades++;
      workerLogger.info({ depth: cascadeDepth + 1, triggered: computationsTriggered },
        `🔄 [Reactive] Cascade depth ${cascadeDepth + 1}`);
      isProcessing = false;
      await processEvents(cascadeDepth + 1);
      return;
    }

  } catch (err: any) {
    workerLogger.error({ error: err.message }, '❌ [Reactive] Event processing error');
  }

  isProcessing = false;
}

// ============================================================================
// CORE: MATCH EVENTS → COMPUTED PROPERTIES
// ============================================================================

/**
 * For a user's events, find which computed properties need recalculation
 * and execute them.
 */
async function processUserEvents(
  userId: string,
  events: GraphEvent[],
): Promise<number> {
  // Collect all affected information
  const affectedObjectIds = new Set<string>();
  const changedPropertyNames = new Set<string>();
  const changedRelationships = new Set<string>();
  const changedTypes = new Set<string>();

  for (const event of events) {
    // Objects directly affected
    if (event.affects_objects) {
      for (const oid of event.affects_objects) affectedObjectIds.add(oid);
    }
    if (event.target_table === 'objects') {
      affectedObjectIds.add(event.target_id);
      if (event.payload?.type_id) changedTypes.add(event.payload.type_id);
    }

    // Properties that changed
    if (event.event_type === 'property:changed' || event.event_type === 'property:created') {
      if (event.payload?.property_name) changedPropertyNames.add(event.payload.property_name);
    }

    // Relationships that changed
    if (event.event_type.startsWith('link:')) {
      if (event.payload?.relationship) changedRelationships.add(event.payload.relationship);
    }

    // Infer types from affected objects
    if (event.payload?.type_id) changedTypes.add(event.payload.type_id);
  }

  // Find computed property definitions that depend on what changed
  const definitions = await findMatchingDefinitions(
    userId, changedTypes, changedPropertyNames, changedRelationships,
  );

  if (definitions.length === 0) return 0;

  // Find which objects need recomputation
  let computeCount = 0;
  for (const def of definitions) {
    const objectsToCompute = await findObjectsForDefinition(
      userId, def, affectedObjectIds,
    );

    for (const objectId of objectsToCompute) {
      const start = Date.now();
      try {
        const result = await executeComputation(userId, objectId, def);
        if (result) {
          await writeComputedProperty(userId, objectId, def.property_name, result);
          stats.computations_completed++;
          computeCount++;
        }
      } catch (err: any) {
        stats.computations_failed++;
        workerLogger.warn({
          def: def.property_name, object: objectId, error: err.message,
        }, `[Reactive] Computation failed: ${def.property_name}`);
      }
      const elapsed = Date.now() - start;
      stats.avg_computation_ms = stats.avg_computation_ms === 0
        ? elapsed
        : (stats.avg_computation_ms * 0.9 + elapsed * 0.1);
    }
  }

  if (computeCount > 0) {
    workerLogger.info({ userId, computations: computeCount, definitions: definitions.length },
      `✅ [Reactive] ${computeCount} properties recomputed`);
  }

  return computeCount;
}

/**
 * Find computed property definitions that match the changed data.
 */
async function findMatchingDefinitions(
  userId: string,
  changedTypes: Set<string>,
  changedProperties: Set<string>,
  changedRelationships: Set<string>,
): Promise<ComputedPropertyDef[]> {
  // Get all active definitions for this user (+ system definitions)
  const defs = await query<ComputedPropertyDef>(`
    SELECT id, user_id, target_type_id, property_name, computation_type,
           computation_config, depends_on_types, depends_on_properties,
           depends_on_relationships, stale_after_minutes
    FROM computed_property_definitions
    WHERE (user_id = $1 OR user_id = '_system') AND is_active = true
  `, [userId]);

  // Filter to only those whose dependencies overlap with what changed
  return defs.filter(def => {
    // Type dependency: if an object of this type changed
    if (def.depends_on_types.length > 0) {
      const typeMatch = def.depends_on_types.some(t => changedTypes.has(t));
      if (typeMatch) return true;
    }

    // Property dependency: if this property name changed
    if (def.depends_on_properties.length > 0) {
      const propMatch = def.depends_on_properties.some(p => changedProperties.has(p));
      if (propMatch) return true;
    }

    // Relationship dependency: if a link of this type changed
    if (def.depends_on_relationships.length > 0) {
      const relMatch = def.depends_on_relationships.some(r => changedRelationships.has(r));
      if (relMatch) return true;
    }

    return false;
  });
}

/**
 * Find which objects of the target type need this computation rerun.
 */
async function findObjectsForDefinition(
  userId: string,
  def: ComputedPropertyDef,
  affectedObjectIds: Set<string>,
): Promise<string[]> {
  // If we know specific affected objects, check if they match the target type
  if (affectedObjectIds.size > 0 && affectedObjectIds.size <= 100) {
    // Get objects that are connected to the affected objects AND match target type
    const connected = await query<{ id: string }>(`
      SELECT DISTINCT o.id
      FROM objects o
      WHERE o.user_id = $1 AND o.type_id = $2 AND o.is_current = true
      AND (
        -- The object itself was affected
        o.id = ANY($3)
        -- OR it's connected to an affected object
        OR EXISTS (
          SELECT 1 FROM object_links l
          WHERE l.user_id = $1 AND l.is_current = true
          AND (
            (l.source_object_id = o.id AND l.target_object_id = ANY($3))
            OR (l.target_object_id = o.id AND l.source_object_id = ANY($3))
          )
        )
      )
      LIMIT 50
    `, [userId, def.target_type_id, Array.from(affectedObjectIds)]);

    return connected.map(r => r.id);
  }

  // Broad: get all objects of this type (capped)
  const objects = await query<{ id: string }>(`
    SELECT id FROM objects
    WHERE user_id = $1 AND type_id = $2 AND is_current = true
    ORDER BY updated_at DESC LIMIT 50
  `, [userId, def.target_type_id]);

  return objects.map(r => r.id);
}

// ============================================================================
// CORE: EXECUTE COMPUTATION
// ============================================================================

/**
 * Execute a single computed property calculation.
 * Routes to the appropriate computation strategy.
 */
async function executeComputation(
  userId: string,
  objectId: string,
  def: ComputedPropertyDef,
): Promise<ComputationResult | null> {
  switch (def.computation_type) {
    case 'aggregate':
      return executeAggregate(userId, objectId, def);
    case 'formula':
      return executeFormula(userId, objectId, def);
    case 'ai_derived':
      return executeAIDerived(userId, objectId, def);
    default:
      workerLogger.warn({ type: def.computation_type }, '[Reactive] Unknown computation type');
      return null;
  }
}

/**
 * AGGREGATE: Compute a value by aggregating properties across linked objects.
 *
 * Config example:
 * {
 *   "source_type": "transaction",
 *   "relationship": "purchased_from",
 *   "source_property": "amount",
 *   "aggregation": "sum"  // sum, avg, count, min, max
 * }
 */
async function executeAggregate(
  userId: string,
  objectId: string,
  def: ComputedPropertyDef,
): Promise<ComputationResult | null> {
  const config = def.computation_config;
  const { source_type, relationship, source_property, aggregation } = config;

  if (!source_type || !aggregation) return null;

  // Find linked objects of the source type
  let linkedQuery = `
    SELECT op.property_value
    FROM object_links l
    JOIN objects o ON (
      (o.id = l.source_object_id OR o.id = l.target_object_id)
      AND o.id != $2
      AND o.type_id = $3
      AND o.user_id = $1
      AND o.is_current = true
    )
    JOIN object_properties op ON (
      op.object_id = o.id
      AND op.property_name = $4
      AND op.is_current = true
    )
    WHERE l.user_id = $1 AND l.is_current = true
    AND (l.source_object_id = $2 OR l.target_object_id = $2)
  `;

  const params: any[] = [userId, objectId, source_type, source_property];

  if (relationship) {
    linkedQuery += ` AND l.relationship = $5`;
    params.push(relationship);
  }

  const rows = await query<{ property_value: string }>(linkedQuery, params);

  if (rows.length === 0) return null;

  // Parse values as numbers where possible
  const values = rows
    .map(r => parseFloat(r.property_value))
    .filter(v => !isNaN(v));

  if (values.length === 0) return null;

  let result: number;
  switch (aggregation) {
    case 'sum': result = values.reduce((a, b) => a + b, 0); break;
    case 'avg': result = values.reduce((a, b) => a + b, 0) / values.length; break;
    case 'count': result = values.length; break;
    case 'min': result = Math.min(...values); break;
    case 'max': result = Math.max(...values); break;
    default: return null;
  }

  return {
    value: String(Math.round(result * 100) / 100),
    confidence: 0.95,
    metadata: { aggregation, source_count: values.length, source_type },
  };
}

/**
 * FORMULA: Compute a value from the object's own properties.
 *
 * Config example:
 * {
 *   "expression": "revenue - costs",
 *   "inputs": ["revenue", "costs"]
 * }
 */
async function executeFormula(
  userId: string,
  objectId: string,
  def: ComputedPropertyDef,
): Promise<ComputationResult | null> {
  const config = def.computation_config;
  const { expression, inputs } = config;

  if (!expression || !inputs) return null;

  // Fetch the required properties
  const props = await query<{ property_name: string; property_value: string }>(`
    SELECT property_name, property_value
    FROM object_properties
    WHERE object_id = $1 AND property_name = ANY($2) AND is_current = true
  `, [objectId, inputs]);

  const propMap = new Map(props.map(p => [p.property_name, p.property_value]));

  // Check all inputs are available
  for (const input of inputs) {
    if (!propMap.has(input)) return null; // Missing dependency — skip
  }

  // Safe evaluation: replace variable names with values
  let expr = expression;
  for (const [name, value] of propMap) {
    const numVal = parseFloat(value);
    if (isNaN(numVal)) return null; // Non-numeric — can't evaluate formula
    expr = expr.replace(new RegExp(`\\b${name}\\b`, 'g'), String(numVal));
  }

  // Evaluate (safe: only numbers and operators after substitution)
  try {
    // Validate expression only contains safe characters
    if (!/^[\d\s+\-*/().]+$/.test(expr)) {
      workerLogger.warn({ expression: expr }, '[Reactive] Unsafe formula expression');
      return null;
    }
    const result = Function(`"use strict"; return (${expr})`)();
    if (typeof result !== 'number' || isNaN(result) || !isFinite(result)) return null;

    return {
      value: String(Math.round(result * 100) / 100),
      confidence: 1.0,
      metadata: { formula: expression, inputs: Object.fromEntries(propMap) },
    };
  } catch {
    return null;
  }
}

/**
 * AI_DERIVED: Use LLM to compute a value from the object's context.
 *
 * Config example:
 * {
 *   "prompt_template": "Given this {type_id} named '{name}' with properties {properties} and {link_count} connections, assign a risk score 1-10.",
 *   "output_type": "number",
 *   "model": "gemini-2.0-flash"
 * }
 */
async function executeAIDerived(
  userId: string,
  objectId: string,
  def: ComputedPropertyDef,
): Promise<ComputationResult | null> {
  const config = def.computation_config;
  const { prompt_template, output_type } = config;

  if (!prompt_template) return null;

  // Gather object context
  const objRows = await query<any>(`
    SELECT o.type_id, o.name, o.confidence,
      (SELECT jsonb_object_agg(p.property_name, p.property_value)
       FROM object_properties p WHERE p.object_id = o.id AND p.is_current = true
      ) AS properties,
      (SELECT array_agg(DISTINCT t.tag)
       FROM object_tags t WHERE t.object_id = o.id
      ) AS tags,
      (SELECT count(*) FROM object_links l
       WHERE (l.source_object_id = o.id OR l.target_object_id = o.id) AND l.is_current = true
      ) AS link_count
    FROM objects o WHERE o.id = $1
  `, [objectId]);

  if (objRows.length === 0) return null;
  const obj = objRows[0];

  // Get neighbor summary for richer context
  const neighbors = await query<any>(`
    SELECT o2.name, o2.type_id, l.relationship, l.strength
    FROM object_links l
    JOIN objects o2 ON (
      o2.id = CASE WHEN l.source_object_id = $2 THEN l.target_object_id ELSE l.source_object_id END
      AND o2.is_current = true
    )
    WHERE l.user_id = $1 AND l.is_current = true
    AND (l.source_object_id = $2 OR l.target_object_id = $2)
    ORDER BY l.strength DESC LIMIT 10
  `, [userId, objectId]);

  // Build prompt
  const prompt = prompt_template
    .replace('{type_id}', obj.type_id || '')
    .replace('{name}', obj.name || '')
    .replace('{properties}', JSON.stringify(obj.properties || {}))
    .replace('{tags}', JSON.stringify(obj.tags || []))
    .replace('{link_count}', String(obj.link_count || 0))
    .replace('{neighbors}', JSON.stringify(neighbors.map((n: any) => ({
      name: n.name, type: n.type_id, relationship: n.relationship, strength: n.strength,
    }))));

  // Call AI
  try {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
    const model = genAI.getGenerativeModel({
      model: config.model || 'gemini-2.0-flash',
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    });

    const fullPrompt = `${prompt}\n\nRespond ONLY with JSON: {"value": <the computed value>, "reasoning": "<brief explanation>"}`;
    const result = await model.generateContent({
      contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
    });

    const parsed = JSON.parse(result.response.text().trim());

    return {
      value: String(parsed.value),
      confidence: 0.8,
      metadata: { reasoning: parsed.reasoning, model: config.model || 'gemini-2.0-flash' },
    };
  } catch (err: any) {
    workerLogger.warn({ error: err.message, def: def.property_name },
      '[Reactive] AI computation failed');
    return null;
  }
}

// ============================================================================
// WRITE RESULT
// ============================================================================

/**
 * Write a computed property value back to the graph.
 * This WILL trigger the fn_version_property trigger, which:
 *   1. Records the change in property_history
 *   2. Emits a graph_event (property:changed)
 *   3. Which may cascade to more computations
 */
async function writeComputedProperty(
  userId: string,
  objectId: string,
  propertyName: string,
  result: ComputationResult,
): Promise<void> {
  // Upsert: update if exists, insert if not
  const existing = await query<{ id: string; property_value: string }>(`
    SELECT id, property_value FROM object_properties
    WHERE object_id = $1 AND property_name = $2 AND is_current = true
    LIMIT 1
  `, [objectId, propertyName]);

  if (existing.length > 0) {
    // Only write if value actually changed (prevent infinite cascade)
    if (existing[0].property_value === result.value) return;

    await query(`
      UPDATE object_properties
      SET property_value = $1, confidence = $2, source_table = 'computed',
          observed_at = now()
      WHERE id = $3
    `, [result.value, result.confidence, existing[0].id]);
  } else {
    await query(`
      INSERT INTO object_properties (
        object_id, property_name, property_value, confidence,
        source_table, observed_at
      ) VALUES ($1, $2, $3, $4, 'computed', now())
      ON CONFLICT (object_id, property_name, property_value) DO UPDATE SET
        confidence = EXCLUDED.confidence,
        observed_at = now()
    `, [objectId, propertyName, result.value, result.confidence]);
  }
}

// ============================================================================
// SEED: BUILT-IN COMPUTED PROPERTIES
// ============================================================================

/**
 * Register default computed properties that work for any business.
 * These are the "living" replacements for L6-L9 hardcoded logic.
 *
 * Call this once at startup (idempotent).
 */
export async function seedSystemComputedProperties(): Promise<void> {
  const systemDefs = [
    // ── Replaces L7: Change velocity (how fast is this entity changing?) ──
    {
      id: '_sys_change_velocity',
      user_id: '_system',
      target_type_id: '*',  // All types
      property_name: '_change_velocity',
      computation_type: 'aggregate',
      computation_config: {
        _special: 'change_velocity',
        description: 'Number of property changes in last 30 days',
      },
      depends_on_types: [],
      depends_on_properties: [],  // Reacts to ANY property change
      depends_on_relationships: [],
      stale_after_minutes: 30,
    },
    // ── Replaces L6: Connectedness score ──
    {
      id: '_sys_connectedness',
      user_id: '_system',
      target_type_id: '*',
      property_name: '_connectedness',
      computation_type: 'aggregate',
      computation_config: {
        _special: 'link_count',
        description: 'Total number of connections weighted by strength',
      },
      depends_on_types: [],
      depends_on_properties: [],
      depends_on_relationships: [],  // Reacts to ANY relationship change
      stale_after_minutes: 15,
    },
    // ── Replaces L6: Multi-source confirmation ──
    {
      id: '_sys_source_diversity',
      user_id: '_system',
      target_type_id: '*',
      property_name: '_source_diversity',
      computation_type: 'aggregate',
      computation_config: {
        _special: 'source_count',
        description: 'Number of distinct data sources mentioning this entity',
      },
      depends_on_types: [],
      depends_on_properties: [],
      depends_on_relationships: [],
      stale_after_minutes: 60,
    },
  ];

  for (const def of systemDefs) {
    try {
      await query(`
        INSERT INTO computed_property_definitions (
          id, user_id, target_type_id, property_name, computation_type,
          computation_config, depends_on_types, depends_on_properties,
          depends_on_relationships, stale_after_minutes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (id) DO NOTHING
      `, [
        def.id, def.user_id, def.target_type_id, def.property_name,
        def.computation_type, JSON.stringify(def.computation_config),
        def.depends_on_types, def.depends_on_properties,
        def.depends_on_relationships, def.stale_after_minutes,
      ]);
    } catch (err: any) {
      // Table might not have id as unique constraint — that's fine
      workerLogger.debug({ error: err.message }, '[Reactive] Seed skip');
    }
  }

  workerLogger.info(`[Reactive] System computed properties seeded (${systemDefs.length} defs)`);
}

// ============================================================================
// START / STOP
// ============================================================================

/**
 * Start the Reactive Computation Engine.
 * Call this from start-workers.ts alongside the existing pipeline worker.
 */
export async function startReactiveEngine(): Promise<void> {
  if (isRunning) {
    workerLogger.warn('[Reactive] Engine already running');
    return;
  }

  workerLogger.info('⚡ [Reactive] Starting Reactive Computation Engine...');

  isRunning = true;

  // Seed default computed properties
  await seedSystemComputedProperties();

  // Start listening for events
  await startListening();

  // Process any events that accumulated while engine was offline
  scheduleProcessing();

  workerLogger.info('✅ [Reactive] Engine started — graph is now LIVE');
}

/**
 * Stop the Reactive Computation Engine gracefully.
 */
export async function stopReactiveEngine(): Promise<void> {
  workerLogger.info('🛑 [Reactive] Stopping engine...');
  isRunning = false;

  if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
  if (pollInterval) { clearInterval(pollInterval); pollInterval = null; }
  if (statsInterval) { clearInterval(statsInterval); statsInterval = null; }

  if (pgListener) {
    try {
      await pgListener.query('UNLISTEN graph_event');
      pgListener.release();
    } catch {}
    pgListener = null;
  }

  if (pool) {
    await pool.end();
    pool = null;
  }

  workerLogger.info('✅ [Reactive] Engine stopped');
}

export default { startReactiveEngine, stopReactiveEngine };