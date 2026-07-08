// lib/warehouse/query/dialect.test.ts
// ═══════════════════════════════════════════════════════════════════
// Shim de dialecto Spark→Postgres del SQL Editor. Assertions de string
// sobre el SQL emitido (unit puro, sin DB) — mismo estilo que
// lib/pipelines/sqlCompiler.test.ts. Bloquea la migración al registro
// tabular y cubre las funciones nuevas de JSON (#12) y regex (#13).
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { rewriteDialect, sparkJsonPathToPgPath, splitCallArgs } from './dialect';

// ── splitCallArgs: conciencia de comillas (regla nueva) ──────────────

describe('splitCallArgs', () => {
  it('respeta comas dentro de literales de texto (cuantificador regex)', () => {
    // La `(` de la llamada está en el índice 4: F O O ( ...
    const sql = "FOO('\\d{1,3}', 2)";
    const open = sql.indexOf('(');
    const parsed = splitCallArgs(sql, open);
    expect(parsed).not.toBeNull();
    expect(parsed!.args).toEqual(["'\\d{1,3}'", ' 2']);
  });

  it('parte por comas de primer nivel fuera de strings', () => {
    const sql = 'BAR(a, b, c)';
    const parsed = splitCallArgs(sql, sql.indexOf('('));
    expect(parsed!.args).toEqual(['a', ' b', ' c']);
  });

  it('respeta paréntesis anidados', () => {
    const sql = 'BAR(f(a, b), c)';
    const parsed = splitCallArgs(sql, sql.indexOf('('));
    expect(parsed!.args).toEqual(['f(a, b)', ' c']);
  });
});

// ── JSONPath Spark → text[] de Postgres ──────────────────────────────

describe('sparkJsonPathToPgPath', () => {
  it('ruta simple con puntos', () => {
    expect(sparkJsonPathToPgPath("'$.a.b'")).toBe(`'{"a","b"}'`);
  });
  it('índices de array', () => {
    expect(sparkJsonPathToPgPath("'$.items[0].name'")).toBe(`'{"items","0","name"}'`);
  });
  it('clave entre corchetes', () => {
    expect(sparkJsonPathToPgPath("'$['a b']'")).toBe(`'{"a b"}'`);
  });
  it('devuelve null si no empieza por $', () => {
    expect(sparkJsonPathToPgPath("'a.b'")).toBeNull();
  });
  it('devuelve null en path no parseable', () => {
    expect(sparkJsonPathToPgPath("'$.a..b'")).toBeNull();
  });
});

// ── Regex (#13) ──────────────────────────────────────────────────────

describe('rewriteDialect · regex', () => {
  it('REGEXP_REPLACE añade el flag global g', () => {
    expect(rewriteDialect("REGEXP_REPLACE(nombre, 'a', 'b')"))
      .toBe("regexp_replace(nombre, 'a', 'b', 'g')");
  });

  it('REGEXP_REPLACE traduce backrefs $1 → \\1', () => {
    expect(rewriteDialect("REGEXP_REPLACE(t, '(\\w+)', '$1!')"))
      .toBe("regexp_replace(t, '(\\w+)', '\\1!', 'g')");
  });

  it('REGEXP_EXTRACT por defecto usa el grupo 1 y COALESCE a vacío', () => {
    expect(rewriteDialect("REGEXP_EXTRACT(codigo, '([A-Z]+)')"))
      .toBe("COALESCE((regexp_match(codigo, '([A-Z]+)'))[1], '')");
  });

  it('REGEXP_EXTRACT idx=0 envuelve el patrón para el match completo', () => {
    expect(rewriteDialect("REGEXP_EXTRACT(codigo, '[A-Z]+', 0)"))
      .toBe("COALESCE((regexp_match(codigo, '(' || '[A-Z]+' || ')'))[1], '')");
  });

  it("REGEXP_EXTRACT con cuantificador {1,3} no se rompe por la coma", () => {
    expect(rewriteDialect("REGEXP_EXTRACT(ip, '\\d{1,3}')"))
      .toBe("COALESCE((regexp_match(ip, '\\d{1,3}'))[1], '')");
  });
});

// ── JSON (#12) ───────────────────────────────────────────────────────

describe('rewriteDialect · get_json_object', () => {
  it('extrae con cast defensivo a jsonb y #>> (retorno text)', () => {
    expect(rewriteDialect("GET_JSON_OBJECT(payload, '$.user.id')"))
      .toBe(`((payload)::jsonb #>> '{"user","id"}')`);
  });

  it('deja la llamada intacta si el JSONPath no es parseable', () => {
    const sql = "GET_JSON_OBJECT(payload, '$.a..b')";
    expect(rewriteDialect(sql)).toBe(sql);
  });
});

// ── Regresión: funciones existentes tras la migración al registro ────

describe('rewriteDialect · regresión de funciones existentes', () => {
  it('CURRENT_TIMESTAMP() → now()', () => {
    expect(rewriteDialect('SELECT CURRENT_TIMESTAMP()')).toBe('SELECT now()');
  });
  it('RLIKE → ~', () => {
    expect(rewriteDialect("x RLIKE '^a'")).toBe("x ~ '^a'");
  });
  it('APPROX_COUNT_DISTINCT → COUNT(DISTINCT …)', () => {
    expect(rewriteDialect('APPROX_COUNT_DISTINCT(id)')).toBe('COUNT(DISTINCT id)');
  });
  it('DATEDIFF(day, a, b) → resta de fechas', () => {
    expect(rewriteDialect('DATEDIFF(day, a, b)')).toBe('((b)::date - (a)::date)');
  });
  it('UNIX_TIMESTAMP() sin args → epoch de now()', () => {
    expect(rewriteDialect('UNIX_TIMESTAMP()')).toBe('EXTRACT(EPOCH FROM now())');
  });
});
