// lib/compute/dialect-divergence.test.ts
//
// El detector es LÉXICO, así que el único test que vale es el que usa como verdad
// las MISMAS sondas que el harness ejecutó contra los motores. Si una sonda cambia,
// este test cae — que es lo que se quiere: la lista de divergencias y el corpus no
// pueden desincronizarse en silencio.

import { describe, it, expect } from 'vitest';
import { SQL_FEATURE_PROBES, PROBE_BY_FEATURE, type SqlFeature } from './feature-probes';
import {
  DIVERGENCES,
  detectDivergentFeatures,
  blockingForTrino,
  divergenceOf,
} from './dialect-divergence';

describe('divergencias de dialecto DuckDB ↔ Trino', () => {
  it('las 8 divergencias existen en el corpus de sondas (no son inventadas)', () => {
    const corpus = new Set(SQL_FEATURE_PROBES.map((p) => p.feature));
    expect(DIVERGENCES).toHaveLength(8);
    for (const d of DIVERGENCES) expect(corpus.has(d.feature)).toBe(true);
  });

  it('⭐ cada divergencia se detecta en la sonda que la midió', () => {
    // Éste es EL test. La sonda es el SQL exacto que Trino rechazó (o computó
    // distinto); si el detector no lo ve, no protege de nada.
    for (const d of DIVERGENCES) {
      const probe = PROBE_BY_FEATURE.get(d.feature)!;
      expect(
        detectDivergentFeatures(probe.sql),
        `no detectada en su propia sonda: ${d.feature} — ${probe.sql}`,
      ).toContain(d.feature);
    }
  });

  it('las 17 features que Trino SÍ soporta no aparecen como divergentes', () => {
    const divergentes = new Set(DIVERGENCES.map((d) => d.feature));
    const soportadas = SQL_FEATURE_PROBES.map((p) => p.feature).filter(
      (f) => !divergentes.has(f),
    );
    expect(soportadas).toHaveLength(17);
    // No se exige CERO detecciones en sus sondas: el detector sobre-detecta a
    // propósito. Lo que se exige es que ninguna de las 17 esté EN la lista.
    for (const f of soportadas) expect(divergenceOf(f)).toBeUndefined();
  });

  it('SQL corriente no dispara nada — la sobre-detección tiene que ser útil, no ruido', () => {
    const limpias = [
      'SELECT * FROM ventas WHERE region = 1',
      'WITH t AS (SELECT 1 AS n) SELECT n FROM t',
      'SELECT count(*) FROM pedidos GROUP BY cliente HAVING count(*) > 2',
      'SELECT a, row_number() OVER (ORDER BY a) AS rn FROM t',
      'SELECT n FROM t ORDER BY n LIMIT 10',
    ];
    for (const sql of limpias) {
      expect(detectDivergentFeatures(sql), `falso positivo en: ${sql}`).toEqual([]);
    }
  });

  it('`blockingForTrino` deja pasar lo traducible y para lo demás', () => {
    // traducible ⇒ NO bloquea (el shim lo reescribe)
    expect(blockingForTrino('SELECT n FROM t ORDER BY n LIMIT 1 OFFSET 1')).toEqual([]);
    expect(blockingForTrino("SELECT json_extract_string('{}', '$.a')")).toEqual([]);

    // capacidad y semántica ⇒ bloquean
    const q = blockingForTrino('SELECT n FROM t QUALIFY row_number() OVER (ORDER BY n) = 1');
    expect(q.map((d) => d.feature)).toEqual(['qualify']);

    const ts = blockingForTrino("SELECT DATE '2026-01-02' - DATE '2026-01-01' AS d");
    expect(ts.map((d) => d.feature)).toEqual(['timestamp-arithmetic']);
  });

  it('⚠️ la única `semantica` es timestamp-arithmetic, y NO se traduce', () => {
    // Si alguien la marca `traducir`, este test cae. Traducirla exige saber que los
    // operandos son fechas, y eso vive en el catálogo, no en el texto del SQL: una
    // traducción que acierta el 90 % convierte un fallo ruidoso en uno silencioso.
    const semanticas = DIVERGENCES.filter((d) => d.kind === 'semantica');
    expect(semanticas.map((d) => d.feature)).toEqual(['timestamp-arithmetic']);
    expect(semanticas[0].resolution).toBe('rechazar');
  });

  it('el reparto de resoluciones es el DECIDIDO: 5 traducir, 2 reescribir, 1 rechazar', () => {
    const cuenta = (r: string) => DIVERGENCES.filter((d) => d.resolution === r).length;
    expect({ traducir: cuenta('traducir'), reescribir: cuenta('reescribir'), rechazar: cuenta('rechazar') })
      .toEqual({ traducir: 5, reescribir: 2, rechazar: 1 });
  });

  it('toda divergencia trae su equivalente en Trino (o dice que no existe)', () => {
    for (const d of DIVERGENCES) {
      expect(typeof d.trino === 'string' || d.trino === null).toBe(true);
      expect(d.why.length).toBeGreaterThan(10);
    }
  });
});

describe('coherencia con la whitelist medida del adaptador', () => {
  it('ninguna divergencia está declarada como soportada por Trino', async () => {
    process.env.TRINO_URL = 'https://trino.example/';
    const { trinoEngine } = await import('./engines/trino');
    const declaradas = new Set<SqlFeature>(trinoEngine.capabilities().features);
    for (const d of DIVERGENCES) {
      expect(declaradas.has(d.feature), `declarada y divergente a la vez: ${d.feature}`).toBe(false);
    }
    delete process.env.TRINO_URL;
  });
});
