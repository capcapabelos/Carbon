// lib/compute/reconcile-stats.test.ts
//
// N·2c — `row_count` deja de ser una copia y pasa a ser una proyección.
//
// Lo que se fija aquí no es «actualiza una columna»: son las CONTENCIONES, que es
// lo único que hace seguro que un job escriba sobre datos de producción.
//
//   · el cortacircuitos corta ANTES de escribir (no a mitad);
//   · `unknown` no es cero — no poder preguntar no es una respuesta;
//   · lo que no se puede derivar con garantía, no se toca (sin tabla, sin
//     publicar, o con delete files).

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Doble de Supabase: registra los updates, sirve los row_count de PG ────────
const updates: Array<{ id: string; payload: any }> = [];
let pgRowCounts: Record<string, number | null> = {};
let nativeIds: string[] = [];

function makeClient() {
  const from = (table: string) => {
    const chain: any = {
      select() { return chain; },
      eq(col: string, val: any) { chain._id = val; return chain; },
      in() { return chain; },
      limit() { return chain; },
      update(payload: any) {
        const p: any = Promise.resolve({ data: null, error: null });
        p.eq = (_c: string, id: string) => { updates.push({ id, payload }); return Promise.resolve({ error: null }); };
        return p;
      },
      then(res: any) {
        const data = table === 'dataset_transactions'
          ? nativeIds.map((id) => ({ dataset_id: id }))
          : Object.entries(pgRowCounts).map(([id, row_count]) => ({ id, row_count }));
        return Promise.resolve({ data, error: null }).then(res);
      },
    };
    return chain;
  };
  return { from };
}
vi.mock('@/lib/db/client', () => { const c = makeClient(); return { default: c, supabaseAdmin: c }; });

// ── El catálogo ──────────────────────────────────────────────────────────────
const statusMock = vi.fn();
vi.mock('@/lib/lakehouse/table-status-client', () => ({
  getTableStatus: (id: string) => statusMock(id),
}));

const { reconcileRowCounts } = await import('./reconcile-stats');

function ok(totalRecords: number, extra: Record<string, unknown> = {}) {
  return {
    tableExists: true, currentSnapshotId: 1, totalRecords, hasDeleteFiles: false,
    identifier: 'lake."ns"."ds_x"', namespace: 'ns', timestampMs: 1, snapshotCount: 1,
    totalFilesSize: 10, columns: ['a'], columnCount: 1, ...extra,
  };
}

beforeEach(() => {
  updates.length = 0;
  statusMock.mockReset();
  pgRowCounts = {};
  nativeIds = [];
});

describe('el caso sano', () => {
  it('no escribe nada cuando PG y el catálogo coinciden', async () => {
    nativeIds = ['a']; pgRowCounts = { a: 100 };
    statusMock.mockResolvedValue(ok(100));
    const s = await reconcileRowCounts({ dryRun: false });
    expect(s.results[0].verdict).toBe('match');
    expect(updates).toHaveLength(0);
  });
});

describe('la deriva', () => {
  it('la detecta y, aplicando, escribe el número del CATÁLOGO', async () => {
    nativeIds = ['a']; pgRowCounts = { a: 7 };
    statusMock.mockResolvedValue(ok(100));
    const s = await reconcileRowCounts({ dryRun: false });
    expect(s.results[0].verdict).toBe('drifted');
    expect(updates).toEqual([{ id: 'a', payload: { row_count: 100 } }]);
  });

  it('en dry-run la DETECTA pero no escribe', async () => {
    nativeIds = ['a']; pgRowCounts = { a: 7 };
    statusMock.mockResolvedValue(ok(100));
    const s = await reconcileRowCounts({ dryRun: true });
    expect(s.drifted).toBe(1);
    expect(s.applied).toBe(0);
    expect(updates).toHaveLength(0);
  });
});

describe('⭐ el cortacircuitos', () => {
  it('corta ANTES de escribir: la pasada se abandona entera, no a medias', async () => {
    nativeIds = ['a', 'b', 'c', 'd'];
    pgRowCounts = { a: 1, b: 1, c: 1, d: 1 };
    statusMock.mockResolvedValue(ok(999));
    const s = await reconcileRowCounts({ dryRun: false, maxDriftPerCycle: 2 });
    expect(s.tripped).toBe(true);
    expect(s.applied).toBe(0);
    // La prueba de que corta antes y no a mitad: CERO escrituras, no dos.
    expect(updates).toHaveLength(0);
  });

  it('no salta cuando la deriva está dentro del tope', async () => {
    nativeIds = ['a']; pgRowCounts = { a: 1 };
    statusMock.mockResolvedValue(ok(2));
    const s = await reconcileRowCounts({ dryRun: false, maxDriftPerCycle: 2 });
    expect(s.tripped).toBe(false);
    expect(updates).toHaveLength(1);
  });
});

describe('⭐ lo que NO se toca', () => {
  it('`unknown` NO es cero — no poder preguntar no es una respuesta', async () => {
    nativeIds = ['a']; pgRowCounts = { a: 500 };
    statusMock.mockRejectedValue(new Error('catálogo caído'));
    const s = await reconcileRowCounts({ dryRun: false });
    expect(s.results[0].verdict).toBe('unknown');
    expect(s.drifted).toBe(0);
    expect(updates).toHaveLength(0); // jamás poner 0 filas por no haber podido preguntar
  });

  it('sin tabla en el catálogo: se salta (no todos los row_count vienen de un snapshot)', async () => {
    nativeIds = ['a']; pgRowCounts = { a: 12 };
    statusMock.mockResolvedValue({ ...ok(0), tableExists: false });
    const s = await reconcileRowCounts({ dryRun: false });
    expect(s.results[0].verdict).toBe('skipped');
    expect(updates).toHaveLength(0);
  });

  it('tabla sin publicar: se salta', async () => {
    nativeIds = ['a']; pgRowCounts = { a: 12 };
    statusMock.mockResolvedValue({ ...ok(0), currentSnapshotId: null, totalRecords: null });
    const s = await reconcileRowCounts({ dryRun: false });
    expect(s.results[0].verdict).toBe('skipped');
    expect(updates).toHaveLength(0);
  });

  it('con delete files se salta: total-records puede no ser el conteo visible', async () => {
    nativeIds = ['a']; pgRowCounts = { a: 12 };
    statusMock.mockResolvedValue(ok(99, { hasDeleteFiles: true }));
    const s = await reconcileRowCounts({ dryRun: false });
    expect(s.results[0].verdict).toBe('skipped');
    expect(s.results[0].reason).toMatch(/merge-on-read/);
    expect(updates).toHaveLength(0);
  });

  it('NUNCA toca size_bytes — la sombra midió que no es el mismo número', async () => {
    nativeIds = ['a']; pgRowCounts = { a: 1 };
    statusMock.mockResolvedValue(ok(2));
    await reconcileRowCounts({ dryRun: false });
    for (const u of updates) expect(u.payload).not.toHaveProperty('size_bytes');
  });
});
