// lib/governance/privilege.test.ts
//
// C3 · El vocabulario y la decisión de privilegio.
//
// Es el módulo de este pilar donde un error se paga más caro: una implicación de
// más concede acceso que nadie pidió, y una de menos rompe un camino que debería
// funcionar. Por eso se fijan aquí las dos propiedades que el resto del sistema
// da por buenas:
//   · la herencia hacia abajo (un grant en el catálogo rige sobre sus tablas);
//   · que **`*_FULL_METADATA` NO da acceso al dato** — la confusión que filtra
//     filas por accidente.

import { describe, it, expect } from 'vitest';
import {
  decideGrantAuthority,
  decidePrivilege,
  effectivePrivileges,
  expandPrivilege,
  isExclusive,
  isGrantableOn,
  isPrivilege,
  ALL_PRIVILEGES,
  EXCLUSIVE_PRIVILEGES,
  PRIVILEGES,
  PRIVILEGE_NAME_PATTERN,
  type Grant,
} from './privilege';
import type { SecurableRef } from './policy';

const WS: SecurableRef = { kind: 'workspace', id: 'ws-1' };
const CAT: SecurableRef = { kind: 'catalog', id: 'cat-1' };
const SCH: SecurableRef = { kind: 'schema', id: 'sch-1' };
const DS: SecurableRef = { kind: 'dataset', id: 'ds-1' };
const CHAIN = [WS, CAT, SCH, DS];

const g = (securable: SecurableRef, privilege: Grant['privilege'], viaCatalogRole = 'rol'): Grant => ({
  privilege, securable, viaCatalogRole,
});

// ── el vocabulario ─────────────────────────────────────────────────

describe('el vocabulario', () => {
  it('declara los ~40 privilegios y todos son consistentes', () => {
    expect(ALL_PRIVILEGES.length).toBeGreaterThanOrEqual(38);
    for (const p of ALL_PRIVILEGES) {
      expect(PRIVILEGES[p].grantableOn.length).toBeGreaterThan(0);
      // Toda implicación tiene que ser un privilegio real: un nombre mal escrito
      // en la tabla se traduciría en un permiso que nunca se concede.
      for (const i of PRIVILEGES[p].implies ?? []) expect(isPrivilege(i)).toBe(true);
    }
  });

  it('⭐⭐ TODO privilegio pasa el CHECK de la base — el test que la migración prometía', () => {
    // 🪤 `20261269_privilege_chain.sql` afirmaba que este test existía. No existía.
    // `OWNERSHIP` habría entrado en TypeScript, pasado `assertGrantable`, devuelto
    // 201 desde la API… y muerto con un 23514 al tocar Postgres.
    for (const p of ALL_PRIVILEGES) {
      expect(PRIVILEGE_NAME_PATTERN.test(p), `el CHECK rechazaría '${p}'`).toBe(true);
    }
    // Y que sigue discriminando: un patrón que acepta todo no vigila nada.
    for (const basura of ['ownership', 'OWNERSHIP_X', 'DROP TABLE', 'TABLE-READ', '']) {
      expect(PRIVILEGE_NAME_PATTERN.test(basura), `el CHECK aceptaría '${basura}'`).toBe(false);
    }
  });

  it('rechaza lo que no es un privilegio', () => {
    expect(isPrivilege('TABLE_READ_DATA')).toBe(true);
    expect(isPrivilege('TABLE_TELEPATHY')).toBe(false);
  });

  it('acota dónde se puede conceder cada uno', () => {
    // Crear una tabla se concede en un CONTENEDOR: no tiene sentido «puedes crear
    // esta tabla que ya existe».
    expect(isGrantableOn('TABLE_CREATE', 'schema')).toBe(true);
    expect(isGrantableOn('TABLE_CREATE', 'dataset')).toBe(false);
    expect(isGrantableOn('TABLE_READ_DATA', 'dataset')).toBe(true);
    expect(isGrantableOn('WORKSPACE_MANAGE_ACCESS', 'catalog')).toBe(false);
  });
});

// ── las implicaciones ──────────────────────────────────────────────

describe('implicaciones', () => {
  it('se expanden transitivamente', () => {
    const e = expandPrivilege('WORKSPACE_MANAGE_CONTENT');
    expect(e.has('WORKSPACE_MANAGE_CONTENT')).toBe(true);
    expect(e.has('CATALOG_MANAGE_CONTENT')).toBe(true);   // directo
    expect(e.has('TABLE_CREATE')).toBe(true);             // transitivo
    expect(e.has('TABLE_LIST')).toBe(true);               // transitivo de 3er nivel
  });

  it('⭐ *_FULL_METADATA NO concede acceso al DATO', () => {
    const e = expandPrivilege('TABLE_FULL_METADATA');
    expect(e.has('TABLE_READ_PROPERTIES')).toBe(true);
    expect(e.has('TABLE_READ_DATA')).toBe(false);
    expect(e.has('TABLE_WRITE_DATA')).toBe(false);
  });

  it('CATALOG_MANAGE_METADATA tampoco llega al dato', () => {
    const e = expandPrivilege('CATALOG_MANAGE_METADATA');
    expect(e.has('TABLE_FULL_METADATA')).toBe(true);
    expect(e.has('TABLE_READ_DATA')).toBe(false);
  });

  it('un privilegio hoja se expande a sí mismo y nada más', () => {
    expect([...expandPrivilege('TABLE_READ_DATA')]).toEqual(['TABLE_READ_DATA']);
  });
});

// ── la decisión ────────────────────────────────────────────────────

describe('decidePrivilege', () => {
  it('sin grants, no', () => {
    expect(decidePrivilege(CHAIN, [], 'TABLE_READ_DATA').allowed).toBe(false);
  });

  it('un grant en el propio objeto concede', () => {
    const d = decidePrivilege(CHAIN, [g(DS, 'TABLE_READ_DATA')], 'TABLE_READ_DATA');
    expect(d.allowed).toBe(true);
    expect(d.inherited).toBe(false);
  });

  it('⭐ un grant en un ANCESTRO se HEREDA hacia abajo', () => {
    const d = decidePrivilege(CHAIN, [g(CAT, 'TABLE_READ_DATA')], 'TABLE_READ_DATA');
    expect(d.allowed).toBe(true);
    expect(d.inherited).toBe(true);
    expect(d.grantedBy?.securable).toEqual(CAT);
  });

  it('⭐ concede por IMPLICACIÓN, no sólo por nombre exacto', () => {
    const d = decidePrivilege(CHAIN, [g(WS, 'WORKSPACE_MANAGE_CONTENT')], 'TABLE_LIST');
    expect(d.allowed).toBe(true);
    expect(d.grantedBy?.privilege).toBe('WORKSPACE_MANAGE_CONTENT');
  });

  it('al explicar, gana el grant MÁS ESPECÍFICO', () => {
    const d = decidePrivilege(
      CHAIN,
      [g(WS, 'TABLE_READ_DATA', 'rol-ws'), g(SCH, 'TABLE_READ_DATA', 'rol-sch')],
      'TABLE_READ_DATA',
    );
    expect(d.grantedBy?.viaCatalogRole).toBe('rol-sch');
  });

  it('el orden de los grants no cambia la decisión', () => {
    const a = decidePrivilege(CHAIN, [g(WS, 'TABLE_READ_DATA'), g(SCH, 'TABLE_READ_DATA')], 'TABLE_READ_DATA');
    const b = decidePrivilege(CHAIN, [g(SCH, 'TABLE_READ_DATA'), g(WS, 'TABLE_READ_DATA')], 'TABLE_READ_DATA');
    expect(a).toEqual(b);
  });

  it('⭐ ignora grants de securables FUERA de la cadena', () => {
    const otro: SecurableRef = { kind: 'dataset', id: 'ds-AJENO' };
    expect(decidePrivilege(CHAIN, [g(otro, 'TABLE_READ_DATA')], 'TABLE_READ_DATA').allowed).toBe(false);
  });

  it('un grant de metadata NO abre el dato', () => {
    expect(decidePrivilege(CHAIN, [g(CAT, 'CATALOG_MANAGE_METADATA')], 'TABLE_READ_DATA').allowed).toBe(false);
    expect(decidePrivilege(CHAIN, [g(CAT, 'CATALOG_MANAGE_METADATA')], 'TABLE_LIST').allowed).toBe(true);
  });

  it('una cadena vacía no concede nada', () => {
    expect(decidePrivilege([], [g(DS, 'TABLE_READ_DATA')], 'TABLE_READ_DATA').allowed).toBe(false);
  });

  it('resuelve sobre una cadena PARCIAL (p.ej. el catálogo como objetivo)', () => {
    const d = decidePrivilege([WS, CAT], [g(CAT, 'CATALOG_READ_PROPERTIES')], 'CATALOG_READ_PROPERTIES');
    expect(d.allowed).toBe(true);
    expect(d.inherited).toBe(false);
  });
});

describe('effectivePrivileges', () => {
  it('acumula y expande todo lo que rige sobre el objetivo', () => {
    const e = effectivePrivileges(CHAIN, [g(CAT, 'CATALOG_MANAGE_METADATA'), g(DS, 'TABLE_READ_DATA')]);
    expect(e.has('TABLE_FULL_METADATA')).toBe(true);
    expect(e.has('TABLE_LIST')).toBe(true);
    expect(e.has('TABLE_READ_DATA')).toBe(true);
    expect(e.has('TABLE_WRITE_DATA')).toBe(false);
  });

  it('no cuela nada de fuera de la cadena', () => {
    const e = effectivePrivileges(CHAIN, [g({ kind: 'dataset', id: 'otro' }, 'TABLE_READ_DATA')]);
    expect(e.size).toBe(0);
  });
});

// ── ⭐⭐⭐ G·5 · la PROPIEDAD ────────────────────────────────────────
//
// Dos propiedades sostienen todo lo que se construye encima, y las dos son
// negativas — lo que OWNERSHIP **no** hace:
//   · no da administración de acceso por implicación (si la diera, ser dueño de
//     una tabla administraría el workspace, porque `implies` es ciego al nivel);
//   · no se reparte desde `*_MANAGE_ACCESS` (administrar ≠ cambiar de dueño).

describe('OWNERSHIP · el vocabulario', () => {
  it('existe, es concedible en los cuatro niveles y es exclusivo', () => {
    expect(isPrivilege('OWNERSHIP')).toBe(true);
    for (const k of ['workspace', 'catalog', 'schema', 'dataset'] as const) {
      expect(isGrantableOn('OWNERSHIP', k)).toBe(true);
    }
    expect(isExclusive('OWNERSHIP')).toBe(true);
    expect(EXCLUSIVE_PRIVILEGES).toEqual(['OWNERSHIP']);
  });

  it('⭐⭐⭐ NO implica NINGÚN `*_MANAGE_ACCESS`', () => {
    const exp = expandPrivilege('OWNERSHIP');
    for (const p of exp) expect(p.endsWith('_MANAGE_ACCESS')).toBe(false);
  });

  it('⛔⛔ ser dueño de UNA TABLA no administra el WORKSPACE', () => {
    // La escalada exacta que `implies` habría producido: la cadena contiene el
    // workspace, así que un OWNERSHIP que lo implicase habría concedido aquí.
    const d = decidePrivilege(CHAIN, [g(DS, 'OWNERSHIP')], 'WORKSPACE_MANAGE_ACCESS');
    expect(d.allowed).toBe(false);
    expect(decidePrivilege(CHAIN, [g(DS, 'OWNERSHIP')], 'CATALOG_MANAGE_ACCESS').allowed).toBe(false);
  });

  it('sí da CONTENIDO y política de lo que posee', () => {
    const grants = [g(DS, 'OWNERSHIP')];
    for (const p of ['TABLE_READ_DATA', 'TABLE_WRITE_DATA', 'TABLE_DROP',
                     'TABLE_FULL_METADATA', 'TABLE_ATTACH_POLICY'] as const) {
      expect(decidePrivilege(CHAIN, grants, p).allowed).toBe(true);
    }
  });

  it('el dueño de un SCHEMA manda sobre sus tablas, por herencia', () => {
    const d = decidePrivilege(CHAIN, [g(SCH, 'OWNERSHIP')], 'TABLE_WRITE_DATA');
    expect(d.allowed).toBe(true);
    expect(d.inherited).toBe(true);
  });

  it('nada más implica OWNERSHIP — ni los agregados más anchos', () => {
    for (const p of ALL_PRIVILEGES) {
      if (p === 'OWNERSHIP') continue;
      expect(expandPrivilege(p).has('OWNERSHIP')).toBe(false);
    }
  });
});

describe('decideGrantAuthority · quién tiene derecho a conceder', () => {
  it('el dueño concede sobre lo suyo', () => {
    const d = decideGrantAuthority(CHAIN, [g(DS, 'OWNERSHIP')], 'TABLE_READ_DATA');
    expect(d.allowed).toBe(true);
    expect(d.grantedBy?.privilege).toBe('OWNERSHIP');
  });

  it('quien administra el acceso del workspace también concede — y consta que es HEREDADO', () => {
    const d = decideGrantAuthority(CHAIN, [g(WS, 'WORKSPACE_MANAGE_ACCESS')], 'TABLE_READ_DATA');
    expect(d.allowed).toBe(true);
    expect(d.inherited).toBe(true);
  });

  it('⛔⛔ administrar el acceso NO reparte la PROPIEDAD', () => {
    const d = decideGrantAuthority(CHAIN, [g(WS, 'WORKSPACE_MANAGE_ACCESS')], 'OWNERSHIP');
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/exclusivo/);
  });

  it('el dueño SÍ transfiere la propiedad', () => {
    expect(decideGrantAuthority(CHAIN, [g(SCH, 'OWNERSHIP')], 'OWNERSHIP').allowed).toBe(true);
  });

  it('⭐ poder LEER una tabla no da derecho a dársela a otro', () => {
    const d = decideGrantAuthority(CHAIN, [g(DS, 'TABLE_READ_DATA')], 'TABLE_READ_DATA');
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/OWNERSHIP/);
  });

  it('⭐ `WORKSPACE_MANAGE_CONTENT` no concede: gobierna el DATO, no el acceso', () => {
    expect(decideGrantAuthority(CHAIN, [g(WS, 'WORKSPACE_MANAGE_CONTENT')], 'TABLE_READ_DATA').allowed).toBe(false);
  });

  it('un OWNERSHIP de otro objeto no sirve', () => {
    const otro: SecurableRef = { kind: 'dataset', id: 'ds-AJENO' };
    expect(decideGrantAuthority(CHAIN, [g(otro, 'OWNERSHIP')], 'TABLE_READ_DATA').allowed).toBe(false);
  });

  it('🌱 sin ningún grant nadie concede — el primero se SIEMBRA', () => {
    const d = decideGrantAuthority(CHAIN, [], 'OWNERSHIP');
    expect(d.allowed).toBe(false);
  });

  it('una cadena vacía no autoriza', () => {
    expect(decideGrantAuthority([], [g(DS, 'OWNERSHIP')], 'TABLE_READ_DATA').allowed).toBe(false);
  });
});
