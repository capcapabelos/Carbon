// lib/governance/management-api.test.ts
//
// C4 · El registro del plano de control.
//
// Se prueba con dureza porque de esta tabla salen TRES cosas —el enrutado, la
// autorización y el documento OpenAPI— y un descuido aquí no da un error: da una
// superficie que concede de más, o una spec que describe algo que no existe.

import { describe, it, expect } from 'vitest';
import {
  MANAGEMENT_RESOURCES, findResource, verbFor, pickWritable, managementOpenApi,
} from './management-api';
import { isPrivilege } from './privilege';

describe('el registro', () => {
  it('todo recurso declara privilegios REALES y listas coherentes', () => {
    for (const r of MANAGEMENT_RESOURCES) {
      expect(r.read.length).toBeGreaterThan(0);
      for (const p of Object.values(r.requires)) expect(isPrivilege(p)).toBe(true);
      // Lo que se puede escribir tiene que poder leerse de vuelta, o el llamante
      // no puede comprobar lo que acaba de crear.
      for (const w of r.write) expect(r.read).toContain(w);
      // Si un verbo muta, tiene que haber clave con la que localizar la fila.
      if (r.requires.delete) expect(r.key.length).toBeGreaterThan(0);
    }
  });

  it('⭐ `usage` es de SÓLO LECTURA — un hecho no se autora', () => {
    const u = findResource('usage')!;
    expect(u.requires.list).toBeDefined();
    expect(u.requires.create).toBeUndefined();
    expect(u.requires.delete).toBeUndefined();
    expect(u.write).toHaveLength(0);
  });

  it('⭐ conceder permisos exige MANAGE_ACCESS, no MANAGE_CONTENT', () => {
    // El corte de Polaris: quien administra tablas no puede además repartirse
    // permisos. Si esto se relaja, se pierde la separación entera.
    for (const p of ['principal-roles', 'catalog-roles', 'catalog-role-bindings', 'grants']) {
      expect(findResource(p)!.requires.create).toBe('WORKSPACE_MANAGE_ACCESS');
    }
  });

  it('⭐ y LEER el grafo de permisos exige lo mismo que administrarlo', () => {
    // El grafo de permisos es tan sensible como el dato que protege: enumerar
    // quién puede leer qué es un mapa de por dónde atacar. Quien lee una tabla
    // no tiene por qué poder listar a los demás lectores.
    for (const p of ['principal-roles', 'principal-role-members', 'catalog-roles',
                     'catalog-role-bindings', 'grants']) {
      expect(findResource(p)!.requires.list).toBe('WORKSPACE_MANAGE_ACCESS');
    }
    // El uso, en cambio, NO es el grafo de permisos: se lee con read-properties.
    expect(findResource('usage')!.requires.list).toBe('WORKSPACE_READ_PROPERTIES');
  });

  it('gobernar POLÍTICAS no es gobernar PERMISOS', () => {
    expect(findResource('policies')!.requires.create).toBe('POLICY_CREATE');
    expect(findResource('policies')!.requires.create).not.toBe('WORKSPACE_MANAGE_ACCESS');
  });

  it('lo que no está en el registro no existe', () => {
    expect(findResource('datasets')).toBeNull();
    expect(findResource('access_events')).toBeNull();   // el HECHO no se sirve aquí
    expect(findResource('workspaces')).toBeNull();
  });
});

describe('verbFor', () => {
  it('mapea sólo los tres verbos del plano de control', () => {
    expect(verbFor('GET')).toBe('list');
    expect(verbFor('POST')).toBe('create');
    expect(verbFor('DELETE')).toBe('delete');
    expect(verbFor('PUT')).toBeNull();
    expect(verbFor('PATCH')).toBeNull();
  });
});

describe('pickWritable', () => {
  const grants = findResource('grants')!;

  it('deja pasar lo declarado', () => {
    const out = pickWritable(grants, {
      catalog_role_id: 'cr', privilege: 'TABLE_READ_DATA',
      securable_kind: 'dataset', securable_id: 'ds',
    });
    expect(Object.keys(out).sort()).toEqual(
      ['catalog_role_id', 'privilege', 'securable_id', 'securable_kind'],
    );
  });

  it('⭐ DESCARTA `workspace_id` aunque venga en el cuerpo', () => {
    // Es la vía obvia de cruzar inquilinos desde fuera. Lista blanca, no negra:
    // con una negra, cada columna nueva de la tabla nace escribible.
    const out = pickWritable(grants, { catalog_role_id: 'cr', workspace_id: 'AJENO' });
    expect(out).not.toHaveProperty('workspace_id');
  });

  it('descarta cualquier columna no declarada, y aguanta basura', () => {
    expect(pickWritable(grants, { created_by: 'yo', id: 1, lo_que_sea: true })).toEqual({});
    expect(pickWritable(grants, null)).toEqual({});
    expect(pickWritable(grants, 'texto')).toEqual({});
  });

  it('`usage` no acepta nada — no tiene columnas escribibles', () => {
    expect(pickWritable(findResource('usage')!, { events: 999 })).toEqual({});
  });
});

describe('el documento OpenAPI', () => {
  const doc = managementOpenApi() as any;

  it('es OpenAPI 3.1 y describe TODOS los recursos del registro', () => {
    expect(doc.openapi).toBe('3.1.0');
    for (const r of MANAGEMENT_RESOURCES) {
      expect(doc.paths[`/api/management/v1/${r.path}`]).toBeDefined();
    }
  });

  it('⭐ no puede describir un verbo que el registro no soporta', () => {
    const usage = doc.paths['/api/management/v1/usage'];
    expect(usage.get).toBeDefined();
    expect(usage.post).toBeUndefined();
    expect(usage.delete).toBeUndefined();
  });

  it('dice qué privilegio exige cada operación', () => {
    expect(doc.paths['/api/management/v1/grants'].post.description).toContain('WORKSPACE_MANAGE_ACCESS');
  });

  it('declara el MISMO OAuth2 que la cara de datos', () => {
    expect(doc.components.securitySchemes.oauth2.type).toBe('oauth2');
    expect(doc.components.securitySchemes.oauth2.flows.clientCredentials).toBeDefined();
  });

  it('⭐ la spec no se escribe: se genera, así que no puede mentir', () => {
    // Si alguien añade un recurso al registro, aparece aquí sin tocar nada más.
    const enSpec = Object.keys(doc.paths).length;
    expect(enSpec).toBe(MANAGEMENT_RESOURCES.length);
  });
});
