// lib/workers/pipelines/dataset-write-strategies/_test-helpers.ts
// ═══════════════════════════════════════════════════════════════════
// Shared fixtures + mock builders for the strategy unit tests.
// Underscore-prefixed so vitest's auto-discovery + glob patterns
// (anything that matches `*.test.ts`) skip it; only the test files
// import from here directly.
//
// Mock approach: every strategy talks to PG through a single
// `client.query(sql, params)` interface. We capture the call list
// and let each test assert against the rendered SQL + the params it
// would have sent to a real DB. No actual SQL execution happens —
// that lives in Phase D once test-DB infrastructure exists.
// ═══════════════════════════════════════════════════════════════════

import { vi, type Mock } from 'vitest';
import type { PoolClient, QueryResult } from 'pg';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import type { WriteContext } from './types';
import type { DatasetOutputNodeSpec } from '../dataset-output-materialiser';

export interface CapturedCall {
  sql: string;
  params: unknown[];
}

export interface MockClientHandle {
  client: PoolClient;
  calls: CapturedCall[];
  queryMock: Mock;
}

/** Build a `PoolClient` stub whose `query` captures every call into
 *  `calls` and returns `responses[i]` for the i-th invocation. A
 *  single-element responses array is used for every call (simulates
 *  one big INSERT statement); pass an array to give different
 *  responses to sequential calls (rare in this layer). */
export function makeMockClient(
  responses: Array<Partial<QueryResult>> = [{ rowCount: 0, rows: [] }],
): MockClientHandle {
  const calls: CapturedCall[] = [];
  let i = 0;
  const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    const r = responses[Math.min(i, responses.length - 1)];
    i += 1;
    return {
      rowCount: r.rowCount ?? 0,
      rows: r.rows ?? [],
      command: 'SELECT',
      oid: 0,
      fields: [],
    };
  });
  return {
    client: { query: queryMock } as unknown as PoolClient,
    calls,
    queryMock,
  };
}

/** Single-source minimal `WriteContext` for strategy tests. Override
 *  any field per test — defaults are deliberately small so the SQL
 *  output stays short and easy to eyeball. */
export function makeCtx(overrides: Partial<WriteContext> = {}): WriteContext {
  const upstreamSchema: SchemaColumn[] = overrides.upstreamSchema ?? [
    { name: 'id',   type: 'Integer', nullable: false },
    { name: 'name', type: 'String',  nullable: true  },
  ];
  const outputSchema: SchemaColumn[] = overrides.outputSchema ?? upstreamSchema;
  const output: DatasetOutputNodeSpec = overrides.output ?? {
    outputId: 'out_1',
    name: 'test output',
    sourceDatasetId: 'src-ds',
  };
  return {
    client: overrides.client ?? makeMockClient().client,
    targetDatasetId:   overrides.targetDatasetId   ?? 'tgt-ds',
    sourceDatasetId:   overrides.sourceDatasetId   ?? 'src-ds',
    sourceTable:       overrides.sourceTable       ?? 'dataset_rows',
    primaryKeys:       overrides.primaryKeys       ?? [],
    transactionId:     overrides.transactionId     ?? 'txn-uuid',
    upstreamSchema,
    outputSchema,
    output,
  };
}
