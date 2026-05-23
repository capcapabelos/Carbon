// lib/api-keys/_fake-supabase.ts
//
// Minimal in-memory fake of the supabase-js surface used by
// `lib/api-keys/service.ts`. Underscored so vitest doesn't pick it
// up as a test file. Modelled on `lib/ml/registry/_fake-supabase.ts`
// but trimmed to the chains this service actually calls:
//
//   from(t).select(cols).eq(c, v).maybeSingle()
//   from(t).select(cols).eq(c, v).eq(c, v).maybeSingle()
//   from(t).select(cols).eq(c, v).order(c, opts).returns<T>() (awaited)
//   from(t).select(cols).eq(c, v).returns<T>() (awaited)
//   from(t).insert(row).select(cols).single()
//   from(t).update(payload).eq(c, v) (awaited)
//
// Plus: `failNext(table, op, error)` to force a specific operation
// to surface a Supabase-shaped error. Used to exercise the catch
// branches in the service.

import type { SupabaseClient } from '@supabase/supabase-js';

export type FakeRow = Record<string, unknown>;
export interface FakeError { code?: string; message: string }

export interface FakeDb {
  client: SupabaseClient;
  rows: Record<string, FakeRow[]>;
  /** Force the next call against (table, op) to return an error. */
  failNext: (
    table: string,
    op: 'select' | 'insert' | 'update',
    error: FakeError,
  ) => void;
  /** Inject id/timestamps for the next insert. */
  nextDefaults: (table: string, defaults: FakeRow) => void;
}

interface PendingFailure {
  table: string;
  op: string;
  error: FakeError;
}

function nowIso(): string {
  return new Date().toISOString();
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
  for (const [table, list] of Object.entries(seed)) {
    rows[table] = list.map((r) => ({ ...r }));
  }
  const failures: PendingFailure[] = [];
  const defaultsByTable: Record<string, FakeRow[]> = {};
  const idCounters: Record<string, number> = {};

  function takeFailure(table: string, op: string): FakeError | null {
    const idx = failures.findIndex((f) => f.table === table && f.op === op);
    if (idx === -1) return null;
    const [f] = failures.splice(idx, 1);
    return f!.error;
  }

  function takeDefaults(table: string): FakeRow {
    const list = defaultsByTable[table];
    if (!list || list.length === 0) {
      idCounters[table] = (idCounters[table] ?? 0) + 1;
      return {
        id: `${table}-${String(idCounters[table]).padStart(4, '0')}`,
        created_at: nowIso(),
      };
    }
    return list.shift()!;
  }

  function from(table: string) {
    const filters: Record<string, unknown> = {};
    let orderCol: string | null = null;
    let orderAsc = true;
    let mode: 'list' | 'maybeSingle' | 'single' = 'list';

    function selectBuilder(): any {
      const b: any = {
        eq(col: string, val: unknown) {
          filters[col] = val;
          return b;
        },
        order(col: string, opts: { ascending?: boolean } = {}) {
          orderCol = col;
          orderAsc = opts.ascending ?? true;
          return b;
        },
        returns() { return b; },
        async maybeSingle() {
          mode = 'maybeSingle';
          return runRead();
        },
        async single() {
          mode = 'single';
          return runRead();
        },
        then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
          mode = 'list';
          return runRead().then(resolve, reject);
        },
      };
      return b;
    }

    async function runRead() {
      const failure = takeFailure(table, 'select');
      if (failure) return { data: null, error: failure };
      let result = rowsMatching(rows[table] ?? [], filters);
      if (orderCol) {
        const col = orderCol;
        const asc = orderAsc;
        result = [...result].sort((a, b) => {
          const av = a[col] as number | string;
          const bv = b[col] as number | string;
          if (av === bv) return 0;
          const cmp = av < bv ? -1 : 1;
          return asc ? cmp : -cmp;
        });
      }
      if (mode === 'maybeSingle') {
        return { data: result[0] ?? null, error: null };
      }
      if (mode === 'single') {
        if (result.length === 0) {
          return { data: null, error: { code: 'PGRST116', message: 'no rows' } };
        }
        return { data: result[0], error: null };
      }
      return { data: result, error: null };
    }

    return {
      select(_cols?: string) {
        return selectBuilder();
      },
      insert(payload: FakeRow) {
        return {
          select() {
            return {
              async single() {
                const failure = takeFailure(table, 'insert');
                if (failure) return { data: null, error: failure };
                const defaults = takeDefaults(table);
                const row = {
                  // sensible NULLs for the columns the service doesn't pass
                  last_used_at: null,
                  revoked_at: null,
                  scopes: ['*'],
                  ...defaults,
                  ...payload,
                };
                rows[table] = rows[table] ?? [];
                rows[table].push(row);
                return { data: row, error: null };
              },
            };
          },
        };
      },
      update(payload: FakeRow) {
        const upFilters: Record<string, unknown> = {};
        const upBuilder: any = {
          eq(col: string, val: unknown) {
            upFilters[col] = val;
            return upBuilder;
          },
          then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
            const failure = takeFailure(table, 'update');
            if (failure) return Promise.resolve({ error: failure }).then(resolve, reject);
            const matches = rowsMatching(rows[table] ?? [], upFilters);
            for (const r of matches) Object.assign(r, payload);
            return Promise.resolve({ error: null }).then(resolve, reject);
          },
        };
        return upBuilder;
      },
    };
  }

  const client = { from } as unknown as SupabaseClient;
  return {
    client,
    rows,
    failNext(table, op, error) {
      failures.push({ table, op, error });
    },
    nextDefaults(table, defaults) {
      defaultsByTable[table] = defaultsByTable[table] ?? [];
      defaultsByTable[table]!.push(defaults);
    },
  };
}
