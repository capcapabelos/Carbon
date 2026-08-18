// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ GATE FD·1 · LA GRAMÁTICA DE LA BASE FORÁNEA.
//
// Un parser se juzga por lo que NO acepta, y un rechazo sin motivo útil obliga al
// usuario a adivinar la sintaxis. Aquí, además, hay dos propiedades que no son de
// sintaxis sino de diseño y que se comprueban donde se pueden comprobar de verdad:
//
//   ① **el nombre lo da el usuario**, no se deriva del origen (FD·0 midió por qué);
//   ② **`main` está reservado**, porque una base foránea con ese nombre haría que
//      `main.default.x` significara dos cosas.
// ═══════════════════════════════════════════════════════════════════

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  esGramaticaDeBaseForanea,
  esErrorDeBaseForanea,
  parseBaseForanea,
  NOMBRES_RESERVADOS,
  SENTENCIAS_DE_BASE_FORANEA,
  LEXICO_DE_BASE_FORANEA,
  type CrearBaseForanea,
  type BorrarBaseForanea,
} from './foreign-database-sql';
import { GRAMATICAS_DE_LA_PUERTA, laContestaLaPuerta } from './sql-lexico';
import { PRIVILEGES, PRIVILEGE_NAME_PATTERN } from './privilege';
import { SECURABLE_KINDS } from './policy';

const OK = "CREATE FOREIGN DATABASE ventas USING CONNECTION pg_norte OPTIONS (database 'ventas_prod')";

describe('lo que se ADMITE', () => {
  it('la forma canónica', () => {
    const s = parseBaseForanea(OK) as CrearBaseForanea;
    expect(esErrorDeBaseForanea(s)).toBe(false);
    expect(s.nombre).toBe('ventas');
    expect(s.conexion).toBe('pg_norte');
    expect(s.remoteDatabase).toBe('ventas_prod');
    expect(s.siNoExiste).toBe(false);
  });

  it('⭐ el nombre del inquilino y la base remota son DISTINTOS, y se conservan los dos', () => {
    // Ésta es la razón de que sean dos campos: FD·0 midió que en un mismo inquilino la
    // base `neondb` existe en dos servidores, así que el nombre no puede ser el remoto.
    const s = parseBaseForanea(
      "CREATE FOREIGN DATABASE ventas_norte USING CONNECTION c OPTIONS (database 'neondb')",
    ) as CrearBaseForanea;
    expect(s.nombre).toBe('ventas_norte');
    expect(s.remoteDatabase).toBe('neondb');
  });

  it('`IF NOT EXISTS` y `IF EXISTS`', () => {
    const c = parseBaseForanea(OK.replace('DATABASE ventas', 'DATABASE IF NOT EXISTS ventas')) as CrearBaseForanea;
    expect(c.siNoExiste).toBe(true);
    const d = parseBaseForanea('DROP FOREIGN DATABASE IF EXISTS ventas') as BorrarBaseForanea;
    expect(d.siExiste).toBe(true);
    expect(d.nombre).toBe('ventas');
  });

  it('⭐ nombres CITADOS, igual que el resto del carril de orígenes', () => {
    // O·2 arregló esto en la introspección porque 5 de 6 conexiones se llaman
    // `PostgreSQL - 2026-08-08T…`. Una gramática nueva no puede volver a nacer sin ello.
    const s = parseBaseForanea(
      'CREATE FOREIGN DATABASE "Ventas 2026" USING CONNECTION "PostgreSQL - 2026-08-08T11:58:03Z" ' +
      "OPTIONS (database 'ventas prod')",
    ) as CrearBaseForanea;
    expect(s.nombre).toBe('Ventas 2026');
    expect(s.conexion).toBe('PostgreSQL - 2026-08-08T11:58:03Z');
    expect(s.remoteDatabase).toBe('ventas prod');
  });

  it('`SHOW FOREIGN DATABASES`, y el punto y coma final no estorba', () => {
    const s = parseBaseForanea('SHOW FOREIGN DATABASES;');
    expect(esErrorDeBaseForanea(s) ? s.motivo : s.tipo).toBe('show-foreign-databases');
  });
});

describe('⛔ lo que se RECHAZA — y con qué motivo', () => {
  it('`main` está reservado, y el motivo dice POR QUÉ', () => {
    const s = parseBaseForanea(OK.replace('ventas', 'main'));
    expect(esErrorDeBaseForanea(s)).toBe(true);
    expect(esErrorDeBaseForanea(s) && s.motivo).toMatch(/significara dos cosas/);
  });

  it('…y los reservados son los MISMOS que en la base', () => {
    // El CHECK `foreign_databases_nombre_no_reservado` es el espejo de esta lista. Si se
    // desincronizan, el usuario recibe un `23514` sin motivo en vez de una explicación.
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/20261291_foreign_databases.sql'), 'utf8');
    for (const n of NOMBRES_RESERVADOS) expect(sql).toContain(`'${n}'`);
  });

  it('sin `database` no se adivina la base remota', () => {
    const s = parseBaseForanea('CREATE FOREIGN DATABASE v USING CONNECTION c OPTIONS ()');
    expect(esErrorDeBaseForanea(s) && s.motivo).toMatch(/falta `database/);
  });

  it('⛔ y `host`/`port`/`credential` NO se admiten aquí — son de la CONEXIÓN', () => {
    const s = parseBaseForanea(
      "CREATE FOREIGN DATABASE v USING CONNECTION c OPTIONS (database 'x', host 'otro')");
    expect(esErrorDeBaseForanea(s)).toBe(true);
    // El motivo tiene que explicar de quién son, no decir «opción desconocida».
    expect(esErrorDeBaseForanea(s) && s.motivo).toMatch(/de la CONEXIÓN/);
  });

  it('una forma a medias no se adivina', () => {
    for (const mala of [
      'CREATE FOREIGN DATABASE ventas',
      'CREATE FOREIGN DATABASE ventas USING CONNECTION c',
      'DROP FOREIGN DATABASE',
      'SHOW FOREIGN DATABASES ALL',
    ]) {
      expect(esErrorDeBaseForanea(parseBaseForanea(mala)), mala).toBe(true);
    }
  });
});

describe('el reconocedor y su integración con la puerta', () => {
  it('reconoce las tres sentencias', () => {
    for (const s of SENTENCIAS_DE_BASE_FORANEA) expect(esGramaticaDeBaseForanea(`${s} x`)).toBe(true);
  });

  it('⭐ `SHOW FOREIGN DATABASES` (plural) casa — el orden del alternador importa', () => {
    // Con `CREATE|DROP|SHOW FOREIGN DATABASE` antes que el plural, un alternador casa la
    // primera rama que puede y `SHOW FOREIGN DATABASES` se quedaría sin reconocer.
    expect(esGramaticaDeBaseForanea('SHOW FOREIGN DATABASES')).toBe(true);
    const s = parseBaseForanea('SHOW FOREIGN DATABASES');
    expect(esErrorDeBaseForanea(s) ? s.motivo : s.tipo).toBe('show-foreign-databases');
  });

  it('⛔ no se queda con nada del Warehouse', () => {
    for (const ajena of [
      'SELECT * FROM main.default.ventas',
      'SHOW TABLES IN main',
      'CREATE TABLE t AS SELECT * FROM main.default.x',
      'SHOW DATABASES',
    ]) {
      expect(esGramaticaDeBaseForanea(ajena), ajena).toBe(false);
    }
  });

  it('la puerta la declara como suya', () => {
    expect(GRAMATICAS_DE_LA_PUERTA.some((g) => g.nombre === 'bases-foraneas')).toBe(true);
    expect(laContestaLaPuerta('SHOW FOREIGN DATABASES')).toBe(true);
  });

  it('el léxico se DERIVA de las formas, no se escribe a mano', () => {
    expect(LEXICO_DE_BASE_FORANEA).toContain('FOREIGN');
    expect(LEXICO_DE_BASE_FORANEA).toContain('database');
    // Nada con espacios: son palabras sueltas para el resaltado.
    for (const p of LEXICO_DE_BASE_FORANEA) expect(p).not.toContain(' ');
  });

  it('⭐⭐ EL ORDEN EN LA RUTA — antes que la introspección, que comparte `SHOW`', () => {
    const s = readFileSync(resolve(process.cwd(), 'app/api/sql-editor/execute/route.ts'), 'utf8');
    const fd = s.indexOf('FD·1 · LA BASE FORÁNEA');
    const intro = s.indexOf('C·4 · LA INTROSPECCIÓN');
    expect(fd, 'el carril de bases foráneas no está en la ruta').toBeGreaterThan(-1);
    expect(intro).toBeGreaterThan(-1);
    expect(fd, 'reordenado: `SHOW FOREIGN DATABASES` caería en otra gramática').toBeLessThan(intro);
  });

  it('⛔ el ejecutor NO lee el secreto', () => {
    const ex = readFileSync(resolve(process.cwd(), 'lib/governance/foreign-database-executor.ts'), 'utf8');
    const sinComentarios = ex.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
    expect(sinComentarios).not.toContain('encrypted_data');
  });
});

describe('⭐⭐ el securable y sus privilegios, en el vocabulario', () => {
  it('`foreign_database` es un securable', () => {
    expect(SECURABLE_KINDS).toContain('foreign_database');
  });

  it('⭐ `FOREIGN_DATABASE_CREATE` se concede sobre la CONEXIÓN — el corte de Databricks', () => {
    // `CREATE FOREIGN CATALOG` cuelga de la connection: montar un espejo permanente de
    // una base ajena es una decisión sobre ESE origen, no sobre el inquilino.
    expect(PRIVILEGES.FOREIGN_DATABASE_CREATE.grantableOn).toContain('connection');
  });

  it('⛔ y `CONNECTION_USE` NO lo implica', () => {
    // Consultar un origen y colgar del catálogo un espejo suyo son dos decisiones. Si una
    // implicara la otra, conceder lo pequeño concedería lo grande.
    expect(PRIVILEGES.CONNECTION_USE.implies ?? []).not.toContain('FOREIGN_DATABASE_CREATE');
  });

  it('los dos privilegios pasan el patrón que la BASE aplica', () => {
    // Su espejo es el CHECK `privilege_grants_privilege_check`. Este test es el que rompe
    // ANTES de que Postgres conteste un `23514` que no dice nada.
    for (const p of ['FOREIGN_DATABASE_CREATE', 'FOREIGN_DATABASE_MANAGE_ACCESS']) {
      expect(PRIVILEGE_NAME_PATTERN.test(p), p).toBe(true);
    }
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/20261291_foreign_databases.sql'), 'utf8');
    expect(sql).toContain('FOREIGN_DATABASE');
    // Y los cuatro eslabones que C·1 encontró de uno en uno.
    expect(sql).toContain('privilege_grants_securable_kind_check');
    expect(sql).toContain('access_events_securable_kind_check');
    expect(sql).toContain('privilege_grant_stamp');
  });
});
