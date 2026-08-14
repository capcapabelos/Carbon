// lib/governance/catalog-authz.test.ts
//
// C5 · Las dos mitades puras de la puerta del catálogo: la traducción del
// identificador Iceberg y el mapa operación → privilegio.
//
// Lo que se fija aquí es lo que decide si la cara REST gobierna o sólo lo
// parece:
//   · que un nombre de tabla que no sabemos traducir NIEGUE (fail-closed);
//   · que **pedir credenciales delegadas exija el permiso sobre el DATO**, y no
//     sólo sobre la metadata — la diferencia entre «ver el catálogo» y «leer las
//     filas».

import { describe, it, expect } from 'vitest';
import {
  datasetIdFromTableName,
  requiredPrivileges,
  CATALOG_OPS,
  type CatalogOperation,
} from './catalog-authz';
import { isPrivilege } from './privilege';

describe('datasetIdFromTableName', () => {
  it('traduce el nombre físico opaco al id del dataset', () => {
    expect(datasetIdFromTableName('ds_f1a3f627e1284cda8f7dc1e0aec5ce04'))
      .toBe('f1a3f627-e128-4cda-8f7d-c1e0aec5ce04');
  });

  it('es indiferente a mayúsculas y espacios', () => {
    expect(datasetIdFromTableName('  DS_F1A3F627E1284CDA8F7DC1E0AEC5CE04 '))
      .toBe('f1a3f627-e128-4cda-8f7d-c1e0aec5ce04');
  });

  it('⭐ devuelve null ante cualquier otra forma — y ese null NIEGA', () => {
    for (const bad of ['clientes', 'ds_', 'ds_xyz', 'ds_f1a3', '', 'ds_f1a3f627e1284cda8f7dc1e0aec5ce04x',
                       'main.default.ds_f1a3f627e1284cda8f7dc1e0aec5ce04']) {
      expect(datasetIdFromTableName(bad)).toBeNull();
    }
  });

  it('el viaje de ida y vuelta es estable', () => {
    const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    expect(datasetIdFromTableName(`ds_${id.replace(/-/g, '')}`)).toBe(id);
  });
});

describe('el mapa operación → privilegio', () => {
  it('toda operación pide privilegios reales', () => {
    for (const op of Object.keys(CATALOG_OPS) as CatalogOperation[]) {
      const spec = CATALOG_OPS[op];
      expect(spec.requires.length).toBeGreaterThan(0);
      for (const p of spec.requires) expect(isPrivilege(p)).toBe(true);
      expect(['namespace', 'table']).toContain(spec.scope);
    }
  });

  it('leer no pide escribir, y escribir no se conforma con leer', () => {
    expect(requiredPrivileges('loadTable')).toEqual(['TABLE_READ_PROPERTIES']);
    expect(requiredPrivileges('updateTable')).toEqual(['TABLE_WRITE_DATA']);
    expect(requiredPrivileges('dropTable')).toEqual(['TABLE_DROP']);
  });

  it('⭐ pedir CREDENCIALES DELEGADAS exige además el permiso sobre el DATO', () => {
    expect(requiredPrivileges('loadTable', false)).not.toContain('TABLE_READ_DATA');
    expect(requiredPrivileges('loadTable', true)).toContain('TABLE_READ_DATA');
    expect(requiredPrivileges('loadTable', true)).toContain('TABLE_READ_PROPERTIES');
  });

  it('la delegación no cambia nada donde no aplica', () => {
    expect(requiredPrivileges('listTables', true)).toEqual(['TABLE_LIST']);
    expect(requiredPrivileges('updateTable', true)).toEqual(['TABLE_WRITE_DATA']);
  });

  it('las operaciones de namespace se resuelven contra el contenedor', () => {
    expect(CATALOG_OPS.listTables.scope).toBe('namespace');
    expect(CATALOG_OPS.createTable.scope).toBe('namespace');   // no existe aún: se crea EN algo
    expect(CATALOG_OPS.loadTable.scope).toBe('table');
    expect(CATALOG_OPS.dropTable.scope).toBe('table');
  });

  it('cada operación declara cómo se REGISTRA en C2', () => {
    expect(CATALOG_OPS.updateTable.operation).toBe('write');
    expect(CATALOG_OPS.loadTable.operation).toBe('resolve');
    expect(CATALOG_OPS.dropTable.operation).toBe('ddl');
  });
});

describe('S·1 · el privilegio del scan planning', () => {
  it('⭐⭐ exige TABLE_READ_DATA — un plan ES acceso al dato', () => {
    // Si exigiera `TABLE_READ_PROPERTIES` como `loadTable`, conceder «ver el catálogo»
    // regalaría «saber dónde están las filas»: el plan trae las rutas de los ficheros.
    expect(requiredPrivileges('planTableScan')).toEqual(['TABLE_READ_DATA']);
  });

  it('y no cambia por pedir delegación: ya exige el dato', () => {
    expect(requiredPrivileges('planTableScan', true)).toEqual(['TABLE_READ_DATA']);
  });

  it('se registra como lectura, no como resolución', () => {
    expect(CATALOG_OPS.planTableScan.operation).toBe('read');
    expect(CATALOG_OPS.planTableScan.scope).toBe('table');
  });
});
