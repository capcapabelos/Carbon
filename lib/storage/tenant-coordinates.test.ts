// lib/storage/tenant-coordinates.test.ts
//
// D·1 · El gate del approach: **las cinco codificaciones salen de dos entradas**.
// Si eso es cierto, guardarlas por separado no añadía información — sólo la
// posibilidad de que discrepen, que es lo que se midió el 2026-08-13.

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  coordenadasDeInquilino,
  leerCodificacion,
  divergencias,
  CoordenadaError,
} from './tenant-coordinates';

const WS = '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const HEX = '7b500f4dcd7b44be8850f44eaae192d7';
const OTRO = '5b3dba28-b864-4510-be86-8036ba919415';

afterEach(() => { vi.unstubAllEnvs(); });

describe('⭐ la propiedad que justifica el approach: 5 codificaciones, 2 entradas', () => {
  it('compone las cinco de (workspaceId, env)', () => {
    expect(coordenadasDeInquilino(WS, 'prod')).toEqual({
      workspaceId: WS,
      env: 'prod',
      warehouseName: `carbon-prod-w-${HEX}`,
      keyPrefix: `prod/w_${HEX}`,
      facePrefix: `w_${HEX}`,
      opaqueNamespace: `prod.w_${HEX}`,
    });
  });

  it('es determinista: las mismas entradas dan exactamente lo mismo', () => {
    expect(coordenadasDeInquilino(WS, 'test')).toEqual(coordenadasDeInquilino(WS, 'test'));
  });

  it('el uuid se acepta con y sin guiones, y el resultado no cambia', () => {
    expect(coordenadasDeInquilino(HEX, 'prod')).toEqual(coordenadasDeInquilino(WS, 'prod'));
  });

  it('⭐ cambiar el entorno mueve las TRES que lo llevan — y NO el prefijo de la cara', () => {
    const a = coordenadasDeInquilino(WS, 'prod');
    const b = coordenadasDeInquilino(WS, 'test');
    expect(b.warehouseName).not.toBe(a.warehouseName);
    expect(b.keyPrefix).not.toBe(a.keyPrefix);
    expect(b.opaqueNamespace).not.toBe(a.opaqueNamespace);
    // La cara ya sabe en qué despliegue está: meterle el entorno sería una sexta
    // copia del mismo hecho, que es el problema que este módulo cierra.
    expect(b.facePrefix).toBe(a.facePrefix);
  });
});

describe('⭐⭐ NO se cae a process.env — ese respaldo ES el bug', () => {
  it('con LAKEHOUSE_ENV puesto y `env` vacío, LANZA en vez de usarlo', () => {
    vi.stubEnv('LAKEHOUSE_ENV', 'prod');
    expect(() => coordenadasDeInquilino(WS, '')).toThrow(CoordenadaError);
    expect(() => coordenadasDeInquilino(WS, '')).toThrow(/NO se cae a `process.env`/);
  });

  it('un uuid que no lo es, LANZA', () => {
    expect(() => coordenadasDeInquilino('no-soy-un-uuid', 'prod')).toThrow(CoordenadaError);
  });

  it('un token de entorno con separadores, LANZA (va DENTRO de un nombre y de un namespace)', () => {
    for (const malo of ['pro d', 'prod/', 'PROD', '1prod', 'prod.']) {
      expect(() => coordenadasDeInquilino(WS, malo), malo).toThrow(CoordenadaError);
    }
  });
});

describe('los lectores inversos — para poder decir EN QUÉ difiere, no sólo que difiere', () => {
  it('cada codificación derivada se vuelve a leer como su (workspaceId, env)', () => {
    const c = coordenadasDeInquilino(WS, 'prod');
    expect(leerCodificacion('warehouseName', c.warehouseName)).toEqual({ workspaceId: WS, env: 'prod' });
    expect(leerCodificacion('keyPrefix', c.keyPrefix)).toEqual({ workspaceId: WS, env: 'prod' });
    expect(leerCodificacion('opaqueNamespace', c.opaqueNamespace)).toEqual({ workspaceId: WS, env: 'prod' });
    // Sin entorno POR DISEÑO, y por eso `null` y no `''`: distingue «no lo lleva»
    // de «lo lleva vacío».
    expect(leerCodificacion('facePrefix', c.facePrefix)).toEqual({ workspaceId: WS, env: null });
  });

  it('lo que no tiene la forma devuelve null — y eso NO significa «coincide»', () => {
    expect(leerCodificacion('keyPrefix', 'main.default')).toBeNull();
    expect(leerCodificacion('warehouseName', 'lakehouse')).toBeNull();
    expect(leerCodificacion('keyPrefix', null)).toBeNull();
  });
});

describe('⭐⭐⭐ divergencias — la contradicción REAL medida el 2026-08-13', () => {
  it('detecta la fila que se contradice a sí misma, y dice que es de ENTORNO', () => {
    // Lo que hay en producción: el nombre dice `prod`, el prefijo dice `test`.
    const d = divergencias(coordenadasDeInquilino(WS, 'prod'), {
      warehouseName: `carbon-prod-w-${HEX}`,
      keyPrefix: `test/w_${HEX}`,
    });
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({
      codificacion: 'keyPrefix',
      encontrado: `test/w_${HEX}`,
      motivo: 'otro-entorno',
    });
  });

  it('⭐ `otro-entorno` y `otro-inquilino` NO se confunden: piden reparaciones opuestas', () => {
    const otroHex = OTRO.replace(/-/g, '');
    const d = divergencias(coordenadasDeInquilino(WS, 'prod'), {
      keyPrefix: `prod/w_${otroHex}`,
    });
    expect(d[0]!.motivo).toBe('otro-inquilino');
  });

  it('distingue ausente de ilegible', () => {
    const c = coordenadasDeInquilino(WS, 'prod');
    expect(divergencias(c, { keyPrefix: null })[0]!.motivo).toBe('ausente');
    expect(divergencias(c, { keyPrefix: 'lakehouse' })[0]!.motivo).toBe('ilegible');
  });

  it('una fila COHERENTE no produce divergencias', () => {
    const c = coordenadasDeInquilino(WS, 'prod');
    expect(divergencias(c, {
      warehouseName: c.warehouseName,
      keyPrefix: c.keyPrefix,
      facePrefix: c.facePrefix,
      opaqueNamespace: c.opaqueNamespace,
    })).toEqual([]);
  });

  it('NO opina de lo que no se le preguntó — un censo parcial no aprueba lo que no miró', () => {
    // Regla 54: una sonda que no llega al caso no lo aprueba, lo ignora. Aquí se
    // hace explícito: sin la clave, no hay veredicto sobre esa codificación.
    expect(divergencias(coordenadasDeInquilino(WS, 'prod'), {})).toEqual([]);
    expect(divergencias(coordenadasDeInquilino(WS, 'prod'), { keyPrefix: undefined }))
      .toHaveLength(1); // presente y undefined SÍ se juzga: es «ausente»
  });
});
