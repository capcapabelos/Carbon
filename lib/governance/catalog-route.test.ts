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

// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ S·1 · EL SCAN PLANNING — la superficie donde la política de fila deja de
// depender del motor. Es la PRIMERA ruta con sufijo que se gobierna, así que lo que
// más importa fijar aquí es que **abrirla no abrió las demás**.
// ═══════════════════════════════════════════════════════════════════

describe('S·1 · el scan planning se enruta', () => {
  it('POST …/tables/{t}/scan → planTableScan, con namespace y tabla', () => {
    expect(r('POST', 'namespaces/main%1Fdefault/tables/ventas/scan')).toEqual({
      operation: 'planTableScan', namespace: 'main.default', table: 'ventas',
    });
  });

  it('el namespace multinivel se decodifica igual que en el resto', () => {
    expect(r('POST', 'namespaces/prod%1Fw_7b500f4dcd7b44be8850f44eaae192d7/tables/ds_ab/scan'))
      .toMatchObject({ operation: 'planTableScan', namespace: 'prod.w_7b500f4dcd7b44be8850f44eaae192d7' });
  });

  it('⭐ y sirve con nombre LÓGICO — la traducción a físico es de la cara, no de aquí', () => {
    expect(r('POST', 'namespaces/main%1Fdefault/tables/bronze_clientes/scan'))
      .toMatchObject({ table: 'bronze_clientes' });
  });
});

describe('⛔ S·1 · lo que abrir el scan NO abrió', () => {
  it('sólo POST: un GET al mismo sitio no se sirve', () => {
    expect(r('GET', 'namespaces/main/tables/ventas/scan')).toBeNull();
    expect(r('DELETE', 'namespaces/main/tables/ventas/scan')).toBeNull();
  });

  it('⭐ `/plan` NO se enruta — es la ruta que el servidor ANUNCIA y no sirve', () => {
    // Medido el 2026-08-14: el `/v1/config` publica `…/{table}/plan` y el recurso
    // registrado es `{table}/scan`. Enrutar `/plan` sería mandar a un 404 con la
    // apariencia de estar soportado.
    expect(r('POST', 'namespaces/main/tables/ventas/plan')).toBeNull();
  });

  it('los otros sufijos siguen cerrados', () => {
    expect(r('POST', 'namespaces/main/tables/ventas/metrics')).toBeNull();
    expect(r('GET', 'namespaces/main/tables/ventas/credentials')).toBeNull();
    expect(r('POST', 'namespaces/main/tables/ventas/plan-tasks')).toBeNull();
  });

  it('una VISTA no se planifica', () => {
    expect(r('POST', 'namespaces/main/views/v1/scan')).toBeNull();
  });

  it('⭐ nada más profundo pasa: un sufijo de dos tramos sigue siendo 404', () => {
    expect(r('POST', 'namespaces/main/tables/ventas/scan/tasks')).toBeNull();
    expect(r('POST', 'namespaces/main/tables/ventas/scan/../credentials')).toBeNull();
  });

  it('⭐ una TABLA llamada `scan` no se confunde con el sufijo', () => {
    // `namespaces/main/tables/scan` es un commit sobre la tabla «scan», no un plan sin
    // tabla. La diferencia la da la POSICIÓN, no el texto — que es la misma razón por la
    // que el nombre físico se reescribe por posición comprobada y no por búsqueda.
    expect(r('POST', 'namespaces/main/tables/scan')).toEqual({
      operation: 'updateTable', namespace: 'main', table: 'scan',
    });
    // Y su plan sí es un plan, sobre esa misma tabla.
    expect(r('POST', 'namespaces/main/tables/scan/scan')).toEqual({
      operation: 'planTableScan', namespace: 'main', table: 'scan',
    });
  });
});
