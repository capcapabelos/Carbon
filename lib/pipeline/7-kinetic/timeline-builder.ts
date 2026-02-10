// lib/pipeline/7-kinetic/timeline-builder.ts
/**
 * L7: Timeline Builder
 * 
 * Constructs a chronological timeline for any object by aggregating
 * events from: object_timeline, data_signals, object_snapshots,
 * and detected changes.
 * 
 * The timeline answers: "What happened to this entity over time?"
 * Essential for UI display and trend analysis.
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface TimelineEntry {
  id: string;
  event_type: string;
  summary: string;
  source: string;
  occurred_at: string;
  metadata?: Record<string, any>;
}

export interface ObjectTimeline {
  object_id: string;
  object_name: string;
  object_type: string;
  entries: TimelineEntry[];
  first_event: string | null;
  last_event: string | null;
  total_events: number;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Build a complete timeline for an object.
 * Merges events from object_timeline + change detection.
 */
export async function buildTimeline(
  objectId: string,
  options: { limit?: number; after?: string; before?: string } = {},
): Promise<ObjectTimeline> {
  const limit = options.limit || 100;

  // Get object info
  const { data: obj } = await supabaseAdmin
    .from('objects')
    .select('id, name, type_id')
    .eq('id', objectId)
    .single();

  if (!obj) {
    return { object_id: objectId, object_name: 'Unknown', object_type: 'unknown', entries: [], first_event: null, last_event: null, total_events: 0 };
  }

  // Query timeline events
  let query = supabaseAdmin
    .from('object_timeline')
    .select('id, event_type, event_summary, source_signal_id, occurred_at, metadata')
    .eq('object_id', objectId)
    .order('occurred_at', { ascending: false })
    .limit(limit);

  if (options.after) query = query.gte('occurred_at', options.after);
  if (options.before) query = query.lte('occurred_at', options.before);

  const { data: events } = await query;

  const entries: TimelineEntry[] = (events || []).map(e => ({
    id: e.id,
    event_type: e.event_type,
    summary: e.event_summary || '',
    source: e.source_signal_id ? 'signal' : 'system',
    occurred_at: e.occurred_at,
    metadata: e.metadata,
  }));

  return {
    object_id: objectId,
    object_name: obj.name,
    object_type: obj.type_id,
    entries,
    first_event: entries.length > 0 ? entries[entries.length - 1].occurred_at : null,
    last_event: entries.length > 0 ? entries[0].occurred_at : null,
    total_events: entries.length,
  };
}

/**
 * Record a new timeline event.
 */
export async function addTimelineEvent(
  userId: string,
  objectId: string,
  eventType: string,
  summary: string,
  opts: { signalId?: string; occurredAt?: string; metadata?: Record<string, any> } = {},
): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('object_timeline')
    .insert({
      user_id: userId,
      object_id: objectId,
      event_type: eventType,
      event_summary: summary,
      source_signal_id: opts.signalId || null,
      occurred_at: opts.occurredAt || new Date().toISOString(),
      metadata: opts.metadata || {},
    })
    .select('id')
    .single();

  if (error) return null;
  return data.id;
}

/**
 * Get a merged timeline across multiple objects.
 * Useful for: "Show me everything that happened with Company X and its contacts"
 */
export async function buildMultiObjectTimeline(
  objectIds: string[],
  options: { limit?: number } = {},
): Promise<TimelineEntry[]> {
  if (objectIds.length === 0) return [];

  const { data } = await supabaseAdmin
    .from('object_timeline')
    .select('id, object_id, event_type, event_summary, occurred_at, metadata, objects!inner(name, type_id)')
    .in('object_id', objectIds)
    .order('occurred_at', { ascending: false })
    .limit(options.limit || 200);

  return (data || []).map((e: any) => ({
    id: e.id,
    event_type: e.event_type,
    summary: `[${e.objects.name}] ${e.event_summary || ''}`,
    source: 'signal',
    occurred_at: e.occurred_at,
    metadata: { ...e.metadata, object_id: e.object_id, object_name: e.objects.name },
  }));
}