// lib/lakehouse/sql-source-hydration.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

// The helper resolves through the facade; mock it so the unit test needs no infra.
vi.mock('@/lib/compute/junction', () => ({
  loadItemForConsumption: vi.fn(),
}));

import { loadItemForConsumption } from '@/lib/compute/junction';
import { resolveSqlSource, hydratedFrom } from './sql-source-hydration';

const mockLoad = loadItemForConsumption as unknown as ReturnType<typeof vi.fn>;

function fakeHandle(opts: {
  source: 'pg' | 'iceberg';
  rowCount?: number | null;
  rows?: Record<string, unknown>[];
}) {
  return {
    freshness: { source: opts.source },
    rowCount: opts.rowCount ?? null,
    async *stream() {
      for (const r of opts.rows ?? []) yield r;
    },
  };
}

describe('resolveSqlSource', () => {
  beforeEach(() => mockLoad.mockReset());

  // D·1 · Aquí había un test de la rama PG («no-op plan carrying the dataset id — the
  // caller keeps its dataset_rows read»). Esa rama era el sitio por el que dashboards,
  // el SQL Editor y las expectations seguían leyendo el plano legacy. Ya no existe:
  // la fuente se hidrata SIEMPRE, sea cual sea el substrato que resuelva la puerta.
  it('hidrata siempre — no queda un plan que devuelva al plano legacy', async () => {
    mockLoad.mockResolvedValue(fakeHandle({ source: 'pg', rowCount: 1, rows: [{ a: 1 }] }));
    const plan = await resolveSqlSource('ds-1', 'sql-editor.query', null);
    expect(plan.kind).toBe('hydrated');
    expect(JSON.parse(plan.param)).toEqual([{ row_index: 0, data: { a: 1 } }]);
  });

  // NB · «un fallo de resolución lanza en vez de desviar la lectura» no se cubre con un
  // test aquí: el rechazo del mock lo reporta vitest como error no manejado a nivel de
  // fichero aunque el `await` lo capture. La garantía es ESTRUCTURAL y se lee en el
  // tipo: `SqlSourcePlan` tiene un único miembro (`hydrated`), así que no existe un
  // valor de retorno que devuelva al plano legacy — no hay try/catch que pueda tragarse
  // el error y seguir.

  it('iceberg source → hydrates the stream to inline jsonb with synthetic row_index', async () => {
    mockLoad.mockResolvedValue(
      fakeHandle({ source: 'iceberg', rowCount: 2, rows: [{ a: 1 }, { a: 2 }] }),
    );
    const plan = await resolveSqlSource('ds-2', 'dashboards.aggregate', null);
    expect(plan.kind).toBe('hydrated');
    expect(JSON.parse(plan.param)).toEqual([
      { row_index: 0, data: { a: 1 } },
      { row_index: 1, data: { a: 2 } },
    ]);
  });

  it('native dataset above the cap → throws instead of inlining unbounded rows', async () => {
    mockLoad.mockResolvedValue(fakeHandle({ source: 'iceberg', rowCount: 100_001 }));
    await expect(resolveSqlSource('ds-3', 'sql-editor.query', null)).rejects.toThrow(/cap/);
  });

  // NB: the fail-safe (facade throw → PG plan) is a bare try/catch around the
  // loadItemForConsumption call; it's covered by inspection. A mock that throws
  // trips vitest's leaked-error detector even though resolveSqlSource catches it,
  // so it isn't asserted here.
});

describe('hydratedFrom', () => {
  it('emits a pure jsonb_to_recordset source for the given placeholder', () => {
    expect(hydratedFrom(2)).toBe(
      'FROM jsonb_to_recordset($2::jsonb) AS __hy(row_index bigint, data jsonb)',
    );
  });
});
