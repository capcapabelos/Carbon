// lib/governance/catalog-tenant.test.ts
//
// C5 · Cómo declara un motor en nombre de qué inquilino pregunta. Lo que se fija
// aquí es que el prefijo **declara y no autoriza**, y que lo que no tiene su
// forma exacta no se toma por un inquilino.

import { describe, it, expect } from 'vitest';
import { filterNamespacesResponse, tenantPrefix, workspaceFromPrefix } from './catalog-tenant';
import { splitTenantPrefix } from './catalog-route';

const WS = '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const PREFIX = 'w_7b500f4dcd7b44be8850f44eaae192d7';

describe('el vocabulario del inquilino', () => {
  it('va y vuelve sin perder nada', () => {
    expect(tenantPrefix(WS)).toBe(PREFIX);
    expect(workspaceFromPrefix(PREFIX)).toBe(WS);
  });

  it('acepta mayúsculas — un motor puede normalizar la URL', () => {
    expect(workspaceFromPrefix(PREFIX.toUpperCase())).toBe(WS);
  });

  it('⭐ lo que no tiene la forma NO es un inquilino', () => {
    expect(workspaceFromPrefix('namespaces')).toBeNull();
    expect(workspaceFromPrefix('w_nope')).toBeNull();
    expect(workspaceFromPrefix('lakehouse')).toBeNull();          // el warehouse de Lakekeeper
    expect(workspaceFromPrefix('w_7b500f4dcd7b44be8850f44eaae192')).toBeNull(); // 30 hex
    expect(workspaceFromPrefix(null)).toBeNull();
    expect(tenantPrefix('no-es-un-uuid')).toBeNull();
  });
});

describe('splitTenantPrefix', () => {
  it('separa el prefijo del resto', () => {
    expect(splitTenantPrefix([PREFIX, 'namespaces', 'main', 'tables'])).toEqual({
      prefix: PREFIX, rest: ['namespaces', 'main', 'tables'],
    });
  });

  it('sin prefijo devuelve la ruta intacta', () => {
    expect(splitTenantPrefix(['namespaces'])).toEqual({ prefix: null, rest: ['namespaces'] });
  });

  it('⭐ un tramo desconocido NO se traga como prefijo — muere en la traducción', () => {
    expect(splitTenantPrefix(['lakehouse', 'namespaces'])).toEqual({
      prefix: null, rest: ['lakehouse', 'namespaces'],
    });
  });
});

describe('filterNamespacesResponse', () => {
  const cuerpo = { namespaces: [['main'], ['test'], ['bench'], ['datasets']] };

  it('⭐ deja fuera lo que no es del inquilino', () => {
    expect(filterNamespacesResponse(cuerpo, new Set(['main', 'test']))).toEqual({
      namespaces: [['main'], ['test']],
    });
  });

  it('juzga un namespace anidado por su primer nivel', () => {
    expect(filterNamespacesResponse({ namespaces: [['main', 'default']] }, new Set(['main'])))
      .toEqual({ namespaces: [['main', 'default']] });
  });

  it('sin namespaces permitidos devuelve la lista vacía, no el cuerpo entero', () => {
    expect(filterNamespacesResponse(cuerpo, new Set())).toEqual({ namespaces: [] });
  });

  it('un cuerpo que no es un listado se devuelve tal cual', () => {
    expect(filterNamespacesResponse({ error: 'x' }, new Set(['main']))).toEqual({ error: 'x' });
    expect(filterNamespacesResponse(null, new Set(['main']))).toBeNull();
  });

  it('conserva el resto del cuerpo — la paginación de la spec viaja ahí', () => {
    expect(filterNamespacesResponse({ namespaces: [['main']], 'next-page-token': 't' }, new Set(['main'])))
      .toEqual({ namespaces: [['main']], 'next-page-token': 't' });
  });
});
