// ═══════════════════════════════════════════════════════════════════
// lib/governance/membership-grants.test.ts
//
// F·2·0·① · los tests de la PROYECCIÓN. Sin infraestructura: el módulo es puro.
//
// Lo que estos tests defienden, en una línea: **que esto siga siendo una
// proyección y no se degrade a un volcado**. Por eso la mitad de los casos son
// de `baja` — que es la parte que un «script de siembra» nunca tiene.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import {
  MARCA_DERIVACION,
  PRINCIPAL_ROLES_DERIVADOS,
  ROL_DE_MEMBRESIA,
  WORKSPACE_ROLES,
  normalizarRolDeMembresia,
  planDerivacion,
  type Membresia,
  type MiembroDerivado,
} from './membership-grants';
import { ROLES_DE_CATALOGO } from './tenant-template';
import { ALL_PRIVILEGES, expandPrivilege, type Privilege } from './privilege';

// ── El mapeo ───────────────────────────────────────────────────────

describe('el mapeo membresía → paquete', () => {
  it('cubre los cinco roles de `workspace_members`', () => {
    // Si alguien añade un rol al CHECK de la tabla y no aquí, un miembro nuevo
    // caería en el default y recibiría permisos que nadie decidió.
    expect(Object.keys(ROL_DE_MEMBRESIA).sort()).toEqual([...WORKSPACE_ROLES].sort());
  });

  it('⭐ no inventa ni un paquete: todos existen en la plantilla de inquilino', () => {
    const existentes = new Set(ROLES_DE_CATALOGO.map((r) => r.nombre));
    for (const rol of WORKSPACE_ROLES) {
      for (const paquete of ROL_DE_MEMBRESIA[rol].catalogRoles) {
        expect(existentes, `'${paquete}' (de ${rol}) no está en tenant-template`).toContain(paquete);
      }
    }
  });

  it('los nombres derivados llevan prefijo `ws-` y no chocan con los de servicio', () => {
    for (const n of PRINCIPAL_ROLES_DERIVADOS) expect(n).toMatch(/^ws-/);
    expect(new Set(PRINCIPAL_ROLES_DERIVADOS).size).toBe(PRINCIPAL_ROLES_DERIVADOS.length);
  });

  // ⭐⭐ La separación de deberes (§7·septies·⑤): CONCEDER es un oficio distinto
  // de CREAR. Este test es el que impide que se relaje sin querer.
  it('⭐⭐ SÓLO `owner` puede conceder permisos — `admin` administra el dato y no la retícula', () => {
    const privilegiosDe = (rol: (typeof WORKSPACE_ROLES)[number]): Set<Privilege> => {
      const out = new Set<Privilege>();
      for (const nombre of ROL_DE_MEMBRESIA[rol].catalogRoles) {
        const paquete = ROLES_DE_CATALOGO.find((r) => r.nombre === nombre)!;
        for (const g of paquete.grants) for (const p of expandPrivilege(g.privilegio)) out.add(p);
      }
      return out;
    };

    expect(privilegiosDe('owner')).toContain('WORKSPACE_MANAGE_ACCESS');
    for (const rol of ['admin', 'editor', 'viewer', 'guest'] as const) {
      expect(privilegiosDe(rol), `${rol} NO puede conceder`).not.toContain('WORKSPACE_MANAGE_ACCESS');
      expect(privilegiosDe(rol), `${rol} NO puede conceder`).not.toContain('CATALOG_MANAGE_ACCESS');
    }
  });

  it('respeta la semántica que el producto ya tiene: canWrite = owner|admin|editor', () => {
    const escribe = (rol: (typeof WORKSPACE_ROLES)[number]) => {
      for (const nombre of ROL_DE_MEMBRESIA[rol].catalogRoles) {
        const paquete = ROLES_DE_CATALOGO.find((r) => r.nombre === nombre)!;
        for (const g of paquete.grants) if (expandPrivilege(g.privilegio).has('TABLE_WRITE_DATA')) return true;
      }
      return false;
    };
    expect(escribe('owner')).toBe(true);
    expect(escribe('admin')).toBe(true);
    expect(escribe('editor')).toBe(true);
    expect(escribe('viewer')).toBe(false);
    expect(escribe('guest')).toBe(false);
  });

  it('⛔ ni `editor` ni `viewer` ni `guest` pueden SOLTAR una tabla', () => {
    const suelta = (rol: (typeof WORKSPACE_ROLES)[number]) => {
      for (const nombre of ROL_DE_MEMBRESIA[rol].catalogRoles) {
        const paquete = ROLES_DE_CATALOGO.find((r) => r.nombre === nombre)!;
        for (const g of paquete.grants) if (expandPrivilege(g.privilegio).has('TABLE_DROP')) return true;
      }
      return false;
    };
    expect(suelta('editor')).toBe(false);
    expect(suelta('viewer')).toBe(false);
    expect(suelta('guest')).toBe(false);
  });

  it('`guest` no abre ninguna tabla — recorre y nada más', () => {
    const paquete = ROLES_DE_CATALOGO.find((r) => r.nombre === ROL_DE_MEMBRESIA.guest.catalogRoles[0])!;
    const privs = new Set<Privilege>();
    for (const g of paquete.grants) for (const p of expandPrivilege(g.privilegio)) privs.add(p);
    expect(privs).not.toContain('TABLE_READ_DATA');
    expect(privs).toContain('TABLE_LIST');
  });

  it('todos los privilegios que se prestan existen en el vocabulario', () => {
    for (const rol of WORKSPACE_ROLES) {
      for (const nombre of ROL_DE_MEMBRESIA[rol].catalogRoles) {
        const paquete = ROLES_DE_CATALOGO.find((r) => r.nombre === nombre)!;
        for (const g of paquete.grants) expect(ALL_PRIVILEGES).toContain(g.privilegio);
      }
    }
  });
});

// ── La normalización ───────────────────────────────────────────────

describe('normalizarRolDeMembresia', () => {
  it('quita el prefijo `org:` de Clerk', () => {
    expect(normalizarRolDeMembresia('org:admin')).toBe('admin');
    expect(normalizarRolDeMembresia('org:owner')).toBe('owner');
  });

  // ⚠️ La divergencia deliberada con `useWorkspaceRole`, y la razón de que exista.
  it('⭐ un rol DESCONOCIDO cae en `viewer`, no en `editor` como en la UI', () => {
    expect(normalizarRolDeMembresia('basic_member')).toBe('viewer');
    expect(normalizarRolDeMembresia('org:cualquier_cosa')).toBe('viewer');
    expect(normalizarRolDeMembresia(null)).toBe('viewer');
    expect(normalizarRolDeMembresia('')).toBe('viewer');
  });

  it('tolera mayúsculas y espacios', () => {
    expect(normalizarRolDeMembresia('  ORG:Admin ')).toBe('admin');
  });
});

// ── La proyección ──────────────────────────────────────────────────

const m = (userId: string, role: string): Membresia => ({ userId, role });
const d = (principalRole: string, userId: string): MiembroDerivado => ({ principalRole, userId });

describe('planDerivacion', () => {
  it('desde cero: cada miembro entra en el rol que le toca', () => {
    const p = planDerivacion([m('user_a', 'owner'), m('user_b', 'admin'), m('user_c', 'viewer')], []);
    expect(p.alta).toEqual([
      d('ws-owner', 'user_a'),
      d('ws-admin', 'user_b'),
      d('ws-viewer', 'user_c'),
    ]);
    expect(p.baja).toEqual([]);
  });

  it('es idempotente: correr dos veces no propone nada', () => {
    const membresias = [m('user_a', 'owner'), m('user_b', 'admin')];
    const primera = planDerivacion(membresias, []);
    const segunda = planDerivacion(membresias, primera.alta);
    expect(segunda.alta).toEqual([]);
    expect(segunda.baja).toEqual([]);
    expect(segunda.estables).toHaveLength(2);
  });

  // ⭐⭐ LA MITAD QUE SE OLVIDA.
  it('⭐⭐ degradar a alguien le QUITA el rol viejo, no sólo le añade el nuevo', () => {
    const p = planDerivacion([m('user_b', 'viewer')], [d('ws-admin', 'user_b')]);
    expect(p.alta).toEqual([d('ws-viewer', 'user_b')]);
    expect(p.baja).toEqual([d('ws-admin', 'user_b')]);
  });

  it('⭐ quien deja el workspace pierde su rol derivado', () => {
    const p = planDerivacion([], [d('ws-admin', 'user_b'), d('ws-viewer', 'user_c')]);
    expect(p.alta).toEqual([]);
    expect(p.baja).toHaveLength(2);
  });

  it('promover también reconcilia: viewer → admin quita `ws-viewer`', () => {
    const p = planDerivacion([m('user_c', 'admin')], [d('ws-viewer', 'user_c')]);
    expect(p.alta).toEqual([d('ws-admin', 'user_c')]);
    expect(p.baja).toEqual([d('ws-viewer', 'user_c')]);
  });

  it('un `user_id` vacío se ignora — no produce un miembro fantasma', () => {
    const p = planDerivacion([m('', 'owner'), m('user_a', 'owner')], []);
    expect(p.alta).toEqual([d('ws-owner', 'user_a')]);
  });

  it('un rol desconocido en la fila entra como `viewer`, no como escritor', () => {
    const p = planDerivacion([m('user_x', 'basic_member')], []);
    expect(p.alta).toEqual([d('ws-viewer', 'user_x')]);
  });

  it('una membresía duplicada colapsa en una sola fila', () => {
    const p = planDerivacion([m('user_a', 'owner'), m('user_a', 'owner')], []);
    expect(p.alta).toHaveLength(1);
  });

  it('la marca de derivación es estable — es lo que hace reconciliable la proyección', () => {
    expect(MARCA_DERIVACION).toBe('membership-derivation');
  });
});
