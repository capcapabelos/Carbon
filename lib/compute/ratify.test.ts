// lib/compute/ratify.test.ts
//
// JOP · `ratify` — el verbo que pregunta al catálogo.
//
// Lo que se fija aquí NO es "la función devuelve lo esperado": es la REGLA que
// hace que el protocolo entero sea honesto —
//
//   `ratify` es el ÚNICO sitio autorizado a escribir 'aborted', porque es el
//   único que puede DEMOSTRARLO. Y solo lo escribe cuando la autoridad se lo dijo.
//
// Los dos modos de fallo que estos tests protegen son asimétricos:
//   · escribir 'aborted' sin haber preguntado → se declara muerta una escritura
//     que sí aterrizó, y sus filas quedan invisibles para siempre. IRRECUPERABLE.
//   · dejar una txn 'open' de más → alguien la mira otra vez. Recuperable.
// Por eso, ante la duda, siempre 'open'.

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Doble del ledger: registra los updates y sirve lo que se le diga ──────────
interface Update { table: string; payload: any }
const updates: Update[] = [];
const inserts: Update[] = [];
let syncLogRow: any = null;
let updateError: { message: string } | null = null;

vi.mock('@/lib/db/client', () => {
  const from = (table: string) => {
    const chain: any = {
      update(payload: any) {
        updates.push({ table, payload });
        const p: any = Promise.resolve({ data: null, error: updateError });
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
      maybeSingle: async () => ({ data: table === 'iceberg_sync_log' ? syncLogRow : null, error: null }),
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

const { ratifyTransaction } = await import('./ratify');

const txn = (metadata: Record<string, unknown> = { write_mode: 'replace', attributable: true }) => ({
  id: 'txn-abc',
  dataset_id: 'ds-1',
  type: 'SNAPSHOT',
  created_at: new Date(0).toISOString(),
  metadata,
});

/** Los `status` que `ratify` escribió sobre el ledger. */
const written = () =>
  updates.filter((u) => u.table === 'dataset_transactions').map((u) => u.payload?.status);

beforeEach(() => {
  updates.length = 0;
  inserts.length = 0;
  syncLogRow = { id: 'log-1' }; // por defecto, el sync_log ya existe
  updateError = null;
  statusMock.mockReset();
});

describe('ratify · ATERRIZÓ', () => {
  it('el catálogo confirma → committed, con SU snapshot (no "el último")', async () => {
    statusMock.mockResolvedValue({
      landed: true, tableExists: true, identifier: 'lake."ns"."ds_x"',
      operationId: 'txn-abc', snapshotId: 777, totalRecords: '100',
    });

    const r = await ratifyTransaction(txn() as any);

    expect(r.verdict).toBe('committed');
    expect(r.snapshotId).toBe(777);
    expect(written()).toEqual(['committed']);
  });

  it('REPARA el hueco de B1: aterrizó pero faltaba la fila de sync_log', async () => {
    // Es exactamente el estado que producía el paso 4 fallando en silencio: el
    // snapshot existe, la txn existe, y sin sync_log el oráculo no reporta
    // caught_up JAMÁS. `ratify` lo cose.
    syncLogRow = null;
    statusMock.mockResolvedValue({
      landed: true, tableExists: true, identifier: 'lake."ns"."ds_x"',
      operationId: 'txn-abc', snapshotId: 777, totalRecords: '100',
    });

    const r = await ratifyTransaction(txn() as any);

    expect(r.verdict).toBe('committed');
    expect(r.repairedSyncLog).toBe(true);
    const log = inserts.find((i) => i.table === 'iceberg_sync_log');
    expect(log?.payload).toMatchObject({
      pg_transaction_id: 'txn-abc', iceberg_snapshot_id: 777, status: 'succeeded', rows: 100,
    });
  });

  it('no duplica el sync_log si ya estaba', async () => {
    statusMock.mockResolvedValue({
      landed: true, tableExists: true, identifier: 'x', operationId: 'txn-abc', snapshotId: 1, totalRecords: '5',
    });
    const r = await ratifyTransaction(txn() as any);
    expect(r.repairedSyncLog).toBe(false);
    expect(inserts.filter((i) => i.table === 'iceberg_sync_log')).toHaveLength(0);
  });
});

describe('ratify · NO ATERRIZÓ — el único sitio donde `aborted` es honesto', () => {
  it('el catálogo dice que no está → aborted, y AHORA sí se puede afirmar', async () => {
    statusMock.mockResolvedValue({
      landed: false, tableExists: true, identifier: 'x', operationId: 'txn-abc', snapshotCount: 3,
    });

    const r = await ratifyTransaction(txn() as any);

    expect(r.verdict).toBe('aborted');
    expect(written()).toEqual(['aborted']);
    expect(r.reason).toMatch(/ninguno lleva esta operación/);
  });

  it('la tabla ni existe → aborted, y el motivo lo distingue', async () => {
    statusMock.mockResolvedValue({
      landed: false, tableExists: false, identifier: 'x', operationId: 'txn-abc',
    });
    const r = await ratifyTransaction(txn() as any);
    expect(r.verdict).toBe('aborted');
    expect(r.reason).toMatch(/ni siquiera existe/);
  });
});

describe('ratify · "NO SÉ" nunca se convierte en "NO"', () => {
  it('si NO se pudo preguntar al catálogo → unknown, y NO se toca el ledger', async () => {
    // Éste es EL test. Un sistema descuidado escribiría 'aborted' aquí y declararía
    // muerta una escritura que sí aterrizó — irrecuperable.
    statusMock.mockRejectedValue(new Error('ml-runner 503'));

    const r = await ratifyTransaction(txn() as any);

    expect(r.verdict).toBe('unknown');
    expect(written()).toEqual([]);          // ← cero escrituras: se queda 'open'
    expect(r.reason).toMatch(/queda 'open'/);
  });

  it('un MERGE no es verificable → unverifiable, y tampoco se toca el ledger', async () => {
    // pyiceberg no acepta snapshot_properties en upsert ⇒ el snapshot no lleva
    // marca. Preguntar daría landed:false, que aquí sería una respuesta ENGAÑOSA.
    const r = await ratifyTransaction(txn({ write_mode: 'upsert', attributable: false }) as any);

    expect(r.verdict).toBe('unverifiable');
    expect(written()).toEqual([]);
    expect(statusMock).not.toHaveBeenCalled(); // ni se molesta en preguntar
    expect(r.reason).toMatch(/upsert/);
  });

  it('si el catálogo confirma pero el ledger no se deja cerrar → unknown', async () => {
    // El hecho es cierto, la contabilidad falló: no se puede afirmar 'committed'
    // ni mucho menos 'aborted'. Se reintentará.
    statusMock.mockResolvedValue({
      landed: true, tableExists: true, identifier: 'x', operationId: 'txn-abc', snapshotId: 9, totalRecords: '1',
    });
    updateError = { message: 'deadlock' };
    const r = await ratifyTransaction(txn() as any);
    expect(r.verdict).toBe('unknown');
  });
});

describe('ratify · propiedades del protocolo', () => {
  it('un write_mode ausente pero DECLARADO atribuible se trata como replace', async () => {
    statusMock.mockResolvedValue({
      landed: false, tableExists: false, identifier: 'x', operationId: 'txn-abc',
    });
    const r = await ratifyTransaction(txn({ attributable: true }) as any);
    expect(r.verdict).toBe('aborted'); // se preguntó: es atribuible
    expect(statusMock).toHaveBeenCalled();
  });

  it('⭐ una txn ANTERIOR a la marca NUNCA se ratifica como aborted', async () => {
    // Medido EN VIVO: los snapshots ya existentes no llevan operation_id, así que
    // el catálogo responde landed:false sobre datos que SÍ están. Sin esta guarda,
    // `ratify` declararía muerta una escritura buena — irrecuperable.
    statusMock.mockResolvedValue({
      landed: false, tableExists: true, identifier: 'x', operationId: 'txn-abc', snapshotCount: 1,
    });
    const r = await ratifyTransaction(txn({ write_mode: 'replace' }) as any); // sin `attributable`
    expect(r.verdict).toBe('unverifiable');
    expect(written()).toEqual([]);              // el ledger NO se toca
    expect(statusMock).not.toHaveBeenCalled();  // ni se pregunta
    expect(r.reason).toMatch(/antes de que existiera la marca/);
  });

  it('es IDEMPOTENTE: ratificar dos veces da el mismo veredicto', async () => {
    statusMock.mockResolvedValue({
      landed: true, tableExists: true, identifier: 'x', operationId: 'txn-abc', snapshotId: 5, totalRecords: '2',
    });
    const a = await ratifyTransaction(txn() as any);
    const b = await ratifyTransaction(txn() as any);
    expect(a.verdict).toBe(b.verdict);
    expect(a.snapshotId).toBe(b.snapshotId);
  });

  it('NUNCA escribe un estado que no le haya dicho la autoridad', async () => {
    // Barrido: en los caminos donde no hay respuesta, el ledger no se toca.
    for (const setup of [
      () => statusMock.mockRejectedValue(new Error('red')),
      () => statusMock.mockRejectedValue(new Error('timeout')),
    ]) {
      updates.length = 0; statusMock.mockReset(); setup();
      await ratifyTransaction(txn() as any);
      expect(written()).toEqual([]);
    }
  });
});
