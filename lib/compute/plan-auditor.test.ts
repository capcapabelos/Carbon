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

import { describe, expect, it, beforeEach } from 'vitest';
import { auditarPlan, limpiarCacheAuditor, modoDelAuditor, CRITERIO_DE_SALIDA } from './plan-auditor';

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
    expect(CRITERIO_DE_SALIDA.queriesSinDiscrepancia).toBeGreaterThan(0);
    expect(CRITERIO_DE_SALIDA.diasDeTrafico).toBeGreaterThan(0);
    expect(CRITERIO_DE_SALIDA.discrepanciasSinExplicar).toBe(0);
  });
});
