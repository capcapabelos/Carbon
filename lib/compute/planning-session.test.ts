// ⭐⭐⭐ P·3 · la sesión de planificación.
//
// Lo que hay que fijar aquí no es que se construya —eso es trivial— sino **lo que NO
// lleva**. Su seguridad no la sostiene el tipo (TypeScript es estructural y
// `GovernanceContext` lo tiene todo opcional menos `principal`): la sostiene que no
// tenga con qué escribir. Si alguien le añade una credencial «para que funcione algo»,
// estos tests son los que lo cazan.

import { describe, it, expect } from 'vitest';
import { sesionDePlanificacion, esSesionDePlanificacion } from './planning-session';

describe('P·3 · sesión de planificación', () => {
  it('lleva quién pregunta, que es lo único que el adaptador lee', () => {
    const s = sesionDePlanificacion({ workspaceId: 'ws-1', userId: 'u-1' });
    expect(s.principal).toEqual({ workspaceId: 'ws-1', userId: 'u-1' });
  });

  it('normaliza a `null` lo ausente — nunca inventa un inquilino', () => {
    const s = sesionDePlanificacion({});
    expect(s.principal).toEqual({ workspaceId: null, userId: null });
  });

  it('⛔ NO lleva credencial ni destino de escritura — ahí vive su seguridad', () => {
    const s = sesionDePlanificacion({ workspaceId: 'ws-1', userId: 'u-1' }) as unknown as Record<string, unknown>;
    // Aunque se colara en un camino de ejecución, la escritura moriría en la cara:
    // sin credencial acotada que presentar y sin destino autorizado que aceptar.
    expect(s.credential).toBeUndefined();
    expect(s.writeTarget).toBeUndefined();
    expect(s.defaultNamespace).toBeUndefined();
    expect(s.provenance).toBeUndefined();
  });

  it('⛔ y NO copia campos de más aunque se los pasen', () => {
    const s = sesionDePlanificacion(
      { workspaceId: 'ws-1', userId: 'u-1', credential: 'secreta', writeTarget: 'main.default.t' } as never,
    ) as unknown as Record<string, unknown>;
    expect(s.credential).toBeUndefined();
    expect(s.writeTarget).toBeUndefined();
    expect(Object.keys(s)).toEqual(['principal']);
  });

  it('se reconoce a sí misma, y no confunde a un contexto normal', () => {
    expect(esSesionDePlanificacion(sesionDePlanificacion({ workspaceId: 'w' }))).toBe(true);
    expect(esSesionDePlanificacion({ principal: { workspaceId: 'w' }, credential: {} })).toBe(false);
    expect(esSesionDePlanificacion(null)).toBe(false);
    expect(esSesionDePlanificacion('no')).toBe(false);
  });
});
