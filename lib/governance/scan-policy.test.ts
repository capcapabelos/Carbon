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
