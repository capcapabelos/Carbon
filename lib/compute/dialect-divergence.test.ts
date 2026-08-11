// lib/compute/dialect-divergence.test.ts
//
// El detector es LÉXICO, así que el único test que vale es el que usa como verdad
// las MISMAS sondas que el arnés ejecutó contra el motor. Si una sonda cambia, este
// test cae — que es lo que se quiere: la lista de divergencias y el corpus no pueden
// desincronizarse en silencio.
//
// ⚠️ **B5·b (2026-08-09): reapuntado de Trino a Spark.** Trino se demolió y su
// adaptador se retiró en B6.

import { describe, it, expect } from 'vitest';
import { SQL_FEATURE_PROBES, PROBE_BY_FEATURE } from './feature-probes';
import { DIVERGENCES, detectDivergentFeatures, blockingForSpark, divergenceOf } from './dialect-divergence';

describe('divergencias de dialecto DuckDB ↔ Spark (B5·b)', () => {
  it('las 9 divergencias existen en el corpus de sondas (no son inventadas)', () => {
    const corpus = new Set(SQL_FEATURE_PROBES.map((p) => p.feature));
    expect(DIVERGENCES).toHaveLength(9);
    for (const d of DIVERGENCES) {
      // ⭐ `null-ordering` es la ÚNICA sin sonda propia, y es deliberado: no es una
      // capacidad que un motor tenga o no tenga, es CÓMO ordena los NULL. La
      // destapó la sonda `grouping-sets` de rebote, porque su resultado esperado
      // incluye una fila NULL.
      if (d.feature === 'null-ordering') continue;
      expect(corpus.has(d.feature), `sin sonda: ${d.feature}`).toBe(true);
    }
  });

  it('⭐ cada divergencia se detecta en la sonda que la midió', () => {
    // Éste es EL test. La sonda es el SQL exacto que Spark rechazó (o computó
    // distinto); si el detector no lo ve, no protege de nada.
    for (const d of DIVERGENCES) {
      if (d.feature === 'null-ordering') continue; // sin sonda propia, ver arriba
      const probe = PROBE_BY_FEATURE.get(d.feature)!;
      expect(
        detectDivergentFeatures(probe.sql),
        `no detectada en su propia sonda: ${d.feature} — ${probe.sql}`,
      ).toContain(d.feature);
    }
  });

  it('las features que Spark SÍ soporta no aparecen como divergentes', () => {
    const divergentes = new Set<string>(DIVERGENCES.map((d) => d.feature));
    const soportadas = SQL_FEATURE_PROBES.map((p) => p.feature).filter((f) => !divergentes.has(f));
    // 25 sondas − 8 divergentes con sonda propia = 17. Pero B5 midió **16**
    // soportadas: la 17ª es `grouping-sets`, que aquí NO figura como divergente
    // porque la divergencia real se llama `null-ordering` y la feature en sí
    // funciona. La diferencia no es un descuadre: es el hallazgo.
    expect(soportadas).toHaveLength(17);
    expect(soportadas).toContain('grouping-sets');
    for (const f of soportadas) expect(divergenceOf(f)).toBeUndefined();
  });

  it('SQL corriente no dispara nada — la sobre-detección tiene que ser útil, no ruido', () => {
    const limpias = [
      'SELECT * FROM ventas WHERE region = 1',
      'WITH t AS (SELECT 1 AS n) SELECT n FROM t',
      'SELECT count(*) FROM pedidos GROUP BY cliente HAVING count(*) > 2',
      // ⚠️ Con `NULLS LAST` explícito. Sin él salta `null-ordering`, y ESO es lo
      // correcto: en Spark cualquier ORDER BY sin declararlo ordena los NULL al
      // revés que DuckDB.
      'SELECT a, row_number() OVER (ORDER BY a NULLS LAST) AS rn FROM t',
      'SELECT n FROM t ORDER BY n NULLS LAST LIMIT 10',
    ];
    for (const sql of limpias) {
      expect(detectDivergentFeatures(sql), `falso positivo en: ${sql}`).toEqual([]);
    }
  });

  it('`blockingForSpark` deja pasar lo traducible y para lo demás', () => {
    // traducible ⇒ NO bloquea (el shim lo reescribe)
    expect(blockingForSpark('SELECT n FROM t ORDER BY n NULLS LAST LIMIT 1 OFFSET 1')).toEqual([]);
    expect(blockingForSpark("SELECT json_extract_string('{}', '$.a')")).toEqual([]);

    // capacidad ⇒ bloquea. ⚠️ Y YA NO arrastra `null-ordering`: seguía detectándose
    // —el ORDER BY de la ventana no declara NULLS— pero dejó de BLOQUEAR al quedar
    // Spark como único motor. Se sigue detectando; lo que cambia es la consecuencia.
    const q = blockingForSpark('SELECT n FROM t QUALIFY row_number() OVER (ORDER BY n) = 1');
    expect(q.map((d) => d.feature).sort()).toEqual(['qualify']);
    expect(detectDivergentFeatures('SELECT n FROM t QUALIFY row_number() OVER (ORDER BY n) = 1'))
      .toContain('null-ordering');

    // ⛔ semántica ① — corre y devuelve "P1D" en vez de 1
    const ts = blockingForSpark("SELECT DATE '2026-01-02' - DATE '2026-01-01' AS d");
    expect(ts.map((d) => d.feature)).toEqual(['timestamp-arithmetic']);

    // ⚠️⚠️ semántica ② — `null-ordering` YA NO BLOQUEA, y es un cambio deliberado:
    // era divergencia sólo mientras DuckDB y Spark pudieran servir la misma query, y
    // hoy `elegirMotorDeLectura` devuelve `spark` en sus dos ramas. Se sigue
    // DETECTANDO (el conocimiento no se borra); lo que cambia es la consecuencia.
    const ord = blockingForSpark('SELECT x FROM t ORDER BY x');
    expect(ord.map((d) => d.feature)).toEqual([]);
    expect(detectDivergentFeatures('SELECT x FROM t ORDER BY x')).toContain('null-ordering');
  });

  it('⚠️⚠️ las DOS `semantica` son las silenciosas, y NINGUNA se traduce', () => {
    // Si alguien las marca `traducir`, este test cae. Traducir la resta de fechas
    // exigiría saber que los operandos SON fechas, y eso vive en el catálogo, no en
    // el texto: una traducción que acierta el 90 % convierte un fallo ruidoso en uno
    // silencioso, que es justo el problema que se está resolviendo.
    const semanticas = DIVERGENCES.filter((d) => d.kind === 'semantica');
    expect(semanticas.map((d) => d.feature).sort()).toEqual(['null-ordering', 'timestamp-arithmetic']);
    for (const s of semanticas) expect(s.resolution, s.feature).toBe('rechazar');
  });

  it('el reparto de resoluciones es el DECIDIDO: 5 traducir, 2 reescribir, 2 rechazar', () => {
    const cuenta = (r: string) => DIVERGENCES.filter((d) => d.resolution === r).length;
    expect({ traducir: cuenta('traducir'), reescribir: cuenta('reescribir'), rechazar: cuenta('rechazar') }).toEqual({
      traducir: 5,
      reescribir: 2,
      rechazar: 2,
    });
  });

  it('toda divergencia trae su equivalente en Spark (o dice que no existe)', () => {
    for (const d of DIVERGENCES) {
      expect(typeof d.spark === 'string' || d.spark === null).toBe(true);
      expect(d.why.length).toBeGreaterThan(10);
    }
  });
});

describe('coherencia con la whitelist medida del adaptador', () => {
  // ⭐⭐ Lo que Spark diverge, MEDIDO (`scripts/bridge/b5-dialecto.ts`, 2026-08-09):
  // 7 ruidosas + 2 SILENCIOSAS. Ata el corpus al arnés para que no se separen.
  const DIVERGE_SPARK = new Set([
    'qualify',
    'distinct-on',
    'regex',
    'json-access',
    'array-functions',
    'struct-access',
    'timezone-cast', // ruidosas
    'timestamp-arithmetic', // ⛔ silenciosa: "P1D" en vez de 1
    'null-ordering', // ⛔ silenciosa: la cazó la sonda grouping-sets
  ]);

  it('⭐ el corpus reescrito coincide EXACTAMENTE con lo que midió el arnés', () => {
    expect(new Set<string>(DIVERGENCES.map((d) => d.feature))).toEqual(DIVERGE_SPARK);
  });

  it('⭐ y difiere del corpus de Trino en exactamente 3 sitios — el delta, congelado', () => {
    // El corpus anterior (8, medidas contra Trino el 2026-08-07), conservado aquí
    // como constante histórica: es la prueba de que Spark y Trino divergen de DuckDB
    // casi en los mismos sitios —7 de 8— porque los dos son de linaje ANSI/JVM y
    // DuckDB habla sabor PostgreSQL. El corpus resultó MÁS transferible de lo que
    // parecía, y por eso conviene dejar el delta clavado en vez de contarlo de nuevo.
    const ERA_TRINO = new Set([
      'limit-offset',
      'array-functions',
      'struct-access',
      'regex',
      'json-access',
      'qualify',
      'distinct-on',
      'timestamp-arithmetic',
    ]);
    expect([...ERA_TRINO].filter((f) => !DIVERGE_SPARK.has(f))).toEqual(['limit-offset']);
    expect([...DIVERGE_SPARK].filter((f) => !ERA_TRINO.has(f)).sort()).toEqual(['null-ordering', 'timezone-cast']);
  });

  it('🏁 B5 · ninguna divergencia de Spark está declarada como soportada por Spark', async () => {
    process.env.SPARK_BRIDGE_URL = 'https://puente.example';
    process.env.SPARK_BRIDGE_JWT_SECRET = 'x';
    const { sparkEngine } = await import('./engines/spark');
    // `features` es `readonly string[]`, no `SqlFeature[]`: se usa `Set<string>` en
    // vez de forzar el tipo con un cast que taparía un cambio real del contrato.
    const declaradas = new Set<string>(sparkEngine.capabilities().features);
    expect(declaradas.size).toBe(16);
    for (const f of DIVERGE_SPARK) {
      expect(declaradas.has(f), `declarada y divergente a la vez: ${f}`).toBe(false);
    }
    delete process.env.SPARK_BRIDGE_URL;
    delete process.env.SPARK_BRIDGE_JWT_SECRET;
  });
});

// ── ⭐⭐ EL `ORDER BY`, DESBLOQUEADO — y por qué ─────────────────────────────
//
// `null-ordering` bloqueaba CUALQUIER `ORDER BY` sin `NULLS` explícito, y su propio
// comentario declaraba la condición de retirada: «rechazar MIENTRAS CONVIVAN DOS
// MOTORES […] el día que Spark sea el único, esto deja de ser divergencia y pasa a ser,
// sencillamente, el comportamiento». `elegirMotorDeLectura` devuelve `spark` en sus dos
// ramas, así que ese día llegó.
describe('null-ordering · la divergencia que dejó de serlo', () => {
  it('⭐ un ORDER BY normal YA NO bloquea a Spark', () => {
    expect(blockingForSpark('SELECT * FROM t ORDER BY x DESC')).toEqual([]);
    expect(blockingForSpark('SELECT a, COUNT(*) FROM t GROUP BY a ORDER BY 2 DESC')).toEqual([]);
  });

  it('sigue DETECTÁNDOSE — se retira el bloqueo, no la medición', () => {
    // La divergencia es real y sigue documentada: lo que cambia es que con un solo
    // motor no puede producir dos resultados distintos. Borrarla del catálogo sería
    // perder el conocimiento; el día que entre un 2º motor vuelve a bloquear sola.
    expect(detectDivergentFeatures('SELECT * FROM t ORDER BY x')).toContain('null-ordering');
  });

  it('⛔ y las divergencias que NO son de convivencia siguen bloqueando', () => {
    // El control: si esto pasara a vacío, el arreglo habría desarmado el guardián
    // entero en vez de una entrada suya.
    const otras = DIVERGENCES.filter((x) => x.resolution === 'rechazar' && !x.soloConDosMotores);
    expect(otras.length).toBeGreaterThan(0);
    // ⚠️ El SQL de prueba no se inventa: se toma de la sonda de cada feature, que es
    // la que el corpus ya usa. Inventarlo aquí mediría mi ejemplo, no la regla.
    for (const x of otras) {
      const sonda = PROBE_BY_FEATURE.get(x.feature)?.sql;
      if (!sonda) continue;
      expect(blockingForSpark(sonda).map((b) => b.feature)).toContain(x.feature);
    }
  });
});
