// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ GATE C·1 · LA CONEXIÓN COMO SECURABLE.
//
// El approach exige que este gate lleve **control negativo**, y no como formalidad: un
// gate que sólo comprueba que se concede aprueba igual con una implementación que
// concede SIEMPRE. Lo que distingue es lo que DENIEGA.
//
// Se comprueban las tres propiedades que hacen de la conexión un securable de verdad:
//   ① hereda del workspace, como un catálogo — pero NO desde el catálogo;
//   ② un inquilino no alcanza la conexión de otro;
//   ③ quien puede USARLA no puede, por eso, CREAR otras ni repartir su acceso.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  decidePrivilege,
  decideGrantAuthority,
  PRIVILEGES,
  type Grant,
} from './privilege';
import { SECURABLE_KINDS, SECURABLES_LATERALES, type SecurableRef } from './policy';

const WS = 'ws-1';
const OTRO_WS = 'ws-2';
const CONN = 'conn-1';
const OTRA_CONN = 'conn-2';

/** La cadena de una conexión: dos eslabones, como la de un catálogo. */
const cadena = (ws = WS, conn = CONN): SecurableRef[] => [
  { kind: 'workspace', id: ws },
  { kind: 'connection', id: conn },
];

const grant = (privilege: Grant['privilege'], securable: SecurableRef): Grant => ({
  privilege, securable, viaCatalogRole: 'rol-de-prueba',
});

describe('① la conexión hereda del WORKSPACE, y sólo de él', () => {
  it('un grant sobre la propia conexión permite usarla', () => {
    const d = decidePrivilege(cadena(), [grant('CONNECTION_USE', { kind: 'connection', id: CONN })], 'CONNECTION_USE');
    expect(d.allowed).toBe(true);
    expect(d.inherited).toBe(false);
  });

  it('un grant sobre el workspace se HEREDA hacia la conexión', () => {
    const d = decidePrivilege(cadena(), [grant('CONNECTION_USE', { kind: 'workspace', id: WS })], 'CONNECTION_USE');
    expect(d.allowed).toBe(true);
    expect(d.inherited).toBe(true);
  });

  it('⭐ NO exige travesía: una conexión es una hoja, no se atraviesa', () => {
    // Si `TRAVESIA_DE` mencionara `connection`, o si su cadena pasara por el catálogo,
    // este caso pediría un `CATALOG_USE` que nadie tiene y fallaría. Es lo que fija que
    // la conexión cuelgue del inquilino y no de la cadena de datos.
    const d = decidePrivilege(cadena(), [grant('CONNECTION_USE', { kind: 'connection', id: CONN })], 'CONNECTION_USE');
    expect(d.allowed).toBe(true);
    expect(d.missingTraversal).toBeUndefined();
  });

  it('⛔ CONTROL NEGATIVO · sin ningún grant, DENIEGA', () => {
    expect(decidePrivilege(cadena(), [], 'CONNECTION_USE').allowed).toBe(false);
  });

  it('⛔ CONTROL NEGATIVO · un grant sobre un CATÁLOGO no alcanza a la conexión', () => {
    // El catálogo no está en la cadena de la conexión. Si esto pasara, la conexión
    // estaría heredando de la cadena de datos — justo lo que el modelo evita.
    const d = decidePrivilege(
      cadena(),
      [grant('CONNECTION_USE', { kind: 'catalog', id: 'cat-1' })],
      'CONNECTION_USE',
    );
    expect(d.allowed).toBe(false);
  });
});

describe('② el aislamiento entre inquilinos', () => {
  it('⛔ CONTROL NEGATIVO · el workspace de OTRO no concede sobre esta conexión', () => {
    const d = decidePrivilege(cadena(WS, CONN), [grant('CONNECTION_USE', { kind: 'workspace', id: OTRO_WS })], 'CONNECTION_USE');
    expect(d.allowed).toBe(false);
  });

  it('⛔ CONTROL NEGATIVO · un grant sobre OTRA conexión no vale para ésta', () => {
    const d = decidePrivilege(cadena(WS, CONN), [grant('CONNECTION_USE', { kind: 'connection', id: OTRA_CONN })], 'CONNECTION_USE');
    expect(d.allowed).toBe(false);
  });
});

describe('③ usar no es crear, y no es repartir', () => {
  it('`WORKSPACE_MANAGE_CONTENT` implica USAR las conexiones del inquilino', () => {
    const d = decidePrivilege(cadena(), [grant('WORKSPACE_MANAGE_CONTENT', { kind: 'workspace', id: WS })], 'CONNECTION_USE');
    expect(d.allowed).toBe(true);
  });

  it('⛔ …pero NO implica crearlas ni administrar su acceso', () => {
    const g = [grant('WORKSPACE_MANAGE_CONTENT', { kind: 'workspace', id: WS })];
    // Traer un sistema externo al inquilino y repartir su credencial son decisiones
    // propias: no caen de administrar contenido.
    expect(decidePrivilege([{ kind: 'workspace', id: WS }], g, 'CONNECTION_CREATE').allowed).toBe(false);
    expect(decidePrivilege(cadena(), g, 'CONNECTION_MANAGE_ACCESS').allowed).toBe(false);
  });

  it('⛔ usar una conexión no da autoridad para concederla', () => {
    const d = decideGrantAuthority(cadena(), [grant('CONNECTION_USE', { kind: 'connection', id: CONN })], 'CONNECTION_USE');
    expect(d.allowed).toBe(false);
  });

  it('el DUEÑO de la conexión sí puede concederla', () => {
    const d = decideGrantAuthority(cadena(), [grant('OWNERSHIP', { kind: 'connection', id: CONN })], 'CONNECTION_USE');
    expect(d.allowed).toBe(true);
  });

  it('y quien administra su acceso, también', () => {
    const d = decideGrantAuthority(cadena(), [grant('CONNECTION_MANAGE_ACCESS', { kind: 'connection', id: CONN })], 'CONNECTION_USE');
    expect(d.allowed).toBe(true);
  });
});

describe('el vocabulario se queda CORTO a propósito', () => {
  it('son exactamente tres privilegios de conexión', () => {
    const propios = Object.keys(PRIVILEGES).filter((p) => p.startsWith('CONNECTION_'));
    expect(propios.sort()).toEqual(['CONNECTION_CREATE', 'CONNECTION_MANAGE_ACCESS', 'CONNECTION_USE']);
  });

  it('`CONNECTION_CREATE` sólo se concede sobre el WORKSPACE', () => {
    // «Crear dentro de una conexión» no significa nada: crear es un acto del inquilino.
    expect(PRIVILEGES.CONNECTION_CREATE.grantableOn).toEqual(['workspace']);
  });

  it('⭐ `OWNERSHIP` alcanza al vocabulario ENTERO, laterales incluidos', () => {
    // Sin esto, quien crea una conexión no podría concederla nunca:
    // `decideGrantAuthority` pregunta por `OWNERSHIP` literal.
    for (const k of SECURABLE_KINDS) {
      expect(PRIVILEGES.OWNERSHIP.grantableOn, `OWNERSHIP no alcanza a ${k}`).toContain(k);
    }
  });

  it('⛔ los privilegios de DATOS no se conceden sobre securables laterales', () => {
    // `TABLE_READ_DATA` sobre una conexión no significa nada. Si alguien amplía `ANY`
    // al vocabulario entero «por comodidad», esto lo caza.
    for (const lateral of SECURABLES_LATERALES) {
      for (const p of ['TABLE_READ_DATA', 'TABLE_WRITE_DATA', 'SCHEMA_CREATE'] as const) {
        expect(PRIVILEGES[p].grantableOn, `${p} no debería concederse sobre ${lateral}`).not.toContain(lateral);
      }
    }
  });
});
