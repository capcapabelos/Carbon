// ═══════════════════════════════════════════════════════════════════
// F·2 · El aplicador de política de celda.
//
// Se prueba ENTERO sin base de datos ni motor: ésa es la razón de que el módulo sea
// puro. Lo que se vigila aquí no es que «funcione», sino las tres decisiones de
// seguridad — porque las tres fallan en la dirección peligrosa si se tuercen, y ninguna
// daría error: darían acceso.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import { aplicarPoliticaDeCelda, predicadoUnico, type ObjetoResuelto } from './policy-applier';
import type { EffectivePolicy, PolicyType, SecurableKind } from './policy';

const PRINCIPAL = { userId: 'user_1', roles: ['ws-editor'] };

function ef(
  type: PolicyType,
  content: Record<string, unknown>,
  opts: { kind?: SecurableKind; id?: string; inherited?: boolean; enabled?: boolean; name?: string } = {},
): EffectivePolicy {
  return {
    type,
    strategy: 'union',
    policy: {
      id: opts.id ?? `pol_${type}_${opts.kind ?? 'ws'}`,
      workspaceId: 'ws_1',
      name: opts.name ?? `política ${type}`,
      description: '',
      type,
      content,
      enabled: opts.enabled ?? true,
    },
    source: { kind: opts.kind ?? 'workspace', id: 'sec_1' },
    inherited: opts.inherited ?? false,
  };
}

function objeto(politicas: EffectivePolicy[]): ObjetoResuelto {
  return { datasetId: 'ds_1', referencia: 'animals', politicas };
}

describe('sin políticas no restringe', () => {
  it('devuelve el objeto sin filtros ni máscaras', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([])]);
    expect(r.restricciones[0]!.filtros).toEqual([]);
    expect(r.restricciones[0]!.mascaras).toEqual([]);
    expect(r.huboFalloCerrado).toBe(false);
    expect(predicadoUnico(r.restricciones[0]!)).toBeNull();
  });
});

describe('⭐ decisión ① · los filtros se ACUMULAN, no se sustituyen', () => {
  it('dos niveles dan DOS predicados unidos con AND', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([
      ef('row_filter', { predicate: "region = 'ES'" }, { kind: 'workspace', id: 'p1', inherited: true }),
      ef('row_filter', { predicate: 'activo = true' }, { kind: 'dataset', id: 'p2' }),
    ])]);
    expect(predicadoUnico(r.restricciones[0]!)).toBe("(region = 'ES') AND (activo = true)");
  });

  it('⛔ REGRESIÓN · el más específico NO puede ampliar lo del workspace', () => {
    // Si esto fallara devolviendo sólo `1 = 1`, un adjunto en el dataset habría
    // ANULADO el filtro del workspace. Es el fallo que `override` habría permitido.
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([
      ef('row_filter', { predicate: "region = 'ES'" }, { kind: 'workspace', id: 'p1' }),
      ef('row_filter', { predicate: '1 = 1' }, { kind: 'dataset', id: 'p2' }),
    ])]);
    expect(predicadoUnico(r.restricciones[0]!)).toContain("region = 'ES'");
  });

  it('⭐ cada predicado va entre PARÉNTESIS — sin ellos un OR se asocia mal y abre', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([
      ef('row_filter', { predicate: "a = 1 OR b = 2" }, { id: 'p1' }),
      ef('row_filter', { predicate: 'c = 3' }, { id: 'p2' }),
    ])]);
    // Sin paréntesis sería `a = 1 OR b = 2 AND c = 3`, que por precedencia deja pasar
    // todo lo que cumpla `a = 1`.
    expect(predicadoUnico(r.restricciones[0]!)).toBe('(a = 1 OR b = 2) AND (c = 3)');
  });
});

describe('⭐⭐ decisión ② · se falla CERRADO, nunca ignorando', () => {
  for (const malo of ["x = 1; DROP TABLE t", "x = 1 -- ", "x = 1 /* c */", '   ']) {
    it(`un predicado inseguro (${JSON.stringify(malo)}) CIERRA en vez de desaparecer`, () => {
      const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([ef('row_filter', { predicate: malo }, { id: 'p1' })])]);
      expect(predicadoUnico(r.restricciones[0]!)).toBe('1 = 0');
      expect(r.huboFalloCerrado).toBe(true);
      expect(r.restricciones[0]!.procedencia[0]!.descartada).toMatch(/cierra/);
    });
  }

  it('un predicado que falta tampoco se ignora', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([ef('row_filter', {}, { id: 'p1' })])]);
    expect(predicadoUnico(r.restricciones[0]!)).toBe('1 = 0');
  });

  it('una máscara con expresión insegura TAPA la columna entera', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([
      ef('column_mask', { column: 'dni', masking: 'expression', expression: "x; DROP TABLE t" }, { id: 'p1' }),
    ])]);
    expect(r.restricciones[0]!.mascaras).toEqual([{ columna: 'dni', expresion: 'NULL' }]);
    expect(r.huboFalloCerrado).toBe(true);
  });
});

describe('⭐⭐ decisión ③ · ante dos máscaras gana la MÁS RESTRICTIVA', () => {
  it('`null` del workspace gana a `expression` del dataset', () => {
    // Con «la más específica» ganaría la del dataset y DESTAPARÍA lo que el workspace
    // tapó — la decisión ① burlada por otra puerta.
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([
      ef('column_mask', { column: 'dni', masking: 'null' }, { kind: 'workspace', id: 'p1', inherited: true }),
      ef('column_mask', { column: 'dni', masking: 'expression', expression: 'dni' }, { kind: 'dataset', id: 'p2' }),
    ])]);
    expect(r.restricciones[0]!.mascaras).toEqual([{ columna: 'dni', expresion: 'NULL' }]);
  });

  it('y el orden de llegada no cambia el resultado', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([
      ef('column_mask', { column: 'dni', masking: 'hash' }, { kind: 'dataset', id: 'p2' }),
      ef('column_mask', { column: 'dni', masking: 'redact' }, { kind: 'workspace', id: 'p1' }),
    ])]);
    expect(r.restricciones[0]!.mascaras[0]!.expresion).toBe("'***'");
  });

  it('columnas distintas se acumulan, y salen ordenadas', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([
      ef('column_mask', { column: 'telefono', masking: 'redact' }, { id: 'p2' }),
      ef('column_mask', { column: 'dni', masking: 'null' }, { id: 'p1' }),
    ])]);
    expect(r.restricciones[0]!.mascaras.map((m) => m.columna)).toEqual(['dni', 'telefono']);
  });
});

describe('las formas de máscara', () => {
  it('hash conserva la igualdad sin dejar leer', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([ef('column_mask', { column: 'email', masking: 'hash' }, { id: 'p1' })])]);
    expect(r.restricciones[0]!.mascaras[0]!.expresion).toBe('sha2(CAST(email AS STRING), 256)');
  });

  it('una expresión limpia se respeta', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([
      ef('column_mask', { column: 'iban', masking: 'expression', expression: "concat('****', right(iban, 4))" }, { id: 'p1' }),
    ])]);
    expect(r.restricciones[0]!.mascaras[0]!.expresion).toBe("concat('****', right(iban, 4))");
  });

  it('un tipo de máscara desconocido no pasa como si nada', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([ef('column_mask', { column: 'x', masking: 'invento' }, { id: 'p1' })])]);
    expect(r.restricciones[0]!.mascaras).toEqual([]);
    expect(r.huboFalloCerrado).toBe(true);
  });
});

describe('exenciones por rol', () => {
  it('un rol exento no sufre el filtro, y queda dicho POR QUÉ', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([
      ef('row_filter', { predicate: "region = 'ES'", exceptRoles: ['WS-Editor'] }, { id: 'p1' }),
    ])]);
    expect(r.restricciones[0]!.filtros).toEqual([]);
    expect(r.restricciones[0]!.procedencia[0]!.descartada).toMatch(/exento/);
  });

  it('un rol que NO está en la lista sí lo sufre', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([
      ef('row_filter', { predicate: "region = 'ES'", exceptRoles: ['ws-owner'] }, { id: 'p1' }),
    ])]);
    expect(predicadoUnico(r.restricciones[0]!)).toBe("(region = 'ES')");
  });
});

describe('trazabilidad', () => {
  it('cada restricción dice qué política la impuso y desde qué nivel', () => {
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [objeto([
      ef('row_filter', { predicate: 'a = 1' }, { kind: 'schema', id: 'p1', inherited: true, name: 'sólo mi región' }),
    ])]);
    const p = r.restricciones[0]!.procedencia[0]!;
    expect(p).toMatchObject({ tipo: 'row_filter', policyId: 'p1', policyName: 'sólo mi región', heredada: true });
    expect(p.origen.kind).toBe('schema');
  });
});

describe('varios objetos en una consulta', () => {
  it('cada uno lleva SU restricción, sin contaminarse', () => {
    const a: ObjetoResuelto = { datasetId: 'ds_a', referencia: 'animals', politicas: [ef('row_filter', { predicate: 'a = 1' }, { id: 'p1' })] };
    const b: ObjetoResuelto = { datasetId: 'ds_b', referencia: 'jets', politicas: [] };
    const r = aplicarPoliticaDeCelda(PRINCIPAL, [a, b]);
    expect(predicadoUnico(r.restricciones[0]!)).toBe('(a = 1)');
    expect(predicadoUnico(r.restricciones[1]!)).toBeNull();
  });
});
