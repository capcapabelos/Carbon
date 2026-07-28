// lib/compute/compensate.test.ts
//
// JOP · `compensate` — el cuarto verbo.
//
// La asimetría que gobierna todo lo que se fija aquí:
//   re-aplicar de más sobre semántica idempotente → inocuo.
//   deshacer de más sobre trabajo ajeno          → IRRECUPERABLE.
// Por eso `compensate` prefiere escalar antes que actuar, y por eso rehúsa en
// cuanto detecta escrituras posteriores.
//
// Y lo que NO se prueba, porque no existe: que deshaga. No puede — pyiceberg no
// expone rollback y ml-runner no lee por snapshot. Fingirlo en un test sería
// blindar una mentira.

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db/client', () => {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { iceberg_namespace: 'main.test' }, error: null }),
  };
  const client = { from: () => chain };
  return { default: client, supabaseAdmin: client };
});

const fetchMock = vi.fn();
vi.stubGlobal('fetch', (...a: unknown[]) => fetchMock(...a));

const { compensate, effectOf, strategyFor } = await import('./compensate');

function reply(body: Record<string, unknown>, ok = true) {
  fetchMock.mockResolvedValue({
    ok,
    json: async () => body,
    text: async () => JSON.stringify(body),
    status: ok ? 200 : 500,
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  process.env.ML_RUNNER_URL = 'http://runner';
  process.env.ML_RUNNER_TOKEN = 'tok';
});

describe('el EFECTO decide qué compensación es posible', () => {
  it('SNAPSHOT/CTAS son idempotentes → re-aplicar, no deshacer', () => {
    expect(effectOf('SNAPSHOT')).toBe('SNAPSHOT');
    expect(effectOf('CTAS')).toBe('SNAPSHOT');
    expect(strategyFor('SNAPSHOT')).toBe('reapply');
  });

  it('APPEND no es idempotente: re-aplicarlo DUPLICA → escalar', () => {
    expect(effectOf('APPEND')).toBe('APPEND');
    expect(strategyFor('APPEND')).toBe('escalate');
  });

  it('las mutaciones escalan', () => {
    for (const t of ['UPDATE', 'DELETE', 'MERGE']) expect(effectOf(t)).toBe('MUTATE');
    expect(strategyFor('MUTATE')).toBe('escalate');
  });

  it('DENY-BY-DEFAULT: un tipo desconocido se trata como mutación', () => {
    // Suponer idempotencia sobre algo que no lo es haría que "compensar" duplicara.
    expect(effectOf('ALGO_NUEVO')).toBe('MUTATE');
    expect(strategyFor(effectOf('ALGO_NUEVO'))).toBe('escalate');
  });
});

describe('compensate · el camino útil', () => {
  it('fija el estado ANTERIOR y dice el siguiente paso', async () => {
    reply({
      outcome: 'pinned', identifier: 'main.test.ds_x',
      operation_snapshot_id: 900, parent_snapshot_id: 899,
      tag: 'carbon-precomp-txn-1', reason: 'recuperable',
    });

    const plan = await compensate({ txnId: 'txn-1', datasetId: 'ds-1', type: 'SNAPSHOT' });

    expect(plan.outcome).toBe('pinned');
    expect(plan.parentSnapshotId).toBe(899);
    expect(plan.tag).toBe('carbon-precomp-txn-1');
    // Para un replace la corrección es re-aplicar: no hace falta deshacer nada.
    expect(plan.strategy).toBe('reapply');
    expect(plan.nextStep).toMatch(/RE-APLICAR/);
  });

  it('un APPEND fijado escala a decisión humana, no a re-aplicar', async () => {
    reply({
      outcome: 'pinned', operation_snapshot_id: 900, parent_snapshot_id: 899,
      tag: 'carbon-precomp-txn-2', reason: 'recuperable',
    });
    const plan = await compensate({ txnId: 'txn-2', datasetId: 'ds-1', type: 'APPEND' });
    expect(plan.strategy).toBe('escalate');
    expect(plan.nextStep).toMatch(/DECISIÓN HUMANA/);
  });

  it('resuelve el namespace POR DATASET (no el default global)', async () => {
    reply({ outcome: 'pinned', parent_snapshot_id: 1, tag: 't' });
    await compensate({ txnId: 'txn-3', datasetId: 'ds-1', type: 'SNAPSHOT' });
    const body = JSON.parse((fetchMock.mock.calls[0][1] as any).body);
    expect(body.namespace).toBe('main.test');
  });
});

describe('compensate · rehúsa antes que destruir', () => {
  it('SUPERSEDED: hubo escrituras posteriores → no toca nada y escala', async () => {
    // Compensar aquí sacrificaría el commit de otro. La regla es no actuar.
    reply({
      outcome: 'superseded', operation_snapshot_id: 900, current_snapshot_id: 950,
      reason: 'hubo escrituras posteriores',
    });

    const plan = await compensate({ txnId: 'txn-4', datasetId: 'ds-1', type: 'SNAPSHOT' });

    expect(plan.outcome).toBe('superseded');
    expect(plan.nextStep).toMatch(/DECISIÓN HUMANA/);
    expect(plan.nextStep).toMatch(/destruiría trabajo ajeno/);
  });

  it('si NO se pudo hablar con el catálogo → unreachable, y NO concluye nada', async () => {
    // Misma regla que en `ratify`: no haber podido preguntar no autoriza a decidir.
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));

    const plan = await compensate({ txnId: 'txn-5', datasetId: 'ds-1', type: 'SNAPSHOT' });

    expect(plan.outcome).toBe('unreachable');
    expect(plan.nextStep).toMatch(/NO asumir que no hay nada que compensar/);
  });

  it('un 5xx del runner tampoco se lee como "nada que compensar"', async () => {
    reply({ detail: 'boom' }, false);
    const plan = await compensate({ txnId: 'txn-6', datasetId: 'ds-1', type: 'SNAPSHOT' });
    expect(plan.outcome).toBe('unreachable');
  });
});

describe('compensate · los casos sin trabajo', () => {
  it('la operación no aterrizó → nothing-to-compensate, estrategia none', async () => {
    reply({ outcome: 'nothing-to-compensate', reason: 'ningún snapshot lleva esta operación' });
    const plan = await compensate({ txnId: 'txn-7', datasetId: 'ds-1', type: 'SNAPSHOT' });
    expect(plan.outcome).toBe('nothing-to-compensate');
    expect(plan.strategy).toBe('none');   // ← no se propone re-aplicar de la nada
    expect(plan.nextStep).toMatch(/nada que hacer/);
  });

  // MEDIDO EN VIVO: en Carbon un `replace` hace drop_table + create, así que la
  // tabla nace SIN padre. `no-prior-state` no es un caso raro — es el NORMAL para
  // el modo de escritura mayoritario, y por eso el siguiente paso depende del
  // efecto, no del outcome.
  it('sin estado previo pero IDEMPOTENTE → re-aplicar, y basta', async () => {
    reply({ outcome: 'no-prior-state', operation_snapshot_id: 1, reason: 'replace sin historia' });
    const plan = await compensate({ txnId: 'txn-8', datasetId: 'ds-1', type: 'SNAPSHOT' });
    expect(plan.outcome).toBe('no-prior-state');
    expect(plan.nextStep).toMatch(/RE-APLICAR/);
  });

  it('sin estado previo y NO idempotente → decisión humana', async () => {
    reply({ outcome: 'no-prior-state', operation_snapshot_id: 1, reason: 'sin historia' });
    const plan = await compensate({ txnId: 'txn-8b', datasetId: 'ds-1', type: 'APPEND' });
    expect(plan.nextStep).toMatch(/DECISIÓN HUMANA/);
  });

  it('dry-run no fija nada y lo dice', async () => {
    reply({ outcome: 'would-pin', parent_snapshot_id: 899, tag: 'carbon-precomp-txn-9' });
    const plan = await compensate({ txnId: 'txn-9', datasetId: 'ds-1', type: 'SNAPSHOT', dryRun: true });
    expect(plan.outcome).toBe('would-pin');
    const body = JSON.parse((fetchMock.mock.calls[0][1] as any).body);
    expect(body.dry_run).toBe(true);
  });
});
