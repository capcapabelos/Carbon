// lib/warehouse/query/delete-null-guard.test.ts
//
// ⭐⭐⭐ P·6 · el guardián del `DELETE`. **En frío**, sobre las formas de predicado que
// `p6-0-formas-del-predicado.ts` midió contra el motor real — no inventadas.
//
// Cada caso lleva al lado el resultado que `c3-diag-nulos2.ts` midió sobre filas
// reales: si la fila con NULL sobrevivió o no. Eso es lo que hace que este test valga
// como protección y no como comprobación de una regex.

import { describe, expect, it } from 'vitest';
import { riesgoDeBorradoConNulos, explicarRiesgo, modoDelGuardian } from './delete-null-guard';
import type { HechosDelPlan } from './plan-facts';

const del = (argumentos: string): HechosDelPlan => ({
  verbo: 'DELETE', destino: ['t'], privilegiosRequeridos: ['DELETE'],
  referencias: [['t']], funcionesDeTabla: [], argumentos,
});

describe('P·6 · lo que DEBE marcar (la fila NULL se perdía, medido)', () => {
  // Las tres se escriben distinto y el motor las normaliza a la MISMA forma.
  it.each([
    ["s <> 'a'", "NOT ('s = a)"],
    ["s != 'a'", "NOT ('s = a)"],
    ["NOT (s = 'a')", "NOT ('s = a)"],
  ])('%s', (_escrito, plan) => {
    const r = riesgoDeBorradoConNulos(del(plan));
    expect(r).not.toBeNull();
    expect(r!.columnas).toEqual(['s']);
  });

  it('⚠️ compuesto: marca la columna de la igualdad NEGADA, no la de la igualdad', () => {
    // `id <> 1 AND s = 'b'` → `(NOT ('id = 1) AND ('s = b))`.
    // C3 midió que con SUS datos la fila NULL sobrevivió — pero **sólo porque el NULL
    // estaba en `s`, no en `id`**. Si `id` pudiera ser NULL, ese DELETE lo borraría.
    // ⇒ marcarlo es CORRECTO; no marcarlo sería confundir «no pasó con estos datos»
    // con «no puede pasar».
    const r = riesgoDeBorradoConNulos(del("(NOT ('id = 1) AND ('s = b))"));
    expect(r!.columnas).toEqual(['id']);
  });

  it('marca varias columnas si hay varias desigualdades', () => {
    const r = riesgoDeBorradoConNulos(del("(NOT ('a = 1) AND NOT ('b = 2))"));
    expect(r!.columnas).toEqual(['a', 'b']);
  });
});

describe('P·6 · lo que NO debe marcar (la fila NULL sobrevivió, medido)', () => {
  it('⭐ el rodeo del usuario: `AND col IS NOT NULL` ya protege', () => {
    // `s <> 'a' AND s IS NOT NULL` → `(NOT ('s = a) AND isnotnull('s))`
    expect(riesgoDeBorradoConNulos(del("(NOT ('s = a) AND isnotnull('s))"))).toBeNull();
  });

  it('⭐ doble negación: `NOT (s <> \'a\')` → `NOT NOT (…)`, y conserva la fila', () => {
    expect(riesgoDeBorradoConNulos(del("NOT NOT ('s = a)"))).toBeNull();
  });

  it('la negación de OTRA cosa no es el problema: `NOT (s > \'a\')`', () => {
    expect(riesgoDeBorradoConNulos(del("NOT ('s > a)"))).toBeNull();
  });

  it.each([
    ['igualdad simple', "('s = a)"],
    ['mayor que', "('s > a)"],
    ['IS NULL', "isnull('s)"],
    ['NOT IN', "NOT 's IN (a)"],
    ['igualdad null-safe', "('s <=> a)"],
  ])('%s', (_n, plan) => {
    expect(riesgoDeBorradoConNulos(del(plan))).toBeNull();
  });

  it('⭐ un UPDATE con el MISMO predicado no se marca — se comporta bien (medido)', () => {
    const h: HechosDelPlan = { ...del("NOT ('s = a)"), verbo: 'UPDATE' };
    expect(riesgoDeBorradoConNulos(h)).toBeNull();
  });

  it('una lectura no se mira', () => {
    const h: HechosDelPlan = { ...del("NOT ('s = a)"), verbo: 'SELECT', argumentos: null };
    expect(riesgoDeBorradoConNulos(h)).toBeNull();
  });
});

describe('P·6 · la política y el mensaje', () => {
  it('⭐ por defecto RECHAZA — el defecto destruye datos hoy', () => {
    delete process.env.DELETE_NULL_GUARD;
    expect(modoDelGuardian()).toBe('reject');
  });

  it('se puede bajar a warn u off, explícitamente', () => {
    process.env.DELETE_NULL_GUARD = 'warn';
    expect(modoDelGuardian()).toBe('warn');
    process.env.DELETE_NULL_GUARD = 'off';
    expect(modoDelGuardian()).toBe('off');
    // Cualquier valor que no se entienda vuelve a lo SEGURO, no a lo permisivo.
    process.env.DELETE_NULL_GUARD = 'quizá';
    expect(modoDelGuardian()).toBe('reject');
    delete process.env.DELETE_NULL_GUARD;
  });

  it('⭐ el mensaje trae el ARREGLO exacto, no sólo la queja', () => {
    const r = riesgoDeBorradoConNulos(del("NOT ('nombre = x)"))!;
    const m = explicarRiesgo(r);
    expect(m).toContain('AND nombre IS NOT NULL');
    expect(m).toContain('TRUE');
  });
});
