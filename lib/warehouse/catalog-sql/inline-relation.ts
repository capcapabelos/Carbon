// lib/warehouse/catalog-sql/inline-relation.ts
//
// M5 · N5 (= F4b de M3) · `information_schema` CRUZABLE con tablas reales.
//
// M3·F1 cerró un agujero real —el `information_schema` se EJECUTABA como SQL contra el
// Postgres de Index (H·A)— y el precio fue declarado: cruzarlo con una tabla de verdad
// pasó a ser un rechazo con su motivo. Esto lo levanta, y sin reabrir nada: el SQL del
// usuario lo ejecuta **el motor**, no Index; lo que viaja son FILAS, no una consulta.
//
// ⭐ EL MECANISMO ES MÁS BARATO QUE EL PLANEADO, y la razón es que ya existía.
//
// El approach de M3 (§12) midió una vía: mandar las filas como relación inline, que
// duck-server las INYECTE en el `cte_map` del AST, y admitir un destino de un solo
// nivel en `_split3`. Todo eso era necesario **antes** de M5·N4. Después no:
//
//   · `buildDuckReadPlan` ya sabe anteponer CTEs — es como expande una VISTA;
//   · `mergeViewCtes` ya sabe fundirlas con un `WITH` que el usuario haya escrito
//     (el bug que M2c mató era ANTEPONER a ciegas, no esto);
//   · `rewriteDottedFromRefs` ya colapsa `information_schema.columns` a UN
//     identificador, así que la referencia casa con el nombre de la CTE;
//   · y desde N4, el resolutor del motor gobierna **el SQL que se ejecuta**, donde
//     una CTE es una CTE: no hay nada que autorizar ni que inventarle una identidad
//     física a una relación que no la tiene.
//
// O sea: una relación de metadata es, para el plan, **una vista cuyo cuerpo es
// literal**. Cero código nuevo en el motor, cero cambio en `_split3`.
//
// TENENCIA: las filas salen de `leerWarehouse(principal)` — ya filtradas por el
// workspace (N2) y con la legibilidad marcada (N3). El motor recibe datos ya
// autorizados y sigue ciego: no sabe de quién son ni podría filtrarlos.

import { RELACIONES, mencionaInfoSchema, type NombreRelacion } from './information-schema';
import { leerWarehouse, relacionColumns, filasDeRelacion } from './relations';
import type { PrincipalWarehouse } from './principal';
import { qIdent, type PlanDialect } from '../query/ident';

/**
 * Tope de filas que viajan al motor como literal. Es CONTRATO y se publica.
 *
 * Por qué existe: un `VALUES` con miles de filas es un SQL de cientos de KB que hay
 * que serializar, mandar y parsear en cada consulta. `TOPE_OBJETOS` (5.000) acota los
 * objetos; las COLUMNAS son un orden de magnitud más (medido: 106 objetos → 647
 * columnas), así que necesita su propio tope.
 */
export const TOPE_FILAS_INLINE = 20_000;

/** Escapa un literal SQL. Los nombres de tabla y columna vienen de datos del usuario:
 *  un `'` sin duplicar aquí sería inyección por la puerta de atrás. */
function lit(v: unknown): string {
  if (v == null) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return `'${String(v).replace(/'/g, "''")}'`;
}

/**
 * `SELECT * FROM (VALUES …) AS t(col, …)` — la relación como literal.
 *
 * Con CERO filas un `VALUES` vacío no es SQL válido, así que se emite un `SELECT`
 * tipado con `WHERE false`: la relación existe, con sus columnas, y no devuelve nada.
 * Sin eso, un Warehouse vacío haría fallar la query con un error de sintaxis en vez
 * de devolver 0 filas, que es la respuesta correcta.
 *
 * ⭐ C1 (2026-08-11) · TOMA EL DIALECTO. Los alias de columna son IDENTIFICADORES, y
 * se citaban siempre con comillas dobles — que en Spark son un literal de cadena
 * (`doubleQuotedIdentifiers=false`). Era la mitad de D1: aunque el nombre de la CTE
 * se arreglara, el CUERPO seguía siendo sintaxis inválida.
 */
export function sqlDeValores(
  columnas: string[],
  filas: Array<Record<string, unknown>>,
  dialect: PlanDialect,
): string {
  const ident = (s: string) => qIdent(s, dialect);
  const cols = columnas.map(ident).join(', ');
  if (filas.length === 0) {
    const nulos = columnas.map((c) => `NULL AS ${ident(c)}`).join(', ');
    return `SELECT ${nulos} WHERE false`;
  }
  const tuplas = filas.map((f) => `(${columnas.map((c) => lit(f[c])).join(', ')})`).join(',\n    ');
  return `SELECT * FROM (VALUES\n    ${tuplas}\n  ) AS _t(${cols})`;
}

/** Una relación de metadata lista para entrar en el plan como si fuera una vista. */
export interface RelacionInline {
  /** El nombre tal y como el usuario lo escribe: `information_schema.columns`. */
  token: string;
  /** El cuerpo literal. */
  inlineSql: string;
  filas: number;
}

/**
 * Las relaciones de `information_schema` que menciona el SQL, materializadas.
 *
 * UNA sola lectura de Index para todas — la regla de F4a, que aquí importa más que
 * nunca: si `information_schema.tables` y `information_schema.columns` salieran de
 * dos lecturas, un `JOIN` entre ellas podría no cuadrar consigo mismo.
 */
export async function relacionesInline(
  sql: string,
  principal: PrincipalWarehouse,
  /** ⭐ C1 · el dialecto al que se emite el cuerpo. Obligatorio a propósito: un valor
   *  por defecto reintroduciría D1 en silencio la próxima vez que alguien añada un
   *  llamante. Quien pide la relación sabe qué motor la va a ejecutar. */
  dialect: PlanDialect,
): Promise<RelacionInline[]> {
  if (!mencionaInfoSchema(sql)) return [];

  const bajo = sql.toLowerCase();
  const nombres = (Object.keys(RELACIONES) as NombreRelacion[])
    .filter((r) => bajo.includes(`information_schema.${r}`));
  if (nombres.length === 0) return [];

  const objs = await leerWarehouse(principal);

  return nombres.map((rel) => {
    const filas = rel === 'columns'
      ? (relacionColumns(objs) as unknown as Array<Record<string, unknown>>)
      : filasDeRelacion(rel, objs);
    const acotadas = filas.slice(0, TOPE_FILAS_INLINE);
    // Las columnas salen del `output` DECLARADO de la relación, no de la primera
    // fila: una relación vacía tiene columnas igual, y esa es su forma publicada.
    const columnas = RELACIONES[rel].output.map((c) => c.name);
    return {
      token: `information_schema.${rel}`,
      inlineSql: sqlDeValores(columnas, acotadas, dialect),
      filas: acotadas.length,
    };
  });
}
