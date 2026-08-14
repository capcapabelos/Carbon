// lib/governance/policy.test.ts
//
// C1 · El resolvedor de políticas del Index Catalog.
//
// Se prueba EXHAUSTIVAMENTE porque es puro y porque es el sitio donde la
// herencia se decide: si aquí una regla se resuelve al nivel equivocado, la
// gobernanza dice una cosa y aplica otra — que es exactamente el defecto que
// C1 viene a cerrar (cinco superficies que declaran y no aplican).
//
// La tabla de verdad que fija este fichero está en el TSDoc de
// `resolveEffectivePolicies`. Si cambia una, cambia la otra.

import { describe, it, expect } from 'vitest';
import {
  resolveEffectivePolicies,
  effectivePolicyOfType,
  effectivePoliciesOfType,
  validatePolicyContent,
  policyStrategy,
  securableDepth,
  POLICY_TYPES,
  type AttachedPolicy,
  type PolicyRecord,
  type PolicyType,
  type SecurableRef,
} from './policy';

// ── andamio ────────────────────────────────────────────────────────

const WS: SecurableRef = { kind: 'workspace', id: 'ws-1' };
const CAT: SecurableRef = { kind: 'catalog', id: 'cat-1' };
const SCH: SecurableRef = { kind: 'schema', id: 'sch-1' };
const DS: SecurableRef = { kind: 'dataset', id: 'ds-1' };
const CHAIN = [WS, CAT, SCH, DS];

let seq = 0;
function pol(type: PolicyType, content: Record<string, unknown>, enabled = true): PolicyRecord {
  return {
    id: `pol-${String(++seq).padStart(3, '0')}`,
    workspaceId: 'ws-1',
    name: `p${seq}`,
    description: '',
    type,
    content,
    enabled,
  };
}

const at = (securable: SecurableRef, policy: PolicyRecord): AttachedPolicy => ({ policy, securable });

const retention = (days: number, enabled = true) => pol('retention', { softDeleteDays: days }, enabled);
const egress = (value: string, enabled = true) =>
  pol('egress', { mode: 'audit', allow: [{ kind: 'region', value }] }, enabled);

// ── la jerarquía ───────────────────────────────────────────────────

describe('jerarquía de securables', () => {
  it('ordena de menos a más específico', () => {
    expect(securableDepth('workspace')).toBeLessThan(securableDepth('catalog'));
    expect(securableDepth('catalog')).toBeLessThan(securableDepth('schema'));
    expect(securableDepth('schema')).toBeLessThan(securableDepth('dataset'));
  });
});

// ── override ───────────────────────────────────────────────────────

describe('override · gana el más específico', () => {
  it('sin candidatos no hay política efectiva', () => {
    expect(resolveEffectivePolicies(CHAIN, [])).toEqual([]);
  });

  it('un solo candidato en un ancestro se HEREDA', () => {
    const p = retention(30);
    const [eff] = resolveEffectivePolicies(CHAIN, [at(CAT, p)]);
    expect(eff!.policy.id).toBe(p.id);
    expect(eff!.source).toEqual(CAT);
    expect(eff!.inherited).toBe(true);
  });

  it('el nivel más específico GANA a todos sus ancestros', () => {
    const wsP = retention(365);
    const catP = retention(90);
    const dsP = retention(7);
    const eff = resolveEffectivePolicies(CHAIN, [at(WS, wsP), at(CAT, catP), at(DS, dsP)]);
    expect(eff).toHaveLength(1);
    expect(eff[0]!.policy.id).toBe(dsP.id);
    expect(eff[0]!.inherited).toBe(false);
  });

  it('el orden de llegada de los adjuntos NO cambia el resultado', () => {
    const wsP = retention(365);
    const schP = retention(14);
    const a = resolveEffectivePolicies(CHAIN, [at(WS, wsP), at(SCH, schP)]);
    const b = resolveEffectivePolicies(CHAIN, [at(SCH, schP), at(WS, wsP)]);
    expect(a).toEqual(b);
    expect(a[0]!.policy.id).toBe(schP.id);
  });

  it('⭐ un `enabled:false` en el nivel más específico ENMASCARA la herencia', () => {
    const catP = retention(90);
    const dsP = retention(0, /* enabled */ false);
    const eff = resolveEffectivePolicies(CHAIN, [at(CAT, catP), at(DS, dsP)]);
    expect(eff).toEqual([]); // ni la del dataset ni la heredada
  });

  it('un `enabled:false` en un ANCESTRO no impide que rija la del dataset', () => {
    const catP = retention(90, false);
    const dsP = retention(7);
    const eff = resolveEffectivePolicies(CHAIN, [at(CAT, catP), at(DS, dsP)]);
    expect(eff).toHaveLength(1);
    expect(eff[0]!.policy.id).toBe(dsP.id);
  });

  it('un `enabled:false` en un ancestro intermedio enmascara a los de ARRIBA', () => {
    const wsP = retention(365);
    const schP = retention(0, false);
    const eff = resolveEffectivePolicies(CHAIN, [at(WS, wsP), at(SCH, schP)]);
    expect(eff).toEqual([]);
  });
});

// ── union ──────────────────────────────────────────────────────────

describe('union · se acumulan los niveles', () => {
  it('suma todos los niveles, del menos al más específico', () => {
    const wsP = egress('eu');
    const schP = egress('partner-a');
    const eff = effectivePoliciesOfType(
      resolveEffectivePolicies(CHAIN, [at(SCH, schP), at(WS, wsP)]),
      'egress',
    );
    expect(eff.map((e) => e.policy.id)).toEqual([wsP.id, schP.id]);
    expect(eff.map((e) => e.inherited)).toEqual([true, true]);
  });

  it('omite los deshabilitados sin tumbar al resto', () => {
    const wsP = egress('eu');
    const catP = egress('nope', false);
    const dsP = egress('partner-b');
    const eff = effectivePoliciesOfType(
      resolveEffectivePolicies(CHAIN, [at(WS, wsP), at(CAT, catP), at(DS, dsP)]),
      'egress',
    );
    expect(eff.map((e) => e.policy.id)).toEqual([wsP.id, dsP.id]);
    expect(eff[1]!.inherited).toBe(false);
  });

  it('un `union` deshabilitado NO enmascara — ésa es la diferencia con override', () => {
    const wsRet = retention(365);
    const wsEg = egress('eu');
    const dsRet = retention(1, false);
    const dsEg = egress('x', false);
    const eff = resolveEffectivePolicies(CHAIN, [at(WS, wsRet), at(WS, wsEg), at(DS, dsRet), at(DS, dsEg)]);
    // retention (override): el dataset deshabilitado enmascara → nada.
    expect(effectivePoliciesOfType(eff, 'retention')).toEqual([]);
    // egress (union): el del dataset se omite, pero el del workspace sigue.
    expect(effectivePoliciesOfType(eff, 'egress').map((e) => e.policy.id)).toEqual([wsEg.id]);
  });
});

// ── aislamiento y cadenas parciales ────────────────────────────────

describe('aislamiento', () => {
  it('ignora adjuntos de securables que NO están en la cadena', () => {
    const otro = retention(1);
    const eff = resolveEffectivePolicies(CHAIN, [at({ kind: 'dataset', id: 'ds-AJENO' }, otro)]);
    expect(eff).toEqual([]);
  });

  it('una cadena PARCIAL resuelve con lo que tiene', () => {
    const catP = retention(90);
    const eff = resolveEffectivePolicies([WS, CAT], [at(CAT, catP), at(DS, retention(1))]);
    expect(eff).toHaveLength(1);
    expect(eff[0]!.policy.id).toBe(catP.id);
    expect(eff[0]!.inherited).toBe(false); // el catálogo ES el objetivo aquí
  });

  it('una cadena vacía no resuelve nada', () => {
    expect(resolveEffectivePolicies([], [at(DS, retention(7))])).toEqual([]);
  });
});

// ── tipos distintos no se pisan ────────────────────────────────────

describe('varios tipos a la vez', () => {
  it('cada tipo se resuelve por su cuenta', () => {
    const ret = retention(7);
    const eg = egress('eu');
    const comp = pol('compaction', { everyNSnapshots: 10 });
    const eff = resolveEffectivePolicies(CHAIN, [at(DS, ret), at(WS, eg), at(CAT, comp)]);
    expect(eff).toHaveLength(3);
    expect(effectivePolicyOfType(eff, 'retention')!.source).toEqual(DS);
    expect(effectivePolicyOfType(eff, 'compaction')!.source).toEqual(CAT);
    expect(effectivePoliciesOfType(eff, 'egress')).toHaveLength(1);
  });

  it('la salida es estable (ordenada por tipo)', () => {
    const eff = resolveEffectivePolicies(CHAIN, [
      at(DS, retention(7)),
      at(WS, egress('eu')),
      at(CAT, pol('compaction', { everyNSnapshots: 10 })),
    ]);
    expect(eff.map((e) => e.type)).toEqual([...eff.map((e) => e.type)].sort());
  });
});

describe('effectivePolicyOfType', () => {
  it('lanza si se le pide un tipo `union` — evita perder silenciosamente niveles', () => {
    expect(() => effectivePolicyOfType([], 'egress')).toThrow(/union/);
  });
});

// ── validación de contenido ────────────────────────────────────────

describe('validatePolicyContent', () => {
  it('acepta la forma buena', () => {
    expect(validatePolicyContent('retention', { softDeleteDays: 7 }).ok).toBe(true);
    expect(validatePolicyContent('orphan_cleanup', { olderThanDays: 3 }).ok).toBe(true);
  });

  it('rechaza campos desconocidos — un typo no puede volverse una política inerte', () => {
    const r = validatePolicyContent('retention', { softDeleteDay: 7 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/content inválido para 'retention'/);
  });

  it('rechaza tipos equivocados y valores negativos', () => {
    expect(validatePolicyContent('retention', { softDeleteDays: -1 }).ok).toBe(false);
    expect(validatePolicyContent('retention', { softDeleteDays: '7' }).ok).toBe(false);
    expect(validatePolicyContent('orphan_cleanup', { olderThanDays: 0 }).ok).toBe(false);
  });

  it('snapshot_expiry exige al menos un criterio', () => {
    expect(validatePolicyContent('snapshot_expiry', {}).ok).toBe(false);
    expect(validatePolicyContent('snapshot_expiry', { keepLastN: 5 }).ok).toBe(true);
  });

  it('egress exige al menos un destino', () => {
    expect(validatePolicyContent('egress', { mode: 'audit', allow: [] }).ok).toBe(false);
    expect(validatePolicyContent('egress', { mode: 'enforce', allow: [{ kind: 'host', value: 'x.io' }] }).ok).toBe(true);
  });

  it('tier_expectation espeja la forma de tier-policy.ts', () => {
    expect(validatePolicyContent('tier_expectation', { consumer: 'ml', mode: 'prefer', tier: 'gold' }).ok).toBe(true);
    expect(validatePolicyContent('tier_expectation', { consumer: 'ml', mode: 'prefer', tier: 'platinum' }).ok).toBe(false);
  });

  it('custom deja pasar cualquier objeto', () => {
    expect(validatePolicyContent('custom', { lo: 'que', sea: 1 }).ok).toBe(true);
  });
});

// ── el registro ────────────────────────────────────────────────────

describe('registro de tipos', () => {
  it('todo tipo declara una estrategia conocida', () => {
    for (const t of POLICY_TYPES) {
      expect(['override', 'union']).toContain(policyStrategy(t));
    }
  });

  it('los tipos del CHECK de la migración están declarados', () => {
    // Si esto se rompe, el vocabulario de SQL y el de TS han divergido.
    //
    // ⭐ F·2 (2026-08-14) · entran `row_filter` y `column_mask`, los dos primeros de
    // ACCESO A CELDA — los otros siete gobiernan ciclo de vida y salida. Este test es
    // el que obliga a que la migración vaya con ellos: `policies_type_check` sellaba
    // los siete viejos, así que sin ampliarlo la inserción falla en RUNTIME.
    // Ver `supabase/migrations/20261280_policy_celda.sql`.
    expect([...POLICY_TYPES].sort()).toEqual([
      'column_mask', 'compaction', 'custom', 'egress', 'orphan_cleanup',
      'retention', 'row_filter', 'snapshot_expiry', 'tier_expectation',
    ]);
  });

  it('⭐ los dos de celda son `union` — un nivel específico no puede AFLOJAR', () => {
    // Con `override` un adjunto en el dataset sustituiría al del workspace, que en un
    // filtro de seguridad significa abrir. Ver `policy-applier.ts`, decisión ①.
    expect(policyStrategy('row_filter')).toBe('union');
    expect(policyStrategy('column_mask')).toBe('union');
  });
});
