// lib/governance/access-event.test.ts
//
// C2·0 · Las dos mitades puras del emisor: la HUELLA de la consulta (R4) y el
// BUFFER acotado (R1). El resto del módulo es una inserción y se prueba en vivo
// con `scripts/governance/access-event-gate.ts`.
//
// Lo que se fija aquí, y por qué importa:
//   · que dos consultas iguales salvo los literales den la MISMA huella — si no,
//     agrupar por patrón no sirve de nada;
//   · que la PII nunca aparezca en la salida;
//   · que el buffer descarte en vez de crecer, y lo CUENTE;
//   · que `recordAccessEvent` no lance NUNCA, ni con basura por parámetro.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// El emisor importa el cliente de servicio; en una prueba unitaria no debe
// tocar la red. Se sustituye por un doble que siempre dice que fue bien.
// El doble del cliente: cuenta filas escritas y permite RETRASAR la escritura,
// que es lo que hace observable el bug del vaciado explícito (ver el último
// bloque de este fichero).
const escritas: number[] = [];
let retrasoMs = 0;
vi.mock('@/lib/db/client', () => ({
  default: {
    from: () => ({
      insert: async (rows: unknown[]) => {
        if (retrasoMs) await new Promise((r) => setTimeout(r, retrasoMs));
        escritas.push(rows.length);
        return { error: null };
      },
    }),
  },
}));

import {
  fingerprintQuery,
  recordAccessEvent,
  flushAccessEvents,
  accessEventStats,
  accessEventsEnabled,
  toRow,
  __resetEmitter,
  BUFFER_LIMIT,
  type AccessEvent,
} from './access-event';

const ev = (over: Partial<AccessEvent> = {}): AccessEvent => ({
  workspaceId: 'ws-1',
  actorKind: 'user',
  securable: { kind: 'dataset', id: 'ds-1' },
  operation: 'read',
  outcome: 'ok',
  ...over,
});

beforeEach(() => {
  __resetEmitter();
  escritas.length = 0;
  retrasoMs = 0;
  vi.stubEnv('ENABLE_ACCESS_EVENTS', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  __resetEmitter();
});

// ── R4 · la huella ─────────────────────────────────────────────────

describe('fingerprintQuery', () => {
  it('⭐ dos consultas que sólo difieren en los literales dan la MISMA huella', () => {
    const a = fingerprintQuery("SELECT * FROM clientes WHERE email = 'ana@x.com'");
    const b = fingerprintQuery("SELECT * FROM clientes WHERE email = 'luis@y.org'");
    expect(a).toBe(b);
  });

  it('⭐ la PII no sobrevive a la huella', () => {
    const h = fingerprintQuery("SELECT * FROM clientes WHERE email = 'ana@x.com' AND dni = '12345678Z'");
    expect(h).not.toContain('ana');
    expect(h).not.toContain('12345678');
    expect(h).toMatch(/^[0-9a-f]{32}$/);
  });

  it('distingue consultas de forma distinta', () => {
    expect(fingerprintQuery('SELECT a FROM t')).not.toBe(fingerprintQuery('SELECT b FROM t'));
    expect(fingerprintQuery('SELECT a FROM t')).not.toBe(fingerprintQuery('DELETE FROM t'));
  });

  it('ignora espaciado, mayúsculas y comentarios', () => {
    const base = fingerprintQuery('select a from t where x = 1');
    expect(fingerprintQuery('SELECT   a\n  FROM t\nWHERE x = 1')).toBe(base);
    expect(fingerprintQuery('select a from t -- nota\nwhere x = 1')).toBe(base);
    expect(fingerprintQuery('select a /* bloque */ from t where x = 1')).toBe(base);
  });

  it('normaliza los numéricos igual que las cadenas', () => {
    expect(fingerprintQuery('select * from t where id = 7')).toBe(
      fingerprintQuery('select * from t where id = 4210'),
    );
  });

  it('trata la comilla escapada como parte del literal', () => {
    // Si `''` rompiera el barrido, la cola de la consulta se leería como
    // estructura y dos consultas distintas colisionarían.
    const a = fingerprintQuery("select * from t where n = 'O''Hara'");
    const b = fingerprintQuery("select * from t where n = 'Smith'");
    expect(a).toBe(b);
  });
});

// ── R1 · el buffer ─────────────────────────────────────────────────

describe('recordAccessEvent · la puerta apagada', () => {
  it('nace INERTE: sin la env-var no acumula nada', () => {
    expect(accessEventsEnabled()).toBe(false);
    recordAccessEvent(ev());
    expect(accessEventStats().buffered).toBe(0);
  });

  it('lee la env-var EN CADA llamada, no al importar el módulo', () => {
    recordAccessEvent(ev());
    expect(accessEventStats().buffered).toBe(0);
    vi.stubEnv('ENABLE_ACCESS_EVENTS', 'true');
    recordAccessEvent(ev());
    expect(accessEventStats().buffered).toBe(1);
  });
});

describe('recordAccessEvent · encendido', () => {
  beforeEach(() => vi.stubEnv('ENABLE_ACCESS_EVENTS', 'true'));

  it('acumula', () => {
    recordAccessEvent(ev());
    recordAccessEvent(ev());
    expect(accessEventStats().buffered).toBe(2);
  });

  it('⭐ al llenarse DESCARTA y lo CUENTA — no crece sin límite', async () => {
    // Con un vaciado EN VUELO, la presión se acumula en la cola: es ahí donde
    // el tope tiene que morder. Esta prueba es la que destapó que sin la guarda
    // de `flushing` el `splice` síncrono vaciaba la cola antes de llenarla y
    // `BUFFER_LIMIT` no llegaba a aplicarse nunca.
    const total = BUFFER_LIMIT + 200;
    for (let i = 0; i < total; i++) recordAccessEvent(ev());

    expect(accessEventStats().buffered).toBeLessThanOrEqual(BUFFER_LIMIT);
    expect(accessEventStats().dropped).toBeGreaterThan(0);

    // El lote en vuelo aún no está contado en `flushed` hasta que resuelve.
    await new Promise((r) => setTimeout(r, 0));
    const s = accessEventStats();
    expect(s.buffered + s.dropped + s.flushed).toBe(total);
  });

  it('⭐ NUNCA lanza, ni con basura por parámetro', () => {
    expect(() => recordAccessEvent(null as unknown as AccessEvent)).not.toThrow();
    expect(() => recordAccessEvent({} as AccessEvent)).not.toThrow();
    expect(() => recordAccessEvent(ev({ securable: undefined as never }))).not.toThrow();
  });
});

// ── ⭐ La regresión que destapó el gate de C5 ───────────────────────

describe('flushAccessEvents · el vaciado EXPLÍCITO drena', () => {
  beforeEach(() => vi.stubEnv('ENABLE_ACCESS_EVENTS', 'true'));

  it('⭐ NO devuelve 0 dejando eventos dentro cuando hay un lote en vuelo', async () => {
    // Reproduce el fallo: la escritura tarda, así que mientras un lote está en
    // vuelo llegan más eventos. Antes, `flushAccessEvents` veía `flushing` y
    // volvía con 0 — el llamante creía haber vaciado y quedaban filas sin
    // escribir. Es el mismo género que B1: dar por hecho lo que no ocurrió.
    retrasoMs = 20;

    // 100 eventos disparan el vaciado de fondo (FLUSH_AT), que queda en vuelo.
    for (let i = 0; i < 100; i++) recordAccessEvent(ev());
    expect(accessEventStats().buffered).toBe(0);      // el splice fue síncrono

    // Y ahora llegan más MIENTRAS el primero sigue escribiendo.
    for (let i = 0; i < 7; i++) recordAccessEvent(ev());
    expect(accessEventStats().buffered).toBe(7);

    await flushAccessEvents();

    expect(accessEventStats().buffered).toBe(0);
    expect(escritas.reduce((a, b) => a + b, 0)).toBe(107);
    expect(accessEventStats().flushed).toBe(107);
  });

  it('sin nada que vaciar devuelve 0 y no escribe', async () => {
    expect(await flushAccessEvents()).toBe(0);
    expect(escritas).toHaveLength(0);
  });

  it('el vaciado de FONDO sí se salta el que está en vuelo — es lo que acota la cola', async () => {
    retrasoMs = 20;
    for (let i = 0; i < 100; i++) recordAccessEvent(ev());  // lote en vuelo
    for (let i = 0; i < 50; i++) recordAccessEvent(ev());   // se quedan en cola
    expect(accessEventStats().buffered).toBe(50);           // no se disparó otro
    await flushAccessEvents();
    expect(accessEventStats().buffered).toBe(0);
  });
});

// ── El mapeo a la tabla ────────────────────────────────────────────

describe('toRow', () => {
  it('NO estampa occurred_at — el reloj es el del servidor (R3)', () => {
    expect(Object.keys(toRow(ev()))).not.toContain('occurred_at');
  });

  it('aplana el securable al vocabulario compartido con C1', () => {
    const r = toRow(ev({ securable: { kind: 'schema', id: 'sch-9' } }));
    expect(r.securable_kind).toBe('schema');
    expect(r.securable_id).toBe('sch-9');
  });

  it('⭐ «no se sabe» viaja como NULL, y el cero medido se conserva', () => {
    expect(toRow(ev()).rows_returned).toBeNull();
    expect(toRow(ev({ rowsReturned: 0 })).rows_returned).toBe(0);
    expect(toRow(ev({ bytesScanned: 0 })).bytes_scanned).toBe(0);
  });

  it('lleva los enganches que hacen valer el evento', () => {
    const r = toRow(ev({ policyId: 'pol-1', txnId: 'txn-1', outcome: 'denied', deniedReason: 'cross-workspace' }));
    expect(r.policy_id).toBe('pol-1');
    expect(r.txn_id).toBe('txn-1');
    expect(r.outcome).toBe('denied');
    expect(r.denied_reason).toBe('cross-workspace');
  });
});
