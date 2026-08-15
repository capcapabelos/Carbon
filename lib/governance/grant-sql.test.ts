// lib/governance/grant-sql.test.ts
//
// G·6 · La gramática de gobernanza.
//
// Lo que se fija aquí no es «que parsee»: es **que no adivine**. En un camino de permisos,
// entender de más es conceder de más, y un mensaje de error vago manda a la persona a
// arreglar lo que no estaba roto. Por eso casi todos los tests miran el MOTIVO, no sólo
// el rechazo.

import { describe, it, expect } from 'vitest';
import { esError, esGobernanza, parseGobernanza, type Concesion, type MembresiaDeRol } from './grant-sql';

const ok = (sql: string) => {
  const r = parseGobernanza(sql);
  if (esError(r)) throw new Error(`se esperaba que parseara, y dijo: ${r.motivo}`);
  return r;
};
const falla = (sql: string) => {
  const r = parseGobernanza(sql);
  if (!esError(r)) throw new Error(`se esperaba un error, y parseó: ${JSON.stringify(r)}`);
  return r.motivo;
};

describe('el reconocedor', () => {
  it('reconoce las cinco familias', () => {
    for (const s of [
      'GRANT SELECT ON TABLE t TO ROLE r',
      'REVOKE SELECT ON TABLE t FROM ROLE r',
      'CREATE ROLE r',
      'DROP ROLE r',
      'SHOW ROLES',
      'SHOW GRANTS ON ROLE r',
      'SHOW CURRENT ROLES',
      "GRANT ROLE r TO 'a@b.com'",
    ]) expect(esGobernanza(s), s).toBe(true);
  });

  it('no se lleva por delante el SQL de datos', () => {
    for (const s of ['SELECT 1', 'INSERT INTO t VALUES (1)', 'SHOW TABLES', 'CREATE TABLE t (a INT)']) {
      expect(esGobernanza(s), s).toBe(false);
    }
  });
});

describe('el ejemplo completo — el que motivó todo esto', () => {
  it('las tres sentencias del flujo Databricks parsean', () => {
    const a = ok('GRANT USE CATALOG ON CATALOG workspace TO ROLE data_analyst_role') as Concesion;
    expect(a.privilegios).toEqual(['CATALOG_USE']);
    expect(a.securable.kind).toBe('catalog');

    const b = ok('GRANT USE SCHEMA ON SCHEMA workspace.public TO ROLE data_analyst_role') as Concesion;
    expect(b.privilegios).toEqual(['SCHEMA_USE']);
    expect(b.securable.nombre).toBe('workspace.public');

    const c = ok('GRANT SELECT ON SCHEMA workspace.public TO ROLE data_analyst_role') as Concesion;
    expect(c.privilegios).toEqual(['TABLE_READ_DATA', 'TABLE_READ_PROPERTIES']);
    expect(c.securable.kind).toBe('schema');
  });

  it('y el resto del flujo también', () => {
    expect(ok('CREATE ROLE data_analyst_role')).toEqual({ tipo: 'create-role', rol: 'data_analyst_role' });
    const m = ok("GRANT ROLE data_analyst_role TO 'victorgvobregon@gmail.com'") as MembresiaDeRol;
    expect(m).toEqual({ tipo: 'grant-role', rol: 'data_analyst_role', persona: 'victorgvobregon@gmail.com' });
    expect(ok('SHOW ROLES')).toEqual({ tipo: 'show-roles' });
    expect(ok('SHOW GRANTS ON ROLE data_analyst_role')).toEqual({ tipo: 'show-grants', rol: 'data_analyst_role' });
    expect(ok('SHOW CURRENT ROLES')).toEqual({ tipo: 'show-current-roles' });
  });
});

describe('⭐ los privilegios van a ROLES', () => {
  it('un email en un GRANT de privilegio se rechaza — y el motivo dice qué hacer', () => {
    const m = falla("GRANT SELECT ON TABLE t TO 'ana@x.com'");
    expect(m).toMatch(/parece una persona/);
    // ⭐ No basta con negarse: tiene que decir la sentencia exacta que sí sirve.
    expect(m).toMatch(/GRANT ROLE <rol> TO 'ana@x.com'/);
  });

  it('un `user_…` también', () => {
    expect(falla('GRANT SELECT ON TABLE t TO user_3AaI8o')).toMatch(/parece una persona/);
  });

  it('⭐⭐ pero GRANT ROLE … TO persona SÍ vale — es el mecanismo, no la excepción', () => {
    const r = ok("GRANT ROLE analistas TO 'ana@x.com'") as MembresiaDeRol;
    expect(r.tipo).toBe('grant-role');
    expect(r.persona).toBe('ana@x.com');
  });

  it('⛔ y al revés: meter un ROL dentro de otro con GRANT ROLE se rechaza', () => {
    // El anidamiento de roles lo modela Keycloak con composites. Admitirlo aquí crearía
    // una segunda jerarquía que el motor de decisión no aplica.
    const m = falla('GRANT ROLE analistas TO editores');
    expect(m).toMatch(/no parece una persona/);
    expect(m).toMatch(/composites/);
  });
});

describe('la dirección de la preposición', () => {
  it('⭐ GRANT … FROM se rechaza en vez de tolerarse', () => {
    expect(falla('GRANT SELECT ON TABLE t FROM ROLE r')).toMatch(/usa `TO`/);
  });
  it('REVOKE … TO también', () => {
    expect(falla('REVOKE SELECT ON TABLE t TO ROLE r')).toMatch(/usa `FROM`/);
  });
  it('y en GRANT ROLE igual', () => {
    expect(falla("GRANT ROLE r FROM 'a@b.com'")).toMatch(/usa `TO`/);
  });
});

describe('el vocabulario, corto a propósito', () => {
  it('un privilegio que no está se rechaza enumerando los que sí', () => {
    const m = falla('GRANT DELETE ON TABLE t TO ROLE r');
    expect(m).toMatch(/no se admite el privilegio «DELETE»/);
    expect(m).toMatch(/SELECT/);
  });

  it('⭐ un privilegio en el nivel equivocado dice EN CUÁL sí', () => {
    const m = falla('GRANT USE CATALOG ON TABLE t TO ROLE r');
    expect(m).toMatch(/no se concede sobre TABLE/);
    expect(m).toMatch(/workspace\/catalog/);
  });

  it('⭐ SELECT concede DOS privilegios — sin READ_PROPERTIES no se carga la tabla', () => {
    const r = ok('GRANT SELECT ON TABLE t TO ROLE r') as Concesion;
    expect(r.privilegios).toContain('TABLE_READ_DATA');
    expect(r.privilegios).toContain('TABLE_READ_PROPERTIES');
  });

  it('⭐ y NINGÚN mapeo abre `*_FULL_METADATA`', () => {
    for (const sql of ['GRANT SELECT ON TABLE t TO ROLE r', 'GRANT MODIFY ON TABLE t TO ROLE r',
                       'GRANT USAGE ON SCHEMA s TO ROLE r', 'GRANT CREATE ON SCHEMA s TO ROLE r']) {
      const r = ok(sql) as Concesion;
      expect(r.privilegios.some((p) => p.endsWith('_FULL_METADATA')), sql).toBe(false);
    }
  });

  it('`USAGE` sigue valiendo — no se rompe lo que ya se escribió', () => {
    const r = ok('GRANT USAGE ON SCHEMA s TO ROLE r') as Concesion;
    expect(r.privilegios).toContain('SCHEMA_USE');
  });

  it('varios privilegios en una lista se acumulan sin duplicar', () => {
    const r = ok('GRANT SELECT, MODIFY ON TABLE t TO ROLE r') as Concesion;
    expect(r.privilegios.filter((p) => p === 'TABLE_READ_DATA')).toHaveLength(1);
    expect(r.privilegios).toContain('TABLE_WRITE_DATA');
  });
});

describe('la forma de la sentencia', () => {
  it('`TO ROLE` y `TO` a secas son lo mismo', () => {
    const a = ok('GRANT SELECT ON TABLE t TO ROLE r') as Concesion;
    const b = ok('GRANT SELECT ON TABLE t TO r') as Concesion;
    expect(a.rol).toBe(b.rol);
  });

  it('quita comillas, backticks y el punto y coma final', () => {
    const r = ok('GRANT SELECT ON TABLE `main`.`t` TO ROLE "analistas";') as Concesion;
    expect(r.rol).toBe('analistas');
    expect(r.securable.nombre).toBe('main`.`t');
  });

  it('admite `IF NOT EXISTS` en CREATE ROLE', () => {
    expect(ok('CREATE ROLE IF NOT EXISTS r')).toEqual({ tipo: 'create-role', rol: 'r' });
  });

  it('⛔ un nombre de rol que parece persona se rechaza al crearlo', () => {
    // Un rol nombra una FUNCIÓN, no a quien la ocupa hoy: si se llama como la persona,
    // el permiso vuelve a morir con su contrato.
    expect(falla("CREATE ROLE 'ana@x.com'")).toMatch(/parece una persona/);
  });

  it('`SHOW GRANTS` sin rol dice la forma correcta', () => {
    expect(falla('SHOW GRANTS')).toMatch(/SHOW GRANTS ON ROLE/);
  });

  it('lo que no encaja con nada enumera las formas admitidas', () => {
    const m = falla('GRANT SELECT ON t TO r');
    expect(m).toMatch(/no se entendió/);
    expect(m).toMatch(/CREATE ROLE/);
  });
});
