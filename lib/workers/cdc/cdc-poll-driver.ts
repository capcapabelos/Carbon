// lib/workers/cdc/cdc-poll-driver.ts
// The polling abstraction shared by the change-table (SQL Server) and LogMiner
// (Oracle) CDC mechanisms. Both are "poll a source on an interval, advance a
// cursor" — only the connection + the per-poll query differ. The generic
// cdc-poller owns the tick, the distributed lock, the due-set and the run-state
// updates; a PollDriver owns one mechanism's connections (cached per credential)
// and its single-poll logic.

import type { CdcSchemaCol } from './schema';

export type CdcPollStatus = 'ok' | 'idle' | 'retention';

export interface CdcPollResult {
  status: CdcPollStatus;
  /** The new cursor (mechanism-specific: SQL Server LSN hex / Oracle SCN), or null. */
  newCursor: string | null;
  count: number;
}

/** A streaming sync due for a poll (one row of the poller's due-set). */
export interface DuePollSync {
  id: string;
  workspace_id: string;
  credential_id: string;
  service: string;
  table_schema: string | null;
  table_name: string;
  confirmed_lsn: string | null;
  output_dataset_id: string;
  schema_columns: CdcSchemaCol[];
  config: Record<string, any> | null;
  run_id: string | null;
}

export interface PollDriver {
  /** Drain one poll for this sync. Throws on a transient error (after dropping
   *  its own cached connection); returns 'retention' when the cursor fell out of
   *  the source's retention window (the poller fails the run). */
  pollSync(sync: DuePollSync): Promise<CdcPollResult>;
  /** Close every cached connection (poller shutdown). */
  closeAll(): Promise<void>;
}
