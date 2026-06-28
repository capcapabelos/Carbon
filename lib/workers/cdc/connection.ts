// lib/workers/cdc/connection.ts
// Source-database connection helpers for the CDC engine. Two connection
// shapes come off one decrypted credential:
//   • a normal pg.Pool — for the slot/publication lifecycle SQL, prerequisite
//     checks, table introspection, and the initial snapshot SELECT.
//   • a plain ClientConfig — handed to pg-logical-replication's
//     LogicalReplicationService (which adds replication:'database' itself) for
//     the WAL stream tail.
// Mirrors the credential decryption + pg.Pool config of the table-export
// engine (lib/workers/table-export/destination.ts) and the PostgreSQL adapter.

import crypto from 'crypto';
import { Pool } from 'pg';
import type { PoolConfig } from 'pg';
import { workerDb } from '@/lib/db/worker-pool';
import { CdcSyncError } from './errors';

export interface SourceCreds {
  host?: string;
  port?: number | string;
  user?: string;
  password?: string;
  database?: string;
  ssl?: boolean | Record<string, unknown>;
  [k: string]: unknown;
}

// AES-256-GCM credential decryption — identical scheme to
// lib/services/credentials.ts and the table-export worker.
export function decryptCredentials(encryptedData: unknown): SourceCreds {
  if (!encryptedData || typeof encryptedData !== 'object') {
    throw new CdcSyncError('credential_missing', 'Invalid encrypted credential');
  }
  const enc = encryptedData as Record<string, any>;
  if (!('iv' in enc) || !('data' in enc)) return enc as SourceCreds; // legacy plain JSON
  const key = process.env.CREDENTIALS_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET || 'default-dev-key-32-chars-long!!';
  const keyBuffer = crypto.scryptSync(key, 'salt', 32);
  const iv = Buffer.from(enc.iv, 'hex');
  const authTag = Buffer.from(enc.authTag, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuffer, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(enc.data, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return JSON.parse(decrypted) as SourceCreds;
}

// SSL: enabled by default ({rejectUnauthorized:false}, accepts self-signed) —
// matches postgresql-adapter / the table-export PostgreSQL writer. Opt out with
// an explicit ssl:false on the credential.
function sslOption(creds: SourceCreds): PoolConfig['ssl'] {
  if (creds.ssl === false) return false;
  if (creds.ssl && typeof creds.ssl === 'object') return creds.ssl as PoolConfig['ssl'];
  return { rejectUnauthorized: false };
}

/** A small pg.Pool to the source DB for setup SQL + the snapshot read.
 *  Kept small (max:2) — CDC is low-volume "human-scale" change traffic. */
export function createSourcePool(creds: SourceCreds): Pool {
  return new Pool({
    host: creds.host,
    port: creds.port ? Number(creds.port) : 5432,
    user: creds.user,
    password: creds.password,
    database: creds.database,
    ssl: sslOption(creds),
    max: 2,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 30_000,
    application_name: 'node-cdc',
  });
}

/** Load + decrypt a source credential, scoped by WORKSPACE (not created_by) —
 *  the source connection is a workspace resource, so a teammate's / scheduled
 *  activation resolves the same already-configured credential (table-export rule). */
export async function loadSourceCreds(credentialId: string, workspaceId: string): Promise<SourceCreds> {
  const r = await workerDb.query<{ encrypted_data: unknown }>(
    `SELECT encrypted_data FROM user_credentials WHERE id=$1 AND workspace_id=$2`,
    [credentialId, workspaceId],
  );
  if (!r.rows[0]) throw new CdcSyncError('credential_missing', 'Source credential not found in this workspace.');
  try { return decryptCredentials(r.rows[0].encrypted_data); }
  catch { throw new CdcSyncError('credential_missing', 'Source credential could not be decrypted.'); }
}

/** The clientConfig for pg-logical-replication's LogicalReplicationService.
 *  replication:'database' is required for the START_REPLICATION protocol; SSL
 *  is passed through so the replication connection honours the same trust as
 *  the snapshot connection. */
export function replicationClientConfig(creds: SourceCreds): Record<string, unknown> {
  return {
    host: creds.host,
    port: creds.port ? Number(creds.port) : 5432,
    user: creds.user,
    password: creds.password,
    database: creds.database,
    ssl: sslOption(creds),
    replication: 'database',
    application_name: 'node-cdc-stream',
  };
}
