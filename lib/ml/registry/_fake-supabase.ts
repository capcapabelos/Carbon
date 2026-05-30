// lib/ml/registry/_fake-supabase.ts
//
// Test-only in-memory fake of the slice of supabase-js the registry
// service layer uses. Underscored so vitest doesn't pick it up as a
// test file.
//
// Supports the chained shapes we actually call:
//   from(t).select(cols).eq(c, v).maybeSingle()
//   from(t).select(cols).eq(c, v).eq(c, v).maybeSingle()
//   from(t).select(cols).eq(c, v).order(c, opts).limit(n).maybeSingle()
//   from(t).select(cols).eq(c, v).order(c, opts).limit(n).returns<T>() (awaited)
//   from(t).select(cols).eq(c, v).order(c, opts).returns<T>() (awaited)
//   from(t).insert(row).select(cols).single()
//   from(t).upsert(row, {onConflict}).select(cols).single()
//   from(t).update(payload).eq(c, v) (awaited)
//   from(t).delete().eq(c, v).eq(c, v) (awaited)
//
// Each test seeds rows per table, calls into a service function with
// the fake as the SupabaseClient, then asserts on rows / call records.

import type { SupabaseClient } from '@supabase/supabase-js';

export type FakeRow = Record<string, unknown>;

export interface FakeError {
  code?: string;
  message: string;
}

export interface InsertCall {
  table: string;
  payload: FakeRow;
}
export interface UpdateCall {
  table: string;
  payload: FakeRow;
  filters: Record<string, unknown>;
}
export interface DeleteCall {
  table: string;
  filters: Record<string, unknown>;
}
export interface UpsertCall {
  table: string;
  payload: FakeRow;
  onConflict: string | null;
}

export interface RpcCall {
  fn: string;
  params: Record<string, unknown>;
}

export type RpcHandler = (params: Record<string, unknown>) =>
  | { data: unknown; error: null }
  | { data: null; error: FakeError }
  | Promise<{ data: unknown; error: null } | { data: null; error: FakeError }>;

export interface FakeDb {
  client: SupabaseClient;
  rows: Record<string, FakeRow[]>;
  inserts: InsertCall[];
  updates: UpdateCall[];
  deletes: DeleteCall[];
  upserts: UpsertCall[];
  rpcCalls: RpcCall[];
  /** Force the next op against this table to return an error. */
  failNext: (table: string, op: 'select' | 'insert' | 'update' | 'delete' | 'upsert', error: FakeError) => void;
  /** Inject a fixed row for the next insert/upsert (id, timestamps, etc.). */
  nextDefaults: (table: string, defaults: FakeRow) => void;
  /** Register a handler for `db.rpc(fnName, params)`. */
  setRpcHandler: (fnName: string, handler: RpcHandler) => void;
}

interface PendingFailure {
  table: string;
  op: string;
  error: FakeError;
}

function nowIso(): string {
  return new Date().toISOString();
}

function genId(prefix: string, n: number): string {
  return `${prefix}-${n.toString().padStart(4, '0')}`;
}

function applyOrder<T extends FakeRow>(
  rows: T[],
  col: string,
  ascending: boolean,
): T[] {
  return [...rows].sort((a, b) => {
    const av = a[col] as number | string;
    const bv = b[col] as number | string;
    if (av === bv) return 0;
    const cmp = av < bv ? -1 : 1;
    return ascending ? cmp : -cmp;
  });
}

function rowsMatching(
  rows: FakeRow[],
  filters: Record<string, unknown>,
): FakeRow[] {
  return rows.filter((r) =>
    Object.entries(filters).every(([k, v]) => r[k] === v),
  );
}

export function makeFakeDb(seed: Record<string, FakeRow[]> = {}): FakeDb {
  const rows: Record<string, FakeRow[]> = {};
  for (const [table, list] of Object.entries(seed)) rows[table] = [...list];

  const inserts: InsertCall[] = [];
  const updates: UpdateCall[] = [];
  const deletes: DeleteCall[] = [];
  const upserts: UpsertCall[] = [];
  const failures: PendingFailure[] = [];
  const defaultsByTable: Record<string, FakeRow[]> = {};
  const idCounters: Record<string, number> = {};

  function takeFailure(table: string, op: string): FakeError | null {
    const idx = failures.findIndex((f) => f.table === table && f.op === op);
    if (idx === -1) return null;
    const [f] = failures.splice(idx, 1);
    return f.error;
  }

  function takeDefaults(table: string): FakeRow {
    const list = defaultsByTable[table];
    if (!list || list.length === 0) {
      idCounters[table] = (idCounters[table] ?? 0) + 1;
      return {
        id: genId(table, idCounters[table]),
        created_at: nowIso(),
        updated_at: nowIso(),
      };
    }
    return list.shift()!;
  }

  function from(table: string) {
    const filters: Record<string, unknown> = {};
    let orderCol: string | null = null;
    let orderAsc = true;
    let limit: number | null = null;
    let selectMode: 'maybeSingle' | 'single' | 'list' = 'list';

    // Range filters layered on top of the equality `filters` map.
    // Each entry is applied in order in runRead, so multiple .gte/.lt
    // calls compose like the real client.
    const rangeFilters: Array<(row: FakeRow) => boolean> = [];

    function selectBuilder(): any {
      const builder: any = {
        eq(col: string, val: unknown) {
          filters[col] = val;
          return builder;
        },
        gte(col: string, val: string | number) {
          rangeFilters.push((row) => {
            const cell = row[col];
            if (typeof cell !== typeof val) return false;
            return (cell as string | number) >= val;
          });
          return builder;
        },
        lt(col: string, val: string | number) {
          rangeFilters.push((row) => {
            const cell = row[col];
            if (typeof cell !== typeof val) return false;
            return (cell as string | number) < val;
          });
          return builder;
        },
        order(col: string, opts: { ascending?: boolean } = {}) {
          orderCol = col;
          orderAsc = opts.ascending ?? true;
          return builder;
        },
        limit(n: number) {
          limit = n;
          return builder;
        },
        returns() {
          return builder;
        },
        async maybeSingle() {
          selectMode = 'maybeSingle';
          return runRead();
        },
        async single() {
          selectMode = 'single';
          return runRead();
        },
        then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
          // Awaiting the builder directly: resolves with array.
          selectMode = 'list';
          return runRead().then(resolve, reject);
        },
      };
      return builder;
    }

    async function runRead() {
      const failure = takeFailure(table, 'select');
      if (failure) return { data: null, error: failure };

      let result = rowsMatching(rows[table] ?? [], filters);
      for (const f of rangeFilters) result = result.filter(f);
      if (orderCol) result = applyOrder(result, orderCol, orderAsc);
      if (limit !== null) result = result.slice(0, limit);

      if (selectMode === 'maybeSingle') {
        return { data: result[0] ?? null, error: null };
      }
      if (selectMode === 'single') {
        if (result.length === 0) {
          return { data: null, error: { code: 'PGRST116', message: 'no rows' } };
        }
        return { data: result[0], error: null };
      }
      return { data: result, error: null };
    }

    return {
      select() {
        return selectBuilder();
      },
      insert(payload: FakeRow) {
        inserts.push({ table, payload });
        return {
          select() {
            return {
              async single() {
                const failure = takeFailure(table, 'insert');
                if (failure) return { data: null, error: failure };
                const defaults = takeDefaults(table);
                const row = { ...defaults, ...payload };
                rows[table] = rows[table] ?? [];
                rows[table].push(row);
                return { data: row, error: null };
              },
            };
          },
        };
      },
      upsert(payload: FakeRow, opts: { onConflict?: string } = {}) {
        upserts.push({ table, payload, onConflict: opts.onConflict ?? null });
        return {
          select() {
            return {
              async single() {
                const failure = takeFailure(table, 'upsert');
                if (failure) return { data: null, error: failure };

                const conflictKeys = (opts.onConflict ?? '')
                  .split(',')
                  .map((k) => k.trim())
                  .filter(Boolean);

                rows[table] = rows[table] ?? [];

                if (conflictKeys.length > 0) {
                  const idx = rows[table].findIndex((r) =>
                    conflictKeys.every((k) => r[k] === payload[k]),
                  );
                  if (idx !== -1) {
                    const merged = {
                      ...rows[table][idx],
                      ...payload,
                      updated_at: nowIso(),
                    };
                    rows[table][idx] = merged;
                    return { data: merged, error: null };
                  }
                }

                const defaults = takeDefaults(table);
                const row = { ...defaults, ...payload };
                rows[table].push(row);
                return { data: row, error: null };
              },
            };
          },
        };
      },
      update(payload: FakeRow) {
        const updateFilters: Record<string, unknown> = {};
        const updateBuilder: any = {
          eq(col: string, val: unknown) {
            updateFilters[col] = val;
            return updateBuilder;
          },
          then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
            updates.push({ table, payload, filters: { ...updateFilters } });
            const failure = takeFailure(table, 'update');
            if (failure) return Promise.resolve({ error: failure }).then(resolve, reject);
            const matches = rowsMatching(rows[table] ?? [], updateFilters);
            for (const r of matches) Object.assign(r, payload, { updated_at: nowIso() });
            return Promise.resolve({ error: null }).then(resolve, reject);
          },
        };
        return updateBuilder;
      },
      delete() {
        const delFilters: Record<string, unknown> = {};
        const delBuilder: any = {
          eq(col: string, val: unknown) {
            delFilters[col] = val;
            return delBuilder;
          },
          then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
            deletes.push({ table, filters: { ...delFilters } });
            const failure = takeFailure(table, 'delete');
            if (failure) return Promise.resolve({ error: failure }).then(resolve, reject);
            rows[table] = (rows[table] ?? []).filter(
              (r) => !Object.entries(delFilters).every(([k, v]) => r[k] === v),
            );
            return Promise.resolve({ error: null }).then(resolve, reject);
          },
        };
        return delBuilder;
      },
    };
  }

  const rpcCalls: RpcCall[] = [];
  const rpcHandlers: Record<string, RpcHandler> = {};

  async function rpc(fnName: string, params: Record<string, unknown>) {
    rpcCalls.push({ fn: fnName, params });
    const handler = rpcHandlers[fnName];
    if (!handler) {
      return {
        data: null,
        error: { message: `[fake-supabase] no handler registered for rpc('${fnName}')` },
      };
    }
    return handler(params);
  }

  const client: any = {
    from,
    rpc,
  };

  return {
    client: client as SupabaseClient,
    rows,
    inserts,
    updates,
    deletes,
    upserts,
    rpcCalls,
    failNext(table, op, error) {
      failures.push({ table, op, error });
    },
    nextDefaults(table, defaults) {
      defaultsByTable[table] = defaultsByTable[table] ?? [];
      defaultsByTable[table].push(defaults);
    },
    setRpcHandler(fnName, handler) {
      rpcHandlers[fnName] = handler;
    },
  };
}
