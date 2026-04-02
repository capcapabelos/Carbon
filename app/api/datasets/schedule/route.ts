// app/api/datasets/schedule/route.ts
/**
 * Per-dataset sync schedule API.
 *
 * Each dataset has its own sync_schedule (jsonb) column:
 *   { enabled, interval_minutes, configured_at, configured_by }
 *
 * PUT  /api/datasets/schedule
 *   Body: { userId, datasetId, syncSchedule }
 *   → Saves schedule to datasets.sync_schedule
 *   → Updates credential-level next_sync_at based on most aggressive dataset schedule
 *
 * The polling-scheduler picks up credentials whose next_sync_at <= NOW().
 * The credential-level interval is derived as the minimum across its datasets.
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function PUT(request: NextRequest) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, datasetId, syncSchedule } = body;
  if (!userId || !datasetId || !syncSchedule) {
    return NextResponse.json({ error: 'userId, datasetId, and syncSchedule required' }, { status: 400 });
  }

  const isEnabled = !!syncSchedule.enabled;
  const validSchedule = {
    enabled: isEnabled,
    interval_minutes: isEnabled ? Math.max(1, syncSchedule.interval_minutes || 30) : 0,
    configured_at: new Date().toISOString(),
    configured_by: 'user',
  };

  // ── 1. Save schedule to dataset ──
  const { error: dsErr } = await supabaseAdmin
    .from('datasets')
    .update({ sync_schedule: validSchedule })
    .eq('id', datasetId)
    .eq('user_id', userId);

  if (dsErr) {
    return NextResponse.json({ error: dsErr.message }, { status: 500 });
  }

  // ── 2. Get credential_id for this dataset ──
  const { data: ds } = await supabaseAdmin
    .from('datasets')
    .select('credential_id')
    .eq('id', datasetId)
    .eq('user_id', userId)
    .maybeSingle();

  if (!ds?.credential_id) {
    return NextResponse.json({ success: true, syncSchedule: validSchedule, message: 'Schedule saved (no credential to sync)' });
  }

  // ── 3. Derive credential-level schedule from all its datasets ──
  //    The credential uses the most aggressive (smallest) enabled interval.
  const { data: siblings } = await supabaseAdmin
    .from('datasets')
    .select('sync_schedule')
    .eq('credential_id', ds.credential_id)
    .eq('user_id', userId);

  let minInterval = 0;
  let anyEnabled = false;
  if (siblings) {
    for (const s of siblings) {
      const sc = s.sync_schedule as any;
      if (sc?.enabled === true && sc.interval_minutes > 0) {
        anyEnabled = true;
        if (minInterval === 0 || sc.interval_minutes < minInterval) {
          minInterval = sc.interval_minutes;
        }
      }
    }
  }

  // ── 4. Update credential-level schedule + next_sync_at ──
  const credSchedule = {
    enabled: anyEnabled,
    interval_minutes: minInterval,
    configured_at: new Date().toISOString(),
    configured_by: 'user',
  };

  let nextSyncAt: string;
  if (anyEnabled) {
    const jitter = Math.floor(Math.random() * 60_000);
    nextSyncAt = new Date(Date.now() + minInterval * 60_000 + jitter).toISOString();
  } else {
    nextSyncAt = '2099-01-01T00:00:00Z';
  }

  const { data: cred } = await supabaseAdmin
    .from('user_credentials')
    .select('metadata')
    .eq('id', ds.credential_id)
    .single();

  const updatedMeta = {
    ...((cred?.metadata as Record<string, any>) || {}),
    sync_schedule: credSchedule,
    adaptive_interval_minutes: minInterval || 0,
  };

  await supabaseAdmin
    .from('user_credentials')
    .update({ metadata: updatedMeta, next_sync_at: nextSyncAt })
    .eq('id', ds.credential_id);

  return NextResponse.json({
    success: true,
    syncSchedule: validSchedule,
    credentialSchedule: credSchedule,
    nextSyncAt,
  });
}
