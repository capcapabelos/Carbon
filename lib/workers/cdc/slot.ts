// lib/workers/cdc/slot.ts
// PostgreSQL logical-replication lifecycle on the SOURCE database: prerequisite
// checks, the per-sync replication slot (pgoutput plugin) and publication, plus
// teardown. The slot is the persistent LSN cursor — it pins the source WAL
// until consumed, so it MUST be dropped when a sync is deleted, or the
// customer's WAL grows unbounded. All operations run over a normal pg.Pool;
// only the WAL *stream* (pg-logical-replication, see stream.ts) needs a
// replication-mode connection.

import type { Pool } from 'pg';
import { CdcSyncError } from './errors';
import { quoteIdent, quoteRelation } from './schema';

export interface SlotInfo {
  active: boolean;
  confirmedLsn: string | null;
  plugin: string | null;
}

export interface EnsureSlotResult {
  /** true when this call created the slot (→ an initial snapshot is needed). */
  created: boolean;
  /** Consistent-point LSN returned at creation (null when the slot pre-existed). */
  snapshotLsn: string | null;
  /** Whether the (pre-existing) slot is currently held by a consumer. */
  active: boolean;
}

/** Fail fast if the source isn't configured for logical replication. The DBA
 *  has to fix this (wal_level=logical needs a restart) — surface it clearly. */
export async function assertPrerequisites(pool: Pool): Promise<void> {
  let walLevel: string;
  try {
    const r = await pool.query<{ wal_level: string }>(`SHOW wal_level`);
    walLevel = r.rows[0]?.wal_level ?? '';
  } catch (err: any) {
    throw new CdcSyncError('connection_failed', `Could not reach the source database: ${err?.message ?? 'unknown error'}`);
  }
  if (walLevel !== 'logical') {
    throw new CdcSyncError(
      'prerequisite_failed',
      `The source database has wal_level='${walLevel}', but CDC needs wal_level='logical'. Set it in postgresql.conf (plus max_replication_slots / max_wal_senders ≥ 1 per active sync) and restart Postgres.`,
    );
  }
}

/** Read a slot's current state, or null if it doesn't exist. */
export async function slotInfo(pool: Pool, slotName: string): Promise<SlotInfo | null> {
  const r = await pool.query<{ active: boolean; confirmed_lsn: string | null; plugin: string | null }>(
    `SELECT active, confirmed_flush_lsn::text AS confirmed_lsn, plugin
       FROM pg_replication_slots WHERE slot_name = $1`,
    [slotName],
  );
  if (r.rows.length === 0) return null;
  return { active: r.rows[0].active, confirmedLsn: r.rows[0].confirmed_lsn, plugin: r.rows[0].plugin };
}

/** Create the slot (pgoutput) if absent, returning its consistent snapshot
 *  LSN; otherwise reuse the existing slot and resume from its confirmed LSN. */
export async function ensureSlot(pool: Pool, slotName: string): Promise<EnsureSlotResult> {
  const existing = await slotInfo(pool, slotName);
  if (existing) {
    return { created: false, snapshotLsn: null, active: existing.active };
  }
  try {
    const r = await pool.query<{ lsn: string }>(
      `SELECT lsn::text AS lsn FROM pg_create_logical_replication_slot($1, 'pgoutput')`,
      [slotName],
    );
    return { created: true, snapshotLsn: r.rows[0]?.lsn ?? null, active: false };
  } catch (err: any) {
    // 42710 = slot raced into existence between our check and create → reuse it.
    if (err?.code === '42710') {
      const again = await slotInfo(pool, slotName);
      return { created: false, snapshotLsn: null, active: again?.active ?? false };
    }
    throw err; // mapped by asCdcSyncError (53400 → slot_failed, 55000 → prerequisite_failed, …)
  }
}

/** Ensure the publication exists and covers the captured table. With
 *  autoCreate the engine creates `CREATE PUBLICATION … FOR TABLE schema.table`;
 *  otherwise the named publication must already exist (and include the table). */
export async function ensurePublication(
  pool: Pool,
  pubName: string,
  schema: string | null | undefined,
  table: string,
  autoCreate: boolean,
): Promise<void> {
  const exists = await pool.query<{ one: number }>(`SELECT 1 AS one FROM pg_publication WHERE pubname = $1`, [pubName]);

  if (exists.rows.length === 0) {
    if (!autoCreate) {
      throw new CdcSyncError(
        'publication_failed',
        `Publication "${pubName}" was not found on the source. Create it (CREATE PUBLICATION ${quoteIdent(pubName)} FOR TABLE ${quoteRelation(schema, table)};) or enable "Auto-create publication".`,
      );
    }
    try {
      await pool.query(`CREATE PUBLICATION ${quoteIdent(pubName)} FOR TABLE ${quoteRelation(schema, table)}`);
    } catch (err: any) {
      if (err?.code !== '42710') throw err; // someone else created it concurrently → fine
    }
    return;
  }

  // Publication exists — verify the captured table is in it (best-effort; a
  // FOR ALL TABLES publication returns no rows in pg_publication_tables but
  // still covers it, so a miss is a warning-grade guard, not a hard failure
  // unless we auto-manage it).
  const inPub = await pool.query<{ one: number }>(
    `SELECT 1 AS one FROM pg_publication_tables
       WHERE pubname = $1 AND schemaname = COALESCE($2, 'public') AND tablename = $3`,
    [pubName, schema ?? null, table],
  );
  if (inPub.rows.length === 0 && autoCreate) {
    try {
      await pool.query(`ALTER PUBLICATION ${quoteIdent(pubName)} ADD TABLE ${quoteRelation(schema, table)}`);
    } catch (err: any) {
      // 42710 duplicate / 0A000 (FOR ALL TABLES can't ADD) → already covered.
      if (err?.code !== '42710' && err?.code !== '0A000' && err?.code !== '42P16') throw err;
    }
  }
}

/** Drop the slot (teardown). A still-active slot can't be dropped — the caller
 *  must stop the subscription first. Absent slot is a no-op. */
export async function dropSlot(pool: Pool, slotName: string): Promise<void> {
  const info = await slotInfo(pool, slotName);
  if (!info) return;
  await pool.query(`SELECT pg_drop_replication_slot($1)`, [slotName]);
}

/** Drop a publication we own (teardown). Safe no-op if absent. */
export async function dropPublication(pool: Pool, pubName: string): Promise<void> {
  await pool.query(`DROP PUBLICATION IF EXISTS ${quoteIdent(pubName)}`);
}
