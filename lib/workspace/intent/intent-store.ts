// ═══════════════════════════════════════════════════════════════════
// lib/workspace/intent/intent-store.ts
//
// INTENT STORE — The persistence layer for Ciro's understanding
// of purpose. Dual storage:
//
//   Supabase (canvas_intents table)
//     → Full JSON of the intent model
//     → Version history
//     → Query by user/canvas
//
//   Neo4j (CanvasIntent node + HAS_INTENT edge)
//     → Live in the organism graph
//     → Queryable alongside types, anomalies, pulses
//     → Enables graph-based reasoning about purpose
//
// The store is the SOURCE OF TRUTH. The model (intent-model.ts)
// builds and evolves intents. The store persists them.
// ═══════════════════════════════════════════════════════════════════

import type { CanvasIntent } from '../types';

// ============================================================================
// SUPABASE OPERATIONS
// ============================================================================

/**
 * Load the current intent for a canvas.
 * Returns null if no intent has been set yet (triggers onboarding).
 */
export async function loadIntent(
  userId: string,
  canvasId: string,
): Promise<StoredIntent | null> {
  try {
    const { supabaseAdmin } = await import('@/lib/db/client');
    const { data, error } = await supabaseAdmin
      .from('canvas_intents')
      .select('*')
      .eq('user_id', userId)
      .eq('canvas_id', canvasId)
      .order('version', { ascending: false })
      .limit(1)
      .single();

    if (error || !data) return null;

    return {
      id: data.id,
      userId: data.user_id,
      canvasId: data.canvas_id,
      intent: data.intent as CanvasIntent,
      version: data.version,
      source: data.source,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  } catch {
    return null;
  }
}

/**
 * Save or update an intent. Auto-increments version.
 * Every save creates a new version — intent evolution is tracked.
 */
export async function saveIntent(
  userId: string,
  canvasId: string,
  intent: CanvasIntent,
  source: IntentSource,
): Promise<StoredIntent | null> {
  try {
    const { supabaseAdmin } = await import('@/lib/db/client');

    // Get current version
    const { data: current } = await supabaseAdmin
      .from('canvas_intents')
      .select('version')
      .eq('user_id', userId)
      .eq('canvas_id', canvasId)
      .order('version', { ascending: false })
      .limit(1)
      .single();

    const nextVersion = (current?.version || 0) + 1;

    const { data, error } = await supabaseAdmin
      .from('canvas_intents')
      .insert({
        user_id: userId,
        canvas_id: canvasId,
        intent,
        version: nextVersion,
        source,
      })
      .select()
      .single();

    if (error || !data) {
      console.error('[IntentStore] Save failed:', error?.message);
      return null;
    }

    // Sync to Neo4j
    await syncIntentToGraph(userId, canvasId, intent, nextVersion);

    return {
      id: data.id,
      userId: data.user_id,
      canvasId: data.canvas_id,
      intent: data.intent as CanvasIntent,
      version: data.version,
      source: data.source,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  } catch (err) {
    console.error('[IntentStore] Save error:', err);
    return null;
  }
}

/**
 * Load intent version history — see how understanding evolved.
 */
export async function loadIntentHistory(
  userId: string,
  canvasId: string,
  limit: number = 10,
): Promise<IntentSnapshot[]> {
  try {
    const { supabaseAdmin } = await import('@/lib/db/client');
    const { data, error } = await supabaseAdmin
      .from('canvas_intents')
      .select('version, intent, source, created_at')
      .eq('user_id', userId)
      .eq('canvas_id', canvasId)
      .order('version', { ascending: false })
      .limit(limit);

    if (error || !data) return [];

    return data.map((row: any) => ({
      version: row.version,
      intent: row.intent as CanvasIntent,
      source: row.source,
      timestamp: row.created_at,
    }));
  } catch {
    return [];
  }
}

// ============================================================================
// NEO4J SYNC — Keep intent live in the organism graph
// ============================================================================

async function syncIntentToGraph(
  userId: string,
  canvasId: string,
  intent: CanvasIntent,
  version: number,
): Promise<void> {
  try {
    const { neo4jQuery } = await import('@/lib/db/neo4j');

    // Upsert CanvasIntent node linked to Canvas
    await neo4jQuery(
      `MATCH (c:Canvas {id: $canvasId, userId: $userId})
       MERGE (c)-[:HAS_INTENT]->(ci:CanvasIntent {canvasId: $canvasId})
       SET ci.primaryGoal = $primaryGoal,
           ci.domainContext = $domainContext,
           ci.confidenceLevel = $confidence,
           ci.autonomyLevel = $autonomy,
           ci.dataFrequency = $frequency,
           ci.urgencyProfile = $urgency,
           ci.version = $version,
           ci.secondaryGoals = $secondaryGoals,
           ci.constraints = $constraints,
           ci.openQuestions = $openQuestions,
           ci.inferredWorkflows = $inferredWorkflows,
           ci.updatedAt = datetime()`,
      {
        canvasId,
        userId,
        primaryGoal: intent.primaryGoal,
        domainContext: intent.domainContext,
        confidence: intent.confidenceLevel,
        autonomy: intent.autonomyLevel,
        frequency: intent.dataFrequency,
        urgency: intent.urgencyProfile,
        version,
        secondaryGoals: intent.secondaryGoals.join('|||'),
        constraints: intent.constraints.join('|||'),
        openQuestions: intent.openQuestions.join('|||'),
        inferredWorkflows: intent.inferredWorkflows.join('|||'),
      },
      'WRITE',
    );
  } catch (err) {
    console.error('[IntentStore] Neo4j sync failed:', err);
    // Non-fatal — Supabase is source of truth
  }
}

/**
 * Load intent directly from the graph (fast path, no Supabase round-trip).
 * Used by the consciousness system during evaluation loops.
 */
export async function loadIntentFromGraph(
  canvasId: string,
): Promise<CanvasIntent | null> {
  try {
    const { neo4jQuery } = await import('@/lib/db/neo4j');
    const rows = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:HAS_INTENT]->(ci:CanvasIntent)
       RETURN ci.primaryGoal AS primaryGoal,
              ci.domainContext AS domainContext,
              ci.confidenceLevel AS confidence,
              ci.autonomyLevel AS autonomy,
              ci.dataFrequency AS frequency,
              ci.urgencyProfile AS urgency,
              ci.secondaryGoals AS secondaryGoals,
              ci.constraints AS constraints,
              ci.openQuestions AS openQuestions,
              ci.inferredWorkflows AS inferredWorkflows,
              ci.version AS version`,
      { canvasId },
      'READ',
    );

    if (rows.length === 0) return null;
    const r = rows[0];

    return {
      primaryGoal: r.primaryGoal || '',
      secondaryGoals: splitPipe(r.secondaryGoals),
      constraints: splitPipe(r.constraints),
      domainContext: r.domainContext || '',
      dataFrequency: r.frequency || '',
      urgencyProfile: r.urgency || '',
      inferredWorkflows: splitPipe(r.inferredWorkflows),
      confidenceLevel: toNum(r.confidence),
      openQuestions: splitPipe(r.openQuestions),
      autonomyLevel: (toNum(r.autonomy) || 0) as 0 | 1 | 2,
    };
  } catch {
    return null;
  }
}

// ============================================================================
// TYPES
// ============================================================================

export type IntentSource =
  | 'onboarding'       // First-contact dialog
  | 'user_statement'   // User explicitly said their goal
  | 'conversation'     // Inferred from conversation
  | 'action_pattern'   // Inferred from what user does
  | 'ciro_refinement'  // Ciro asked a question and got an answer
  | 'system';          // System-level update

export interface StoredIntent {
  id: string;
  userId: string;
  canvasId: string;
  intent: CanvasIntent;
  version: number;
  source: IntentSource;
  createdAt: string;
  updatedAt: string;
}

export interface IntentSnapshot {
  version: number;
  intent: CanvasIntent;
  source: IntentSource;
  timestamp: string;
}

// ============================================================================
// HELPERS
// ============================================================================

function splitPipe(raw: any): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  return String(raw).split('|||').filter(Boolean);
}

function toNum(v: any): number {
  if (typeof v === 'number') return v;
  if (v?.low !== undefined) return Number(v.low ?? v);
  return Number(v) || 0;
}