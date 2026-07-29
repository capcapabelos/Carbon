// lib/compute/ratify-sweep.test.ts
//
// JOP · la PASADA de `ratify` — lo que va a correr solo, cada 5 minutos, sin que
// nadie mire.
//
// `ratifyTransaction` (ratify.test.ts) fija que un veredicto individual sea
// honesto. Aquí se fija lo que cambia cuando eso deja de ser una herramienta que
// alguien invoca y pasa a ser un job autónomo:
//
//   · el CORTACIRCUITOS — con la cola normalmente a cero, N abortos de golpe es
//     mucho más probable que sea un fallo sistémico (catálogo caído, namespace mal
//     resuelto, credenciales rotadas) que N escrituras realmente perdidas. Un
//     reconciliador que se equivoca en masa es peor que no tener reconciliador.
//   · el DRY-RUN — poder ver qué haría antes de dejarle hacerlo, con el veredicto
//     real y no simulado.
//
// Lo que NO se toca queda `open`, que es "no lo sé": el estado seguro.

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Doble del ledger, con cola configurable ──────────────────────────────────
let queueRows: any[] = [];
const updates: Array<{ table: string; payload: any }> = [];
const inserts: Array<{ table: string; payload: any }> = [];

vi.mock('@/lib/db/client', () => {
  const from = (table: string) => {
    const chain: any = {
      update(payload: any) {
        updates.push({ table, payload });
        const p: any = Promise.resolve({ data: null, error: null });
        p.eq = () => p;
        return p;
      },
      insert(payload: any) {
        inserts.push({ table, payload });
        return Promise.resolve({ data: null, error: null });
      },
      select() { return chain; },
      eq() { return chain; },
      lt() { return chain; },
      order() { return chain; },
      limit() { return chain; },
      maybeSingle: async () => ({ data: { id: 'log-1' }, error: null }),
      // La cola se lee awaiteando la propia cadena.
      then: (res: any) => res({ data: table === 'dataset_transactions' ? queueRows : [], error: null }),
    };
    return chain;
  };
  const client = { from };
  return { default: client, supabaseAdmin: client };
});

const statusMock = vi.fn();
vi.mock('@/lib/lakehouse/attribution-client', async (orig) => {
  const actual = await (orig() as Promise<any>);
  return { ...actual, getOperationStatus: (...a: unknown[]) => statusMock(...a) };
});

const { ratifyOpenTransactions, RATIFY_MAX_ABORTS_PER_CYCLE } = await import('./ratify');

const txns = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `txn-${i}`,
    dataset_id: `ds-${i}`,
    type: 'SNAPSHOT',
    created_at: new Date(0).toISOString(),
    metadata: { write_mode: 'replace', attributable: true },
  }));

/** Los `status` escritos sobre el ledger. */
const escritos = () =>
  updates.filter((u) => u.table === 'dataset_transactions').map((u) => u.payload?.status);

beforeEach(() => {
  queueRows = [];
  updates.length = 0;
  inserts.length = 0;
  statusMock.mockReset();
});

describe('cortacircuitos', () => {
  it('para al llegar al tope y NO escribe ni un aborto de más', async () => {
    queueRows = txns(8);
    statusMock.mockResolvedValue({ landed: false, tableExists: true, snapshotCount: 3 });

    const sweep = await ratifyOpenTransactions();

    expect(sweep.breakerTripped).toBe(true);
    expect(sweep.byVerdict.aborted).toBe(RATIFY_MAX_ABORTS_PER_CYCLE);
    // Lo importante NO es el contador del reporte, sino que no se ESCRIBIÓ de más.
    expect(escritos().filter((s) => s === 'aborted')).toHaveLength(RATIFY_MAX_ABORTS_PER_CYCLE);
    // Y lo que no se procesó sigue en la cola, es decir `open` = "no lo sé".
    expect(sweep.scanned).toBeLessThan(sweep.queued);
    expect(sweep.queued).toBe(8);
  });

  it('NO salta con muchos `committed`: solo los abortos lo arman', async () => {
    queueRows = txns(8);
    statusMock.mockResolvedValue({
      landed: true, tableExists: true, identifier: 'lake."ns"."t"', snapshotId: 9, totalRecords: '10',
    });

    const sweep = await ratifyOpenTransactions();

    expect(sweep.breakerTripped).toBe(false);
    expect(sweep.scanned).toBe(8);
    expect(sweep.byVerdict.committed).toBe(8);
  });

  it('NO salta cuando el catálogo no responde: eso es `unknown`, no aborto', async () => {
    // El modo de fallo que más importa: el catálogo caído NO puede parecer
    // "ninguna de estas escrituras aterrizó".
    queueRows = txns(8);
    statusMock.mockRejectedValue(new Error('ECONNREFUSED'));

    const sweep = await ratifyOpenTransactions();

    expect(sweep.byVerdict.unknown).toBe(8);
    expect(sweep.byVerdict.aborted).toBe(0);
    expect(sweep.breakerTripped).toBe(false);
    expect(escritos()).toHaveLength(0); // ni una escritura: quedan todas `open`
  });

  it('el tope es configurable por pasada', async () => {
    queueRows = txns(5);
    statusMock.mockResolvedValue({ landed: false, tableExists: true, snapshotCount: 1 });

    const sweep = await ratifyOpenTransactions({ maxAborts: 1 });

    expect(sweep.byVerdict.aborted).toBe(1);
    expect(sweep.breakerTripped).toBe(true);
  });
});

describe('dry-run', () => {
  it('da el veredicto REAL y no escribe nada', async () => {
    queueRows = txns(2);
    statusMock.mockResolvedValue({ landed: false, tableExists: true, snapshotCount: 2 });

    const sweep = await ratifyOpenTransactions({ dryRun: true });

    expect(sweep.dryRun).toBe(true);
    expect(sweep.byVerdict.aborted).toBe(2);       // el veredicto es real...
    expect(escritos()).toHaveLength(0);            // ...pero no se escribió
    expect(sweep.results[0].reason).toContain('[dry-run]');
  });

  it('en dry-run tampoco repara el sync_log de un committed', async () => {
    queueRows = txns(1);
    statusMock.mockResolvedValue({
      landed: true, tableExists: true, identifier: 'lake."ns"."t"', snapshotId: 5, totalRecords: '3',
    });

    const sweep = await ratifyOpenTransactions({ dryRun: true });

    expect(sweep.byVerdict.committed).toBe(1);
    expect(sweep.results[0].snapshotId).toBe(5);
    expect(updates).toHaveLength(0);
    expect(inserts).toHaveLength(0);
  });
});

describe('la cola', () => {
  it('vacía → barrido limpio, sin tocar el catálogo', async () => {
    queueRows = [];
    const sweep = await ratifyOpenTransactions();

    expect(sweep).toMatchObject({ queued: 0, scanned: 0, breakerTripped: false });
    expect(statusMock).not.toHaveBeenCalled();
  });

  it('las no atribuibles no consumen cupo del cortacircuitos', async () => {
    // Una txn anterior a la marca de operación es `unverifiable`, no un aborto:
    // no puede armar el cortacircuitos ni escribir nada.
    queueRows = txns(6).map((t) => ({ ...t, metadata: { write_mode: 'replace' } }));

    const sweep = await ratifyOpenTransactions();

    expect(sweep.byVerdict.unverifiable).toBe(6);
    expect(sweep.breakerTripped).toBe(false);
    expect(escritos()).toHaveLength(0);
    expect(statusMock).not.toHaveBeenCalled();
  });
});
