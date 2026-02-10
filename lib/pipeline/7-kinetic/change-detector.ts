// lib/pipeline/7-kinetic/change-detector.ts
/**
 * L7: Change Detector
 * 
 * Detects changes in objects between pipeline runs.
 * Compares current object state against the last snapshot
 * to identify what changed, when, and by how much.
 * 
 * Types of changes:
 * - Property changes: value A → value B
 * - New relationships: new links appeared
 * - Strength changes: relationship got stronger/weaker
 * - Tag changes: new tags added or removed
 * 
 * Feeds into: trend-analyzer, anomaly-detector, timeline-builder
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface DetectedChange {
  object_id: string;
  change_type: 'property_changed' | 'property_added' | 'property_removed' |
               'link_added' | 'link_removed' | 'link_strengthened' |
               'tag_added' | 'tag_removed';
  field: string;
  old_value: string | null;
  new_value: string | null;
  delta?: number;
  detected_at: string;
}

export interface ChangeDetectionResult {
  object_id: string;
  changes: DetectedChange[];
  has_changes: boolean;
  snapshot_created: boolean;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Detect changes for a single object by comparing current state to last snapshot.
 * Creates a new snapshot after detection.
 */
export async function detectChanges(
  userId: string,
  objectId: string,
): Promise<ChangeDetectionResult> {
  const now = new Date().toISOString();
  const changes: DetectedChange[] = [];

  // 1. Get current state
  const currentState = await getCurrentState(objectId);
  if (!currentState) return { object_id: objectId, changes: [], has_changes: false, snapshot_created: false };

  // 2. Get last snapshot
  const { data: lastSnapshot } = await supabaseAdmin
    .from('object_snapshots')
    .select('snapshot_data, snapshot_at')
    .eq('object_id', objectId)
    .order('snapshot_at', { ascending: false })
    .limit(1)
    .single();

  if (lastSnapshot) {
    const previous = lastSnapshot.snapshot_data as Record<string, any>;

    // Compare properties
    for (const [key, newVal] of Object.entries(currentState.properties)) {
      const oldVal = previous.properties?.[key];
      if (oldVal === undefined) {
        changes.push({
          object_id: objectId, change_type: 'property_added',
          field: key, old_value: null, new_value: newVal, detected_at: now,
        });
      } else if (oldVal !== newVal) {
        const delta = isNumeric(oldVal) && isNumeric(newVal)
          ? parseFloat(newVal) - parseFloat(oldVal)
          : undefined;
        changes.push({
          object_id: objectId, change_type: 'property_changed',
          field: key, old_value: oldVal, new_value: newVal, delta, detected_at: now,
        });
      }
    }

    // Check removed properties
    for (const key of Object.keys(previous.properties || {})) {
      if (!(key in currentState.properties)) {
        changes.push({
          object_id: objectId, change_type: 'property_removed',
          field: key, old_value: previous.properties[key], new_value: null, detected_at: now,
        });
      }
    }

    // Compare link count
    const oldLinkCount = previous.link_count || 0;
    if (currentState.link_count > oldLinkCount) {
      changes.push({
        object_id: objectId, change_type: 'link_added',
        field: 'link_count', old_value: String(oldLinkCount), new_value: String(currentState.link_count),
        delta: currentState.link_count - oldLinkCount, detected_at: now,
      });
    } else if (currentState.link_count < oldLinkCount) {
      changes.push({
        object_id: objectId, change_type: 'link_removed',
        field: 'link_count', old_value: String(oldLinkCount), new_value: String(currentState.link_count),
        delta: currentState.link_count - oldLinkCount, detected_at: now,
      });
    }

    // Compare tags
    const oldTags = new Set<string>(previous.tags || []);
    const newTags = new Set<string>(currentState.tags);
    for (const tag of newTags) {
      if (!oldTags.has(tag)) {
        changes.push({
          object_id: objectId, change_type: 'tag_added',
          field: tag, old_value: null, new_value: tag, detected_at: now,
        });
      }
    }
    for (const tag of oldTags) {
      if (!newTags.has(tag)) {
        changes.push({
          object_id: objectId, change_type: 'tag_removed',
          field: tag, old_value: tag, new_value: null, detected_at: now,
        });
      }
    }
  }

  // 3. Create new snapshot
  await supabaseAdmin.from('object_snapshots').insert({
    user_id: userId,
    object_id: objectId,
    snapshot_data: currentState,
    snapshot_at: now,
  });

  return {
    object_id: objectId,
    changes,
    has_changes: changes.length > 0,
    snapshot_created: true,
  };
}

/**
 * Detect changes for all objects that have been updated since their last snapshot.
 */
export async function detectAllChanges(
  userId: string,
  limit: number = 50,
): Promise<{ objects_checked: number; total_changes: number }> {
  const { data: objects } = await supabaseAdmin
    .from('objects')
    .select('id, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(limit);

  let totalChanges = 0;

  for (const obj of objects || []) {
    const result = await detectChanges(userId, obj.id);
    totalChanges += result.changes.length;
  }

  return { objects_checked: (objects || []).length, total_changes: totalChanges };
}

// ============================================================================
// HELPERS
// ============================================================================

async function getCurrentState(objectId: string): Promise<{
  properties: Record<string, string>;
  tags: string[];
  link_count: number;
} | null> {
  const { data: props } = await supabaseAdmin
    .from('object_properties')
    .select('property_name, property_value')
    .eq('object_id', objectId);

  const { data: tags } = await supabaseAdmin
    .from('object_tags')
    .select('tag')
    .eq('object_id', objectId);

  const { count: linkCount } = await supabaseAdmin
    .from('object_links')
    .select('id', { count: 'exact', head: true })
    .or(`source_object_id.eq.${objectId},target_object_id.eq.${objectId}`);

  return {
    properties: Object.fromEntries((props || []).map(p => [p.property_name, p.property_value])),
    tags: (tags || []).map(t => t.tag),
    link_count: linkCount || 0,
  };
}

function isNumeric(val: string): boolean {
  return !isNaN(parseFloat(val)) && isFinite(parseFloat(val));
}