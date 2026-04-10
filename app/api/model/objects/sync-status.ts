// app/api/model/objects/sync-status.ts
// ═══════════════════════════════════════════════════════════════════
// Object-sync job status, persisted in Redis.
// ═══════════════════════════════════════════════════════════════════
//
// The dataset → objects sync runs in the background after the user
// links a dataset (see route.ts PUT handler). Status lives in Redis so
// any process can read it (multi-instance safe) and so we don't need a
// schema migration on `object_types` to add a JSONB column.
//
// Key shape:  object-sync:{objectTypeId}
// TTL:        24h after the last update
//

import { getRedisConnection } from '@/lib/queues/redis';
import type { SyncResult, SyncProgress } from './sync';

const KEY_PREFIX = 'object-sync:';
const TTL_SECONDS = 24 * 3600;

export type SyncState = 'queued' | 'running' | 'done' | 'error';

export interface SyncStatus {
  state: SyncState;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  datasetId: string;
  progress?: SyncProgress;
  result?: SyncResult;
  error?: string;
}

function key(objectTypeId: string) {
  return `${KEY_PREFIX}${objectTypeId}`;
}

export async function setSyncStatus(objectTypeId: string, status: SyncStatus): Promise<void> {
  try {
    const redis = getRedisConnection();
    await redis.set(key(objectTypeId), JSON.stringify(status), 'EX', TTL_SECONDS);
  } catch (err) {
    // Status persistence is best-effort — never let it break the sync.
    console.warn('[sync-status] set failed:', (err as any)?.message);
  }
}

export async function getSyncStatus(objectTypeId: string): Promise<SyncStatus | null> {
  try {
    const redis = getRedisConnection();
    const raw = await redis.get(key(objectTypeId));
    if (!raw) return null;
    return JSON.parse(raw) as SyncStatus;
  } catch (err) {
    console.warn('[sync-status] get failed:', (err as any)?.message);
    return null;
  }
}

export async function patchSyncStatus(
  objectTypeId: string,
  patch: Partial<SyncStatus>,
): Promise<void> {
  const current = (await getSyncStatus(objectTypeId)) || {
    state: 'queued' as SyncState,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    datasetId: '',
  };
  await setSyncStatus(objectTypeId, {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  });
}
