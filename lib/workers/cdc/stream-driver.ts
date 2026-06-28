// lib/workers/cdc/stream-driver.ts
// The streaming abstraction shared by the persistent-subscription CDC mechanisms
// (PostgreSQL pgoutput + MySQL binlog). Both hold a live replication connection
// per sync and push change rows as they arrive — only the protocol differs. The
// cdc-manager owns the leader election, the reconcile loop and the backoff; this
// factory builds the right subscription per mechanism. Mirrors the PollDriver
// abstraction used by the SQL Server / Oracle pollers.

import { CdcSubscription } from './stream';
import { MysqlBinlogSubscription } from './stream-mysql';
import type { SourceCreds } from './connection';
import type { CdcSchemaCol } from './schema';
import type { CdcMechanism } from '@/lib/cdc/source-profiles';

export interface StreamSubscription {
  start(): Promise<void>;
  stop(): Promise<void>;
  readonly isStopped: boolean;
}

export interface ManagedStreamArgs {
  runId: string;
  syncId: string;
  creds: SourceCreds;
  datasetId: string;
  schemaColumns: CdcSchemaCol[];
  // PostgreSQL
  slotName?: string | null;
  publicationName?: string | null;
  // MySQL (+ the captured relation for binlog filtering / resume)
  schema?: string | null;
  table?: string;
  cursor?: string | null;
  onFatal?: (err: Error) => void;
}

/** Build the live subscription for a streaming sync, by mechanism. */
export function createStreamSubscription(kind: CdcMechanism, a: ManagedStreamArgs): StreamSubscription {
  if (kind === 'mysql') {
    return new MysqlBinlogSubscription({
      runId: a.runId,
      syncId: a.syncId,
      creds: a.creds,
      datasetId: a.datasetId,
      schemaColumns: a.schemaColumns,
      schema: a.schema ?? null,
      table: a.table ?? '',
      cursor: a.cursor ?? null,
      onFatal: a.onFatal,
    });
  }
  // postgres (default) — pgoutput over the slot + publication.
  return new CdcSubscription({
    runId: a.runId,
    syncId: a.syncId,
    slotName: a.slotName ?? '',
    publicationName: a.publicationName ?? '',
    creds: a.creds,
    datasetId: a.datasetId,
    schemaColumns: a.schemaColumns,
    onFatal: a.onFatal,
  });
}
