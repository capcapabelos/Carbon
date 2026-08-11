// lib/compute/plan-auditor.test.ts
//
// ⭐ P·4 · el auditor. En frío: el motor se sustituye por un doble que devuelve planes.
//
// Lo que se fija aquí es la propiedad de seguridad, no la fontanería:
//
//   · si el motor va a leer algo que la puerta NO miró → `no-vista`   (el agujero)
//   · si el motor no contesta → `no-medido`, que **NO es un aprobado**
//   · si el lector no reconoce la forma → `ilegible`, que tampoco lo es
//
// Y la regla que hace útil el modo sombra: **el auditor nunca lanza**. Un instrumento
// de medida que puede tumbar la query deja de ser un instrumento.

import { describe, expect, it, beforeEach, vi } from 'vitest';
import {
  auditarPlan, limpiarCacheAuditor, modoDelAuditor, CRITERIO_DE_SALIDA,
  anotarVeredicto, reiniciarLatido, estadoLatido, formatearLatido, leerLatido,
  LATIDO_CADA, LATIDO_PREFIJO,
} from './plan-auditor';
import { PLAN_CORPUS } from '../warehouse/query/plan-corpus';

// El auditor escribe en `access_events` por importación dinámica. Aquí se sustituye
// para poder AFIRMAR qué fila sale — no basta con que no reviente.
const escritas: any[] = [];
vi.mock('../db/client', () => ({
  default: { from: () => ({ insert: async (fila: any) => { escritas.push(fila); return { error: null }; } }) },
}));

/** Un motor de mentira que devuelve el plan que se le diga. */
const motor = (plan: string | Error) => ({
  engine: 'spark' as const,
  capabilities: () => ({ substrate: 'iceberg' as const, sql: true }) as never,
  runQuery: async () => {
    if (plan instanceof Error) throw plan;
    return { columns: [{ name: 'plan' }], rows: [{ plan }] } as never;
  },
});

const conPlan = (parsed: string) => `== Parsed Logical Plan ==\n${parsed}\n\n== Analyzed Logical Plan ==\nirrelevante`;

const entrada = (plan: string | Error, vioLaPuerta: string[], sql = 'SELECT 1') => ({
  engine: motor(plan) as never,
  sqlEjecutado: sql,
  vioLaPuerta,
  session: {} as never,
});

beforeEach(() => limpiarCacheAuditor());

describe('P·4 · el auditor del plan', () => {
  it('ACUERDO cuando la puerta vio todo lo que el motor leerá', async () => {
    const v = await auditarPlan(entrada(
      conPlan("'Project [*]\n+- 'UnresolvedRelation [main, default, diets], [], false"),
      ['diets'],
    ));
    expect(v.estado).toBe('acuerdo');
  });

  it('acepta la coordenada ENTERA además del último segmento', async () => {
    // La puerta guarda unos tokens cualificados y otros pelados. Comparar contra una
    // sola forma mediría el instrumento — es la lección que dejó P·3.
    const v = await auditarPlan(entrada(
      conPlan("'Project [*]\n+- 'UnresolvedRelation [main, default, diets], [], false"),
      ['main.default.diets'],
    ));
    expect(v.estado).toBe('acuerdo');
  });

  it('⛔ NO-VISTA cuando el motor leerá algo que la puerta no miró', async () => {
    const v = await auditarPlan(entrada(
      conPlan("'Project [*]\n+- 'Join Inner\n   :- 'UnresolvedRelation [diets], [], false\n   +- 'UnresolvedRelation [secreta], [], false"),
      ['diets'],
    ));
    expect(v.estado).toBe('no-vista');
    if (v.estado === 'no-vista') expect(v.faltan).toEqual(['secreta']);
  });

  it('⭐ una VISTA expandida: la puerta ve la BASE, no la vista', async () => {
    // Es el caso de P·4·0: sobre el SQL ejecutado, la vista es una CTE (excluida) y la
    // tabla de dentro es la referencia real. Si la puerta miró la base, hay acuerdo.
    const v = await auditarPlan(entrada(
      conPlan('CTE [zonas_altas]\n'
        + ":  +- 'SubqueryAlias zonas_altas\n"
        + ":     +- 'UnresolvedRelation [main, default, enclosure_zones], [], false\n"
        + "+- 'Project [*]\n"
        + "   +- 'UnresolvedRelation [zonas_altas], [], false"),
      ['enclosure_zones'],
    ));
    expect(v.estado).toBe('acuerdo');
  });

  it('el DESTINO de escritura cuenta como visto si la puerta lo autorizó', async () => {
    const v = await auditarPlan(entrada(
      conPlan("'UpdateTable [assignment('i, 1)], ('id = 2)\n"
        + "+- 'UnresolvedRelation [diets], [__required_write_privileges__=UPDATE], false"),
      ['diets'],
    ));
    expect(v.estado).toBe('acuerdo');
  });

  it('NO-MEDIDO si el motor no contesta — y NO es un aprobado', async () => {
    const v = await auditarPlan(entrada(new Error('motor caído'), ['diets']));
    expect(v.estado).toBe('no-medido');
  });

  it('ILEGIBLE si el motor devolvió un error de planificación como texto', async () => {
    const v = await auditarPlan(entrada(
      'Error occurred during query planning: [INTERNAL_ERROR] Unexpected table relation',
      ['diets'],
    ));
    expect(v.estado).toBe('ilegible');
  });

  it('NUNCA lanza, ni con el motor roto', async () => {
    await expect(auditarPlan(entrada(new Error('boom'), []))).resolves.toBeDefined();
  });

  it('la caché es por SQL y evita el segundo viaje', async () => {
    let viajes = 0;
    const contador = {
      engine: 'spark' as const,
      capabilities: () => ({ substrate: 'iceberg' as const, sql: true }) as never,
      runQuery: async () => {
        viajes++;
        return { columns: [{ name: 'p' }], rows: [{ p: conPlan("'Project [*]\n+- 'UnresolvedRelation [diets], [], false") }] } as never;
      },
    };
    const e = { engine: contador as never, sqlEjecutado: 'SELECT * FROM diets', vioLaPuerta: ['diets'], session: {} as never };
    await auditarPlan(e);
    await auditarPlan(e);
    expect(viajes).toBe(1);
  });
});

describe('P·4 · el modo y el criterio de salida', () => {
  it('por defecto está APAGADO', () => {
    delete process.env.PLAN_AUDITOR;
    expect(modoDelAuditor()).toBe('off');
  });

  it('sólo reconoce shadow y enforce; cualquier otra cosa es off', () => {
    process.env.PLAN_AUDITOR = 'shadow';
    expect(modoDelAuditor()).toBe('shadow');
    process.env.PLAN_AUDITOR = 'sí porfa';
    expect(modoDelAuditor()).toBe('off');
    delete process.env.PLAN_AUDITOR;
  });

  it('⭐ el criterio de salida está DECLARADO, no es folclore', () => {
    // Un modo sombra sin criterio de salida se queda de sombra para siempre, y eso
    // sería institucionalizar el parser differential. Que esté en el código —y no sólo
    // en un doc— es lo que lo hace exigible.
    expect(CRITERIO_DE_SALIDA.formasDistintasEnProduccion).toBeGreaterThan(0);
    expect(CRITERIO_DE_SALIDA.formasDelCorpus).toBeGreaterThan(0);
    expect(CRITERIO_DE_SALIDA.discrepanciasSinExplicar).toBe(0);
  });

  it('⭐⭐ el criterio mide COBERTURA, no CALENDARIO', () => {
    // Los 14 días eran un sustituto de cobertura, y malo con un solo inquilino: dos
    // semanas de este tráfico no traen más formas que una tarde de sondas deliberadas.
    // Que no haya campo de días es la decisión, y este test la fija: si alguien lo
    // reintroduce, tiene que discutirlo aquí.
    expect(CRITERIO_DE_SALIDA).not.toHaveProperty('diasDeTrafico');
    // ⚠️ Y tampoco vuelve el VOLUMEN: `queriesConVeredicto` medía repeticiones, y el
    // auditor cachea por hash ⇒ N ejecuciones de la misma query eran UNA medición
    // repetida N veces. Se sustituyó por diversidad; que no regrese.
    expect(CRITERIO_DE_SALIDA).not.toHaveProperty('queriesConVeredicto');
    // ⭐ La diversidad exigida a la realidad NO puede superar la que el arnés demuestra:
    // las 17 formas colapsan en 12 SQL distintos tras la reescritura, así que pedir 17
    // sería un criterio imposible disfrazado de exigente.
    expect(CRITERIO_DE_SALIDA.formasDistintasEnProduccion)
      .toBeLessThanOrEqual(CRITERIO_DE_SALIDA.formasDelCorpus);
    // ⚠️ El número de formas sale del CORPUS, no de la nada — pero es un SUBCONJUNTO:
    // el arnés omite 10 por diseño y la puerta rechaza 4 por política suya. Lo que este
    // test impide es que alguien lo suba por encima de lo que existe, o lo ponga a 0.
    expect(CRITERIO_DE_SALIDA.formasDelCorpus).toBeGreaterThan(0);
    expect(CRITERIO_DE_SALIDA.formasDelCorpus).toBeLessThanOrEqual(PLAN_CORPUS.length);
  });
});

// ── ⭐⭐⭐ EL LATIDO — lo que hace que el criterio se pueda CUMPLIR ───────────
//
// El defecto que estos tests fijan es de LÓGICA, no de fontanería: el auditor sólo
// escribía al discrepar y el gate anclaba su ventana en la primera escritura ⇒ con la
// sombra funcionando perfecto el criterio era INSATISFACIBLE. Cada test de aquí abajo
// corresponde a una pata de ese fallo.

const WS = '11111111-2222-3333-4444-555555555555';
const acuerdo = { estado: 'acuerdo' as const, referencias: ['a'] };

/**
 * ⚠️ Hay que esperar de verdad, y el motivo es una PROPIEDAD, no una molestia del test:
 * la escritura del auditor está fuera del camino de la query a propósito —`void` + una
 * importación dinámica—, porque registrar nunca puede tumbar una consulta. Un
 * `await Promise.resolve()` no cruza esa importación, y el test daba cero escrituras
 * mientras el código funcionaba. El instrumento otra vez antes que el sistema.
 */
const vaciar = () => new Promise((r) => setTimeout(r, 0));

describe('P·4·bis · el latido', () => {
  beforeEach(() => { escritas.length = 0; reiniciarLatido(); });

  it('⭐ LATE aunque TODO sean acuerdos — que es el caso en el que antes callaba', async () => {
    anotarVeredicto(acuerdo, 'shadow', WS, 'SELECT 1');
    await vaciar();
    const latidos = escritas.filter((f) => String(f.denied_reason).startsWith(LATIDO_PREFIJO));
    expect(latidos).toHaveLength(1);
    expect(estadoLatido().veredictos).toBe(1);
  });

  it('late al PRIMERO de cada runtime · sin él un runtime corto no dejaría rastro', async () => {
    anotarVeredicto(acuerdo, 'shadow', WS, 'q');
    await vaciar();
    expect(escritas).toHaveLength(1);
  });

  it(`y luego cada ${LATIDO_CADA}, no una fila por query`, async () => {
    for (let i = 0; i < LATIDO_CADA; i++) anotarVeredicto(acuerdo, 'shadow', WS, `q${i}`);
    await vaciar();
    // el nº1 (arranque) y el nº LATIDO_CADA. Ni uno más: el coste es el argumento.
    expect(escritas.filter((f) => String(f.denied_reason).startsWith(LATIDO_PREFIJO))).toHaveLength(2);
  });

  it('⭐⭐ lleva DELTAS, así que la suma de las filas es el total exacto', async () => {
    for (let i = 0; i < LATIDO_CADA; i++) anotarVeredicto(acuerdo, 'shadow', WS, `q${i}`);
    await vaciar();
    const suma = escritas
      .map((f) => leerLatido(f.denied_reason))
      .filter(Boolean)
      .reduce((a, l) => a + l!.veredictos, 0);
    // Con acumulados esto habría dado 1 + LATIDO_CADA. Con deltas da el número real.
    expect(suma).toBe(LATIDO_CADA);
  });

  it('⭐ `ilegible` y `no-medido` NO cuentan como veredicto — el volumen sin calidad no aprueba', async () => {
    anotarVeredicto({ estado: 'no-medido', motivo: 'motor caído' }, 'shadow', WS, 'q1');
    anotarVeredicto({ estado: 'ilegible', motivo: 'forma-desconocida' }, 'shadow', WS, 'q2');
    await vaciar();
    expect(estadoLatido()).toMatchObject({ veredictos: 0, sinVeredicto: 2 });
    // El latido va DESPUÉS de la discrepancia en la misma llamada: se busca, no se
    // asume la posición. Un índice fijo mediría el orden de escritura, no el contenido.
    const latidos = escritas.map((f) => leerLatido(f.denied_reason)).filter(Boolean);
    expect(latidos[0]).toMatchObject({ veredictos: 0, sinVeredicto: 1 });
  });

  it('un `no-vista` sigue escribiéndose como discrepancia, aparte del latido', async () => {
    anotarVeredicto({ estado: 'no-vista', faltan: ['x'], referencias: ['x'] }, 'shadow', WS, 'q');
    await vaciar();
    expect(escritas.filter((f) => String(f.denied_reason).includes('no-vista'))).toHaveLength(1);
    expect(escritas.filter((f) => String(f.denied_reason).startsWith(LATIDO_PREFIJO))).toHaveLength(1);
  });

  it('sin workspace no se inventa una fila', async () => {
    anotarVeredicto(acuerdo, 'shadow', null, 'q');
    await vaciar();
    expect(escritas).toHaveLength(0);
  });

  it('⭐ el emisor y el lector comparten la forma — el día que divergen, el gate miente', () => {
    expect(leerLatido(formatearLatido('shadow', 7, 2, ''))).toEqual({ modo: 'shadow', veredictos: 7, sinVeredicto: 2, origen: null });
    // ⭐ Y con origen: es lo que impide que el arnés se cuente como tráfico de usuario.
    expect(leerLatido(formatearLatido('shadow', 7, 2, 'arnes'))).toEqual({ modo: 'shadow', veredictos: 7, sinVeredicto: 2, origen: 'arnes' });
    // Y lo que NO es un latido no se lee como uno vacío: se lee como nada.
    expect(leerLatido('shadow:no-vista faltan=[a]')).toBeNull();
    expect(leerLatido('latido:shadow malformado')).toBeNull();
    expect(leerLatido(null)).toBeNull();
  });
});

describe('P·4·bis · la comparación es SIMÉTRICA (lo destapó N·3)', () => {
  const conPlan2 = (p: string) => `== Parsed Logical Plan ==\n${p}\n\n== Analyzed Logical Plan ==\nx`;
  const motor2 = (plan: string) => ({
    engine: 'spark' as const,
    capabilities: () => ({ substrate: 'iceberg' as const, sql: true }) as never,
    runQuery: async () => ({ columns: [{ name: 'p' }], rows: [{ p: plan }] }) as never,
  });

  it('⭐ la puerta anota la coordenada LÓGICA y el plan devuelve la FÍSICA → acuerdo', async () => {
    // El caso exacto que midió el arnés: con el namespace opaco los dos lados escriben
    // cadenas distintas para la MISMA tabla. Antes daba `no-vista` — un falso positivo
    // que en `enforce` habría rechazado la query de un usuario legítimo.
    limpiarCacheAuditor();
    const v = await auditarPlan({
      engine: motor2(conPlan2("'UpdateTable\n+- 'UnresolvedRelation [prod, w_abc123, p4_fx_a], [__required_write_privileges__=UPDATE], false")) as never,
      sqlEjecutado: 'UPDATE prod.w_abc123.p4_fx_a SET v = v',
      vioLaPuerta: ['main.default.p4_fx_a'],
      session: {} as never,
    });
    expect(v.estado).toBe('acuerdo');
  });

  it('⛔ y sigue cazando lo que la puerta NO vio — la severidad no se afloja', async () => {
    limpiarCacheAuditor();
    const v = await auditarPlan({
      engine: motor2(conPlan2("'Project [*]\n+- 'UnresolvedRelation [prod, w_abc123, secreta], [], false")) as never,
      sqlEjecutado: 'SELECT * FROM prod.w_abc123.secreta',
      vioLaPuerta: ['main.default.p4_fx_a'],
      session: {} as never,
    });
    expect(v.estado).toBe('no-vista');
  });
});
