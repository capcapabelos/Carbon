// lib/governance/catalog-route.test.ts
//
// C5 · El despachador de la cara REST. Es puro, y es donde se decide qué se
// SIRVE y qué no — así que lo importante que se fija aquí es lo NEGATIVO: una
// ruta que no sabemos traducir tiene que morir en la puerta, no reenviarse a
// Lakekeeper «por si acaso». Reenviar lo desconocido convertiría el proxy que
// cierra el catálogo en un túnel hacia él.

import { describe, it, expect } from 'vitest';
import { routeCatalogRequest, requestsDelegation, decodeNamespace } from './catalog-route';
import { workspaceFromNamespace } from './catalog-principal';

const r = (m: string, p: string) => routeCatalogRequest(m, p.split('/').filter(Boolean));

describe('routeCatalogRequest', () => {
  it('traduce las operaciones de namespace', () => {
    expect(r('GET', 'namespaces')).toEqual({ operation: 'listNamespaces' });
    expect(r('GET', 'namespaces/main')).toEqual({ operation: 'loadNamespace', namespace: 'main' });
    expect(r('DELETE', 'namespaces/main')).toEqual({ operation: 'dropNamespace', namespace: 'main' });
  });

  it('traduce las de tabla, y el método discrimina', () => {
    expect(r('GET', 'namespaces/ns/tables')).toEqual({ operation: 'listTables', namespace: 'ns' });
    expect(r('POST', 'namespaces/ns/tables')).toEqual({ operation: 'createTable', namespace: 'ns' });
    expect(r('GET', 'namespaces/ns/tables/ds_ab')).toEqual({ operation: 'loadTable', namespace: 'ns', table: 'ds_ab' });
    expect(r('DELETE', 'namespaces/ns/tables/ds_ab')).toEqual({ operation: 'dropTable', namespace: 'ns', table: 'ds_ab' });
    // El commit de la spec es un POST sobre la tabla.
    expect(r('POST', 'namespaces/ns/tables/ds_ab')).toEqual({ operation: 'updateTable', namespace: 'ns', table: 'ds_ab' });
  });

  it('las vistas van por su propio juego de privilegios', () => {
    expect(r('GET', 'namespaces/ns/views')).toEqual({ operation: 'listViews', namespace: 'ns' });
    expect(r('GET', 'namespaces/ns/views/v1')).toEqual({ operation: 'loadView', namespace: 'ns', table: 'v1' });
    // Una vista no se «commitea»: se vuelve a crear.
    expect(r('POST', 'namespaces/ns/views/v1')).toBeNull();
  });

  it('⭐ lo que no sabe traducir NO se sirve', () => {
    expect(r('GET', 'tables')).toBeNull();                        // raíz desconocida
    expect(r('PATCH', 'namespaces/ns/tables/ds_ab')).toBeNull();  // método no gobernado
    expect(r('POST', 'namespaces')).toBeNull();                   // crear namespace por POST no está mapeado
    expect(r('GET', 'namespaces/ns/tables/ds_ab/metrics')).toBeNull();
    expect(r('POST', 'namespaces/ns/tables/ds_ab/credentials')).toBeNull();
    expect(r('GET', 'namespaces/ns/otracosa')).toBeNull();
  });

  it('decodifica el namespace multinivel de la spec', () => {
    expect(decodeNamespace('main%1Fdefault')).toBe('main.default');
    expect(r('GET', 'namespaces/main%1Fdefault/tables')).toEqual({
      operation: 'listTables', namespace: 'main.default',
    });
  });
});

describe('requestsDelegation', () => {
  it('reconoce las dos formas de pedir la llave', () => {
    expect(requestsDelegation('vended-credentials')).toBe(true);
    expect(requestsDelegation('remote-signing')).toBe(true);
    expect(requestsDelegation('vended-credentials,remote-signing')).toBe(true);
  });
  it('y su ausencia', () => {
    expect(requestsDelegation(null)).toBe(false);
    expect(requestsDelegation('')).toBe(false);
    expect(requestsDelegation('otra-cosa')).toBe(false);
  });
});

describe('workspaceFromNamespace', () => {
  it('⭐ el namespace opaco de N·1 DICE de quién es, sin consultar nada', () => {
    expect(workspaceFromNamespace('test.w_7b500f4dcd7b44be8850f44eaae192d7'))
      .toBe('7b500f4d-cd7b-44be-8850-f44eaae192d7');
    expect(workspaceFromNamespace('prod.w_7b500f4dcd7b44be8850f44eaae192d7'))
      .toBe('7b500f4d-cd7b-44be-8850-f44eaae192d7');
  });

  it('⭐ un namespace legacy devuelve null — y ese null NIEGA', () => {
    expect(workspaceFromNamespace('main.default')).toBeNull();
    expect(workspaceFromNamespace('main.test')).toBeNull();
    expect(workspaceFromNamespace('datasets')).toBeNull();
    expect(workspaceFromNamespace('test.w_nohex')).toBeNull();
  });
});
