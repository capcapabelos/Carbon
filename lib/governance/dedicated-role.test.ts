// lib/governance/dedicated-role.test.ts
//
// G·5 · El catalog_role dedicado.
//
// Lo que se fija aquí es una sola idea, y es la que hace que el módulo sirva de
// algo: **el nombre es una declaración, el recuento de bindings es el hecho.**
// Un `dedicated:` con dos bindings tiene que fallar exactamente igual que un
// `writer` compartido — si el nombre bastara, el módulo sería decoración.

import { describe, it, expect } from 'vitest';
import {
  DEDICATED_PREFIX,
  assertDedicated,
  checkDedication,
  dedicatedCatalogRoleName,
  isDedicatedName,
  principalRoleOfDedicated,
  type Binding,
} from './dedicated-role';

const b = (principalRoleId: string, principalRoleName?: string): Binding => ({
  principalRoleId, principalRoleName,
});

describe('el nombre', () => {
  it('se deriva del principal_role y es reversible', () => {
    expect(dedicatedCatalogRoleName('ws-admin')).toBe('dedicated:ws-admin');
    expect(principalRoleOfDedicated('dedicated:ws-admin')).toBe('ws-admin');
    expect(isDedicatedName('dedicated:ws-admin')).toBe(true);
  });

  it('no confunde los paquetes compartidos que ya existen en producción', () => {
    for (const compartido of ['reader', 'writer', 'dml-writer', 'catalog-browser',
                              'maintenance', 'reader-default-schema']) {
      expect(isDedicatedName(compartido)).toBe(false);
      expect(principalRoleOfDedicated(compartido)).toBeNull();
    }
  });

  it('el prefijo a secas no es un nombre dedicado', () => {
    expect(isDedicatedName(DEDICATED_PREFIX)).toBe(false);
  });

  it('no se anida', () => {
    expect(() => dedicatedCatalogRoleName('dedicated:ws-admin')).toThrow(/ya es un nombre dedicado/);
  });

  it('rechaza el vacío en vez de fabricar `dedicated:`', () => {
    expect(() => dedicatedCatalogRoleName('   ')).toThrow(/no puede ser vacío/);
  });

  it('⭐ falla en vez de TRUNCAR a 128 — truncar recrearía el arrastre', () => {
    expect(() => dedicatedCatalogRoleName('r'.repeat(200))).toThrow(/128/);
    // Y el límite justo: 128 exactos entra.
    const cabe = 'r'.repeat(128 - DEDICATED_PREFIX.length);
    expect(dedicatedCatalogRoleName(cabe)).toHaveLength(128);
  });
});

describe('⭐⭐ checkDedication · el nombre no basta', () => {
  it('un binding, y es el suyo: dedicado', () => {
    expect(checkDedication([b('pr-1', 'ws-admin')], 'pr-1').ok).toBe(true);
  });

  it('⛔ ARRASTRA — dos bindings, aunque el nombre diga `dedicated:`', () => {
    const r = checkDedication([b('pr-1', 'ws-admin'), b('pr-2', 'etl-engines')], 'pr-1');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/comparten 2/);
    // El motivo NOMBRA a quién se le daría de más: sin eso no se puede arreglar.
    expect(r.reason).toMatch(/etl-engines/);
  });

  it('⛔ HUÉRFANO — sin bindings, el grant no llega a nadie', () => {
    const r = checkDedication([], 'pr-1');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/no se lo daría a nadie/);
  });

  it('⛔ AJENO — un binding, pero de otro principal_role', () => {
    const r = checkDedication([b('pr-2', 'ws-viewer')], 'pr-1');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/ws-viewer/);
  });

  it('assertDedicated lanza con el motivo dentro', () => {
    expect(() => assertDedicated([b('pr-1'), b('pr-2')], 'pr-1'))
      .toThrow(/grant a rol no dedicado.*comparten 2/s);
    expect(() => assertDedicated([b('pr-1')], 'pr-1')).not.toThrow();
  });

  it('⭐ el caso REAL de producción: `writer` lo comparten tres', () => {
    // etl-engines, warehouse-writer, ws-admin — medido por g3.
    const r = checkDedication(
      [b('pr-etl', 'etl-engines'), b('pr-wh', 'warehouse-writer'), b('pr-adm', 'ws-admin')],
      'pr-adm',
    );
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/comparten 3/);
  });
});
