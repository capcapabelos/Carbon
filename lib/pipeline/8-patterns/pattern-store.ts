// lib/pipeline/8-patterns/pattern-store.ts
/**
 * L8: Pattern Store
 * 
 * Persists discovered patterns and their evidence to the database.
 * Handles deduplication, expiration, and status management.
 * 
 * Patterns are the output of L8 — they represent discovered intelligence
 * that may or may not require action (that's L9's job).
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface PatternInput {
  user_id: string;
  pattern_type: 'relationship' | 'sequence' | 'anomaly' | 'opportunity' | 'risk' | 'trend' | 'cluster';
  title: string;
  description: string;
  confidence: number;
  priority: number;
  involves_object_ids: string[];
  evidence_signal_ids?: string[];
  evidence_object_ids?: string[];
  metadata?: Record<string, any>;
  expires_in_hours?: number;
}

export interface StoredPattern {
  id: string;
  user_id: string;
  pattern_type: string;
  title: string;
  description: string;
  confidence: number;
  priority: number;
  status: string;
  involves_object_ids: string[];
  created_at: string;
}

// ============================================================================
// CRUD
// ============================================================================

/**
 * Store a new pattern with its evidence.
 * Deduplicates: if a similar pattern already exists (same type + overlapping objects),
 * updates instead of creating a new one.
 */
export async function storePattern(input: PatternInput): Promise<StoredPattern | null> {
  // Check for duplicate
  const existing = await findSimilarPattern(input);
  if (existing) {
    return await updatePattern(existing.id, input);
  }

  const expiresAt = input.expires_in_hours
    ? new Date(Date.now() + input.expires_in_hours * 60 * 60 * 1000).toISOString()
    : null;

  const { data: pattern, error } = await supabaseAdmin
    .from('patterns')
    .insert({
      user_id: input.user_id,
      pattern_type: input.pattern_type,
      title: input.title,
      description: input.description,
      confidence: input.confidence,
      priority: input.priority,
      involves_object_ids: input.involves_object_ids,
      metadata: input.metadata || {},
      expires_at: expiresAt,
    })
    .select('*')
    .single();

  if (error || !pattern) {
    console.error('[PatternStore] Error storing pattern:', error?.message);
    return null;
  }

  // Store evidence
  const evidenceRecords: any[] = [];

  for (const signalId of input.evidence_signal_ids || []) {
    evidenceRecords.push({
      pattern_id: pattern.id,
      signal_id: signalId,
      evidence_type: 'source_signal',
    });
  }

  for (const objectId of input.evidence_object_ids || []) {
    evidenceRecords.push({
      pattern_id: pattern.id,
      object_id: objectId,
      evidence_type: 'related_object',
    });
  }

  if (evidenceRecords.length > 0) {
    await supabaseAdmin.from('pattern_evidence').insert(evidenceRecords);
  }

  return pattern;
}

/**
 * Store multiple patterns in a batch.
 */
export async function storePatternBatch(patterns: PatternInput[]): Promise<number> {
  let stored = 0;
  for (const p of patterns) {
    const result = await storePattern(p);
    if (result) stored++;
  }
  return stored;
}

// ============================================================================
// QUERIES
// ============================================================================

/**
 * Get active (non-expired, non-dismissed) patterns for a user.
 */
export async function getActivePatterns(
  userId: string,
  options: { type?: string; limit?: number; minPriority?: number } = {},
): Promise<StoredPattern[]> {
  let query = supabaseAdmin
    .from('patterns')
    .select('*')
    .eq('user_id', userId)
    .in('status', ['new', 'acknowledged'])
    .order('priority', { ascending: false })
    .order('confidence', { ascending: false })
    .limit(options.limit || 50);

  if (options.type) query = query.eq('pattern_type', options.type);
  if (options.minPriority) query = query.gte('priority', options.minPriority);

  // Exclude expired
  query = query.or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`);

  const { data } = await query;
  return data || [];
}

/**
 * Get patterns involving a specific object.
 */
export async function getPatternsForObject(
  userId: string,
  objectId: string,
): Promise<StoredPattern[]> {
  const { data } = await supabaseAdmin
    .from('patterns')
    .select('*')
    .eq('user_id', userId)
    .contains('involves_object_ids', [objectId])
    .in('status', ['new', 'acknowledged'])
    .order('priority', { ascending: false });

  return data || [];
}

/**
 * Update pattern status.
 */
export async function updatePatternStatus(
  patternId: string,
  status: 'acknowledged' | 'acted_upon' | 'dismissed',
): Promise<void> {
  await supabaseAdmin
    .from('patterns')
    .update({ status })
    .eq('id', patternId);
}

/**
 * Expire old patterns.
 */
export async function expirePatterns(): Promise<number> {
  const { data } = await supabaseAdmin
    .from('patterns')
    .update({ status: 'expired' })
    .lt('expires_at', new Date().toISOString())
    .in('status', ['new', 'acknowledged'])
    .select('id');

  return data?.length || 0;
}

// ============================================================================
// DEDUPLICATION
// ============================================================================

async function findSimilarPattern(input: PatternInput): Promise<StoredPattern | null> {
  if (input.involves_object_ids.length === 0) return null;

  // Look for patterns of same type that share >50% of involved objects
  const { data: candidates } = await supabaseAdmin
    .from('patterns')
    .select('*')
    .eq('user_id', input.user_id)
    .eq('pattern_type', input.pattern_type)
    .in('status', ['new', 'acknowledged'])
    .overlaps('involves_object_ids', input.involves_object_ids)
    .limit(10);

  if (!candidates) return null;

  for (const candidate of candidates) {
    const overlap = (candidate.involves_object_ids || []).filter(
      (id: string) => input.involves_object_ids.includes(id)
    ).length;
    const maxLen = Math.max(candidate.involves_object_ids.length, input.involves_object_ids.length);
    if (maxLen > 0 && overlap / maxLen > 0.5) {
      return candidate;
    }
  }

  return null;
}

async function updatePattern(patternId: string, input: PatternInput): Promise<StoredPattern | null> {
  const { data } = await supabaseAdmin
    .from('patterns')
    .update({
      title: input.title,
      description: input.description,
      confidence: input.confidence,
      priority: input.priority,
      involves_object_ids: input.involves_object_ids,
      metadata: input.metadata || {},
    })
    .eq('id', patternId)
    .select('*')
    .single();

  return data;
}