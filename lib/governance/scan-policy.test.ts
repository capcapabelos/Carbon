// ═══════════════════════════════════════════════════════════════════
// S·3 · La política, inyectada en el plan.
//
// Lo que se vigila: que **lo que no se sabe aplicar DENIEGUE**. Un plan servido sin el
// filtro que la política pedía no da error — deja ver lo prohibido. Cada caso de «aquí no
// puedo» tiene su test comprobando que `denegar` es `true`.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import { gobernarPlan } from './scan-policy';
import type { EffectivePolicy, PolicyType, SecurableKind } from './policy';

const PRINCIPAL = { userId: 'user_1', roles: ['ws-editor'] };

function ef(
  type: PolicyType,
  content: Record<string, unknown>,
  opts: { id?: string; kind?: SecurableKind; name?: string } = {},
): EffectivePolicy {
  return {
    type,
    strategy: 'union',
    policy: {
      id: opts.id ?? `pol_${type}`,
      workspaceId: 'ws_1',
      name: opts.name ?? `política ${type}`,
      description: '',
      type,
      content,
      enabled: true,
    },
    source: { kind: opts.kind ?? 'workspace', id: 'sec_1' },
    inherited: false,
  };
}

const g = (pols: EffectivePolicy[]) => gobernarPlan(PRINCIPAL, 'ds_1', 'clientes', pols);

const ES = { type: 'eq', term: 'region', value: 'ES' };
const ACTIVO = { type: 'eq', term: 'activo', value: true };

describe('⭐ el caso que da sentido a S·3', () => {
  it('sin políticas no se filtra ni se deniega', () => {
    const r = g([]);
    expect(r.denegar).toBe(false);
    expect(r.filter).toBeNull();
  });

  it('una política con `expression` se convierte en el `filter` del plan', () => {
    const r = g([ef('row_filter', { predicate: "region = 'ES'", expression: ES })]);
    expect(r.denegar).toBe(false);
    expect(r.filter).toEqual(ES);
  });

  it('⭐ dos políticas se combinan con AND — un nivel específico sólo puede restringir más', () => {
    const r = g([
      ef('row_filter', { predicate: "region = 'ES'", expression: ES }, { id: 'p1' }),
      ef('row_filter', { predicate: 'activo = true', expression: ACTIVO }, { id: 'p2', kind: 'dataset' }),
    ]);
    expect(r.filter).toEqual({ type: 'and', left: ES, right: ACTIVO });
  });

  it('un rol exento no arrastra su filtro al plan', () => {
    const r = g([ef('row_filter', { predicate: "region = 'ES'", expression: ES, exceptRoles: ['ws-editor'] })]);
    expect(r.denegar).toBe(false);
    expect(r.filter).toBeNull();
  });

  it('y la procedencia viaja, para poder decir POR QUÉ se vio menos', () => {
    const r = g([ef('row_filter', { predicate: "region = 'ES'", expression: ES }, { name: 'sólo mi región' })]);
    expect(r.procedencia.some((p) => p.policyName === 'sólo mi región')).toBe(true);
  });
});

describe('⛔⛔ lo que no se sabe aplicar DENIEGA — nunca se sirve sin filtrar', () => {
  it('⭐ un `row_filter` SIN `expression` deniega el plan', () => {
    // Sólo trae SQL, que es para el otro punto de aplicación. Servirlo sin filtro dejaría
    // ver justo lo que la política prohíbe.
    const r = g([ef('row_filter', { predicate: "region = 'ES'" }, { name: 'sin expresión' })]);
    expect(r.denegar).toBe(true);
    expect(r.filter).toBeNull();
    expect(r.motivo).toMatch(/expression/);
    expect(r.motivo).toMatch(/sin expresión/); // dice CUÁL, para poder arreglarla
  });

  it('⭐⭐ una `column_mask` deniega — medido: el plan no puede enmascarar', () => {
    const r = g([ef('column_mask', { column: 'dni', masking: 'null' })]);
    expect(r.denegar).toBe(true);
    expect(r.motivo).toMatch(/máscara de columna/);
  });

  it('una máscara deniega aunque el filtro de fila sí se pudiera aplicar', () => {
    const r = g([
      ef('row_filter', { predicate: "region = 'ES'", expression: ES }, { id: 'p1' }),
      ef('column_mask', { column: 'dni', masking: 'null' }, { id: 'p2' }),
    ]);
    expect(r.denegar).toBe(true);
  });

  it('un predicado que el aplicador tuvo que CERRAR también deniega', () => {
    // `1 = 0` no tiene equivalente que merezca inventarse, y servir sin filtro sería lo
    // contrario de lo que pedía la política.
    const r = g([ef('row_filter', { predicate: 'x = 1; DROP TABLE t', expression: ES })]);
    expect(r.denegar).toBe(true);
    expect(r.motivo).toMatch(/no se pudo evaluar/);
  });

  it('⚠️ y una `expression` que no es un objeto no cuela', () => {
    const r = g([ef('row_filter', { predicate: "region = 'ES'", expression: 'eq(region, ES)' as never })]);
    expect(r.denegar).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ S·4 · LA CONMUTACIÓN DEL VENDING — la puerta de atrás de S·3.
//
// Un plan filtrado no sirve de nada si el motor puede pedir la llave y leerse los Parquet
// enteros. Pero cortar el vending sin más rompe la lectura (Spark pide la credencial ANTES
// del plan), así que la regla es **no vender a quien no pasa por el plan**.
// ═══════════════════════════════════════════════════════════════════

import { decidirVending, tienePoliticaDeCelda } from './scan-policy';

const MOTOR = { esMotorDePuerta: true, planActivo: true };

describe('S·4 · ¿se vende credencial?', () => {
  it('sin política de celda se vende a todos — el 95 % del catálogo no cambia', () => {
    expect(decidirVending([], MOTOR).permitir).toBe(true);
    expect(decidirVending([], { esMotorDePuerta: false, planActivo: false }).permitir).toBe(true);
    expect(decidirVending([ef('retention', { softDeleteDays: 7 })], { esMotorDePuerta: false, planActivo: false }).permitir).toBe(true);
  });

  it('⭐⭐ con `row_filter`, a un cliente que NO pasa por el plan NO se le vende', () => {
    const r = decidirVending([ef('row_filter', { predicate: 'x', expression: ES })], { esMotorDePuerta: false, planActivo: true });
    expect(r.permitir).toBe(false);
    expect(r.motivo).toMatch(/directamente|motor gobernado/);
  });

  it('⭐⭐ y con `column_mask` tampoco — es la que ni siquiera se puede aplicar en el plan', () => {
    expect(decidirVending([ef('column_mask', { column: 'dni', masking: 'null' })], { esMotorDePuerta: false, planActivo: true }).permitir).toBe(false);
  });

  it('al motor de la puerta SÍ se le vende: su lectura va por el plan gobernado', () => {
    expect(decidirVending([ef('row_filter', { predicate: 'x', expression: ES })], MOTOR).permitir).toBe(true);
  });

  it('⭐⭐⭐ pero NO si el plan está apagado — entonces ese motor planifica en cliente', () => {
    // La confianza sale de una condición MEDIBLE, no de un nombre en una lista: con el
    // canary apagado, nuestro propio Spark no aplica ninguna política.
    const r = decidirVending([ef('row_filter', { predicate: 'x', expression: ES })], { esMotorDePuerta: true, planActivo: false });
    expect(r.permitir).toBe(false);
    expect(r.motivo).toMatch(/no está activa/);
  });
});

describe('S·4 · qué cuenta como política de celda', () => {
  it('`row_filter` y `column_mask` sí; el ciclo de vida no', () => {
    expect(tienePoliticaDeCelda([ef('row_filter', { predicate: 'x', expression: ES })])).toBe(true);
    expect(tienePoliticaDeCelda([ef('column_mask', { column: 'd', masking: 'null' })])).toBe(true);
    expect(tienePoliticaDeCelda([ef('retention', { softDeleteDays: 7 })])).toBe(false);
    expect(tienePoliticaDeCelda([])).toBe(false);
  });
});
