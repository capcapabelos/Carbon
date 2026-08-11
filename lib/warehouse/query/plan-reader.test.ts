// lib/warehouse/query/plan-reader.test.ts
//
// ⭐⭐ P·2 · el lector, contra las fixtures de P·1. **EN FRÍO**: sin red, sin motor.
//
// Es lo que hace que estos tests existan de verdad. Un test que necesita el cluster
// encendido no se corre, y un test que no se corre no protege nada — la misma
// disciplina que M3 se impuso y la que hizo posible el trinquete del contrato.
//
// La comparación es ESTRICTA a propósito, incluidos los casos marcados `provisional`
// en el corpus: `provisional` significa «este esperado lo escribí sin medir», y la
// forma de resolverlo es **mirar la medición y decidir** —promover o corregir—, no
// dejar un test blando que nunca falla.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PLAN_CORPUS } from './plan-corpus';
import { leerPlan } from './plan-reader';

interface Fixture { sql: string; ok: boolean; parsed?: string; error?: string }
const FIXTURES: { motor: string; bundle: string; casos: Record<string, Fixture> } =
  JSON.parse(readFileSync('lib/warehouse/query/plan-fixtures.json', 'utf8'));

describe('P·2 · el lector de planes', () => {
  it('las fixtures cubren todo el corpus', () => {
    const faltan = PLAN_CORPUS.filter((c) => !FIXTURES.casos[c.id]).map((c) => c.id);
    expect(faltan).toEqual([]);
  });

  for (const caso of PLAN_CORPUS) {
    const fx = FIXTURES.casos[caso.id];
    if (!fx) continue;
    const marca = caso.confianza === 'provisional' ? ' ~' : '';

    it(`${caso.id}${marca}`, () => {
      // El lector recibe lo que el motor devolvió: el plan, o el error.
      const r = leerPlan(fx.ok ? (fx.parsed ?? '') : (fx.error ?? ''));

      if (caso.espera === null) {
        // ⛔ Tiene que RECHAZAR. Es el caso fail-closed, y es el que más importa:
        // devolver «sin hechos» aquí dejaría pasar una query que aparenta no tocar nada.
        expect(r.ok, `debía rechazarse: ${caso.porque.slice(0, 80)}`).toBe(false);
        return;
      }

      expect(r.ok, r.ok ? '' : `el lector rechazó: ${(r as any).detalle}`).toBe(true);
      if (!r.ok) return;
      expect(r.hechos).toEqual(caso.espera);
    });
  }
});

describe('P·2 · la guardia fail-closed', () => {
  it('rechaza un nodo desconocido que puede introducir datos', () => {
    const r = leerPlan("'Project [*]\n+- 'UnresolvedInventadoRelation [x], [], false");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toBe('forma-desconocida');
  });

  it('rechaza una raíz de plan que no reconoce', () => {
    const r = leerPlan("'ComandoQueNoExiste algo");
    expect(r.ok).toBe(false);
  });

  it('ATRAVIESA los nodos que sólo transforman, sin conocerlos', () => {
    // Un `Sort` no mete datos: exigir conocerlo rompería el editor sin comprar nada.
    const r = leerPlan("'Sort [x ASC]\n+- 'Project [*]\n   +- 'UnresolvedRelation [t], [], false");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.hechos.referencias).toEqual([['t']]);
  });

  it('un error de PLANIFICACIÓN no es «sin hechos»', () => {
    const r = leerPlan('Error occurred during query planning: [INTERNAL_ERROR] Unexpected table relation');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toBe('forma-desconocida');
  });

  it('distingue la sintaxis rota de todo lo demás', () => {
    const r = leerPlan('ParseException: [PARSE_SYNTAX_ERROR] Syntax error at or near ...');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toBe('sintaxis');
  });
});
