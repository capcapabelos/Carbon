// ═══════════════════════════════════════════════════════════════════
// lib/governance/sujeto.test.ts
//
// ⭐⭐ EL SUJETO SE DECIDE EN UN SITIO — y este test es lo que lo mantiene así.
//
// La decisión del 08-16 (ver `sujeto.ts`) no fue «quitar Keycloak»: fue **dejar de
// tener dos caminos** para nombrar a la misma persona. Que ambos dieran el mismo string
// era una coincidencia que nadie vigilaba, y una coincidencia no vigilada es una
// divergencia con fecha.
//
// Por eso aquí se comprueban las dos mitades de la decisión:
//   ① nadie construye el sujeto de una PERSONA a mano, y
//   ② nadie «simplifica» también la identidad de las MÁQUINAS, que es otra cosa.
// ═══════════════════════════════════════════════════════════════════

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sujetoDeSesion } from './sujeto';

const RUTA_GOBERNANZA = 'app/api/governance/[...path]/route.ts';
const RUTA_EDITOR = 'app/api/sql-editor/execute/route.ts';
const CARAS_DE_MAQUINA = [
  'app/api/iceberg/v1/[...path]/route.ts',
  'app/api/management/v1/[...path]/route.ts',
  'app/api/storage/credential/route.ts',
];

const fuente = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
/** Sin comentarios: la prosa de estos ficheros CITA lo que ya no hace, a propósito. */
const sinComentarios = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

describe('sujetoDeSesion', () => {
  it('nombra a la persona por su id de Clerk', () => {
    expect(sujetoDeSesion('user_3CPKlvuB1GkKwnNeH2sxJW9aHDq')).toEqual({
      kind: 'user',
      id: 'user_3CPKlvuB1GkKwnNeH2sxJW9aHDq',
    });
  });

  it('no inventa nada cuando el id viene raro — eso es de quien lo verifica', () => {
    // `requireWorkspace()` ya verificó la sesión. Esta función NO es una segunda
    // comprobación disfrazada: si empezara a validar, habría dos sitios decidiendo si
    // alguien existe, que es el problema del que se viene.
    expect(sujetoDeSesion('')).toEqual({ kind: 'user', id: '' });
  });
});

describe('① las caras de PERSONA usan el único resolvedor', () => {
  for (const rel of [RUTA_GOBERNANZA, RUTA_EDITOR]) {
    it(`${rel} lo importa y no construye el principal a mano`, () => {
      const src = sinComentarios(fuente(rel));
      expect(src, 'no importa el resolvedor único').toMatch(/from\s+'@\/lib\/governance\/sujeto'/);
      expect(src).toContain('sujetoDeSesion(');
      // ⚠️ `kind:` en minúscula no casa con `actorKind:` del evento de acceso, que es
      // otra cosa: allí se AUDITA el tipo de actor, aquí se DECIDE quién es.
      expect(
        src,
        'volvió a construirse el sujeto a mano — usa `sujetoDeSesion(userId)`',
      ).not.toMatch(/[^a-zA-Z]kind:\s*'user'/);
    });
  }

  it('la puerta de gobernanza ya NO canjea contra el realm', () => {
    // El canje producía el mismo principal tras dos saltos de red, y sus roles no los
    // leía ningún decisor. Si alguien lo reintroduce, que sea una decisión y no una
    // vuelta silenciosa: este test la hace visible.
    const src = sinComentarios(fuente(RUTA_GOBERNANZA));
    expect(src).not.toContain('canjearAsercion');
    expect(src).not.toContain('principalFromRequest');
    expect(src).not.toContain('CLERK_JWT_TEMPLATE');
  });
});

describe('② las caras de MÁQUINA conservan el token — no son un camino duplicado', () => {
  // ⭐ La otra mitad, y la que es fácil romper «simplificando» de más: un motor o la
  // cara Iceberg no tienen sesión de navegador. Ahí el bearer del realm no es un rodeo
  // para llegar a un id que ya se tenía: es la ÚNICA identidad que hay.
  for (const rel of CARAS_DE_MAQUINA) {
    it(`${rel} sigue identificando por el token`, () => {
      const src = sinComentarios(fuente(rel));
      expect(
        src,
        'una cara de máquina perdió `principalFromRequest`: ahí no hay sesión que usar',
      ).toContain('principalFromRequest(');
    });
  }
});
