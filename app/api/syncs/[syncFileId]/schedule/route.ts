// app/api/syncs/[syncFileId]/schedule/route.ts
/**
 * Per-sync schedule API (Camino Z).
 *
 * Replaces the legacy `/api/datasets/schedule` endpoint, which keyed schedule
 * config off a dataset id (and therefore couldn't address a sync directly).
 *
 * The schedule lives on the sync item itself:
 *   file_items.metadata.schedule = {
 *     enabled,
 *     intervalMinutes,
 *     time?,        // HH:mm — optional start anchor (local to `timezone`)
 *     timezone?,    // IANA TZ id, e.g. "Europe/Madrid"
 *     configuredAt,
 *     configuredBy,
 *   }
 *   file_items.metadata.nextSyncAt = ISO timestamp the scheduler watches.
 *
 * The polling scheduler's `getDueSyncFiles()` (lib/db/worker-pool.ts, the
 * Railway worker deployment) reads this same `file_items`/kind='sync' model
 * via raw SQL (`pg`, not the Supabase client) — a schedule saved here is
 * picked up by the next cron tick. The credential id it needs for the
 * `user_credentials` JOIN is a metaobject key (`metadata.credentialId`), not
 * a column, so that query casts `(metadata->>'credentialId')::uuid`.
 *

 * Start anchor semantics:
 *   • If `time` (and optionally `timezone`) is provided, the FIRST `nextSyncAt`
 *     is aligned to the next occurrence of that local time. After the first
 *     run, `nextSyncAt` is purely interval-based (now + intervalMinutes), so
 *     drift is bounded by jitter, not by timezone math on every tick.
 *   • If `time` is omitted, the first `nextSyncAt` is `now + intervalMinutes`.
 *
 * Disable semantics:
 *   • `enabled: false` writes the schedule (so the UI remembers the config)
 *     but sets `nextSyncAt = null`. The scheduler's WHERE clause filters by
 *     `enabled = true`, so a disabled sync is invisible to the cron tick but
 *     still runnable via the "Run now" button (triggerFullSync).
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

type Unit = 'minutes' | 'hours' | 'days' | 'weeks' | 'months';

interface SchedulePayload {
  enabled: boolean;
  interval: number;
  unit: Unit;
  time?: string;
  timezone?: string;
}

const UNIT_TO_MINUTES: Record<Unit, number> = {
  minutes: 1,
  hours: 60,
  days: 60 * 24,
  weeks: 60 * 24 * 7,
  months: 60 * 24 * 30, // approximate; users on monthly cadence don't care about leap days
};

function unitToMinutes(unit: Unit, interval: number): number {
  const mult = UNIT_TO_MINUTES[unit] ?? 1;
  return Math.max(1, Math.floor(interval * mult));
}

/**
 * Compute the first `nextSyncAt` honoring an optional `time` start anchor.
 *
 * If `time` is provided, find the next occurrence of that wall-clock time in
 * the user's timezone. We do the math against UTC by translating the user's
 * "now in TZ" using `Intl.DateTimeFormat`, which is safe in Node 18+ and
 * doesn't require a timezone library.
 *
 * Without an anchor, fall back to `now + intervalMinutes + jitter`.
 */
function computeFirstNextSyncAt(
  intervalMinutes: number,
  time?: string,
  timezone?: string,
): Date {
  const jitterMs = Math.floor(Math.random() * 60_000);

  if (!time) {
    return new Date(Date.now() + intervalMinutes * 60_000 + jitterMs);
  }

  // Parse "HH:mm" — fail open to plain interval if malformed
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!m) {
    return new Date(Date.now() + intervalMinutes * 60_000 + jitterMs);
  }
  const targetH = Math.min(23, Math.max(0, parseInt(m[1], 10)));
  const targetMin = Math.min(59, Math.max(0, parseInt(m[2], 10)));
  const tz = timezone || 'UTC';

  // Get the user's "now" components in their timezone
  let parts: Record<string, string>;
  try {
    parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
        .formatToParts(new Date())
        .filter(p => p.type !== 'literal')
        .map(p => [p.type, p.value])
    );
  } catch {
    return new Date(Date.now() + intervalMinutes * 60_000 + jitterMs);
  }

  const localY = parseInt(parts.year, 10);
  const localMo = parseInt(parts.month, 10) - 1;
  const localD = parseInt(parts.day, 10);
  const localH = parseInt(parts.hour === '24' ? '0' : parts.hour, 10);
  const localMin = parseInt(parts.minute, 10);

  // Compute the offset between "this local instant" and the actual UTC now.
  // That offset lets us convert any future local instant to UTC without a TZ lib.
  const localAsUtc = Date.UTC(localY, localMo, localD, localH, localMin, 0);
  const tzOffsetMs = localAsUtc - Date.now();

  // Build the next anchor in local time: today at HH:mm; if it has already
  // passed, push to tomorrow.
  let anchorLocalAsUtc = Date.UTC(localY, localMo, localD, targetH, targetMin, 0);
  if (anchorLocalAsUtc <= localAsUtc) {
    anchorLocalAsUtc = Date.UTC(localY, localMo, localD + 1, targetH, targetMin, 0);
  }

  const nextSyncAtMs = anchorLocalAsUtc - tzOffsetMs + jitterMs;
  return new Date(nextSyncAtMs);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ syncFileId: string }> },
) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { syncFileId } = await params;
  if (!syncFileId) {
    return NextResponse.json({ error: 'syncFileId required' }, { status: 400 });
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { schedule } = body as { schedule?: SchedulePayload };
  if (!schedule) {
    return NextResponse.json({ error: 'schedule required' }, { status: 400 });
  }
  if (typeof schedule.enabled !== 'boolean' || typeof schedule.interval !== 'number' || !schedule.unit) {
    return NextResponse.json({ error: 'schedule must have { enabled, interval, unit }' }, { status: 400 });
  }

  // ── 1. Verify the sync item belongs to the user and is active ──
  const { data: syncFile, error: lookupErr } = await supabaseAdmin
    .from('file_items')
    .select('id, created_by, kind, trash_status, metadata')
    .eq('id', syncFileId)
    .single();

  if (lookupErr || !syncFile) {
    return NextResponse.json({ error: 'Sync file not found' }, { status: 404 });
  }
  if (syncFile.kind !== 'sync' || syncFile.trash_status !== 'active') {
    return NextResponse.json({ error: 'Not an active sync file' }, { status: 400 });
  }
  if (syncFile.created_by !== userId) {
    return NextResponse.json({ error: 'Sync file does not belong to user' }, { status: 403 });
  }

  // ── 2. Compute schedule + nextSyncAt ──
  const intervalMinutes = unitToMinutes(schedule.unit, schedule.interval);
  const persistedSchedule = {
    enabled: schedule.enabled,
    interval: schedule.interval,
    unit: schedule.unit,
    intervalMinutes,
    time: schedule.time || null,
    timezone: schedule.timezone || null,
    configuredAt: new Date().toISOString(),
    configuredBy: 'user',
  };

  const nextSyncAt = schedule.enabled
    ? computeFirstNextSyncAt(intervalMinutes, schedule.time, schedule.timezone).toISOString()
    : null;

  // ── 3. Merge into the sync file's metadata jsonb ──
  // We want to preserve every other key (selectedTables, syncConfig,
  // outputFolder, lastFullSync, etc.) so we read-modify-write here. The
  // worker-pool helper does jsonb concat which would also work, but the
  // route already has the row in hand from step 1.
  const updatedMeta = {
    ...((syncFile.metadata as Record<string, any>) || {}),
    schedule: persistedSchedule,
    nextSyncAt,
  };

  const { error: updateErr } = await supabaseAdmin
    .from('file_items')
    .update({ metadata: updatedMeta })
    .eq('id', syncFileId)
    ;

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    schedule: persistedSchedule,
    nextSyncAt,
  });
}
