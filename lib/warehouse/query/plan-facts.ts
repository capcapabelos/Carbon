// lib/warehouse/query/plan-facts.ts
//
// ⭐⭐ P·1 · EL CONTRATO DE SALIDA DEL LECTOR DE PLANES.
//
// Approach: `docs/architecture/parser-plan-motor-approach.md` §5·1.
//
// Esto es lo ÚNICO que la puerta necesita saber de una sentencia. Y es a propósito
// muy poco: si `HechosDelPlan` expusiera el texto del plan, cada consumidor acabaría
// leyéndolo a su manera y tendríamos **diez lectores en vez de diez regex**. Se extrae
// una vez, se tipa, y **el texto muere ahí**.

/** El verbo, tal y como lo nombra el nodo raíz del plan parsed. */
export type Verbo =
  | 'SELECT' | 'UPDATE' | 'DELETE' | 'MERGE' | 'INSERT'
  | 'CREATE_TABLE' | 'CTAS'
  /**
   * ⭐ P·5 · DDL que cambia el ESQUEMA de una tabla existente.
   *
   * Va como UN verbo y no como cuatro (`ADD`/`DROP`/`RENAME`/`ALTER COLUMN`) porque
   * para la puerta los cuatro plantean **exactamente la misma pregunta**: ¿puede este
   * principal cambiar la forma de esta tabla, y qué hay que reconciliar en Index
   * después? Partirlo en cuatro serían cuatro sitios donde olvidarse de lo segundo.
   */
  | 'ALTER_SCHEMA'
  /** Reconocido, pero no es de los nuestros (SHOW, DESCRIBE, SET…). */
  | 'OTRO';

/** Un nombre cualificado tal y como el plan lo parte: `['main','default','diets']`. */
export type Ref = string[];

export interface HechosDelPlan {
  verbo: Verbo;
  /** El destino de ESCRITURA, ya partido. `null` en una lectura. */
  destino: Ref | null;
  /**
   * ⭐ Lo que el propio Spark declara que hace falta (`__required_write_privileges__`).
   * Es el dato exacto que la puerta usa para autorizar, y no lo inventamos nosotros.
   *
   * ⚠️⚠️ **Es una LISTA, y eso no es cosmética.** Medido en P·1 contra el motor real:
   * el privilegio viene COMPUESTO en dos de las seis escrituras de datos —
   * `INSERT OVERWRITE` declara `INSERT,DELETE` y un `MERGE` declara `UPDATE,INSERT`.
   * Mientras esto fue `string`, la expresión que lo leía cortaba en la coma y el
   * `OVERWRITE` se reportaba como un `INSERT` a secas: **el borrado desaparecía del
   * parte**. Autorizar por un privilegio incompleto es peor que no autorizar, porque
   * concede lo que nadie miró.
   */
  privilegiosRequeridos: string[] | null;
  /**
   * TODA referencia en posición de tabla, resuelva o no.
   *
   * ⚠️ **NO incluye los nombres definidos por un `WITH` del usuario**: una CTE es una
   * relación local, no una tabla del Warehouse, y autorizarla sería pedir permiso sobre
   * algo que no existe. Es el trabajo que hoy hace `extractCteNames` a mano.
   */
  referencias: Ref[];
  /** ⭐ Funciones de tabla en posición de tabla — el vector H5. El plan las separa en
   *  su propio tipo de nodo, así que aquí no hay heurística que valga. */
  funcionesDeTabla: string[];
  /**
   * ⭐ P·6 · Los ARGUMENTOS del nodo de comando, **tal y como los escribe el motor**.
   *
   * ⚠️ Se llamó `predicado` durante media hora y **el nombre mentía**: en un `DELETE`
   * son el predicado, sí, pero en un `INSERT` son la relación destino y en un
   * `CREATE TABLE` las definiciones de columna. Un campo que dice una cosa y contiene
   * otra es la clase de deriva que este repo persigue en los docs; en un tipo es peor.
   *
   * Se añade porque hay **una** decisión de gobernanza que depende de esto y de nada
   * más: el `DELETE` de Spark **borra las filas cuyo predicado es UNKNOWN** cuando la
   * forma es una igualdad negada (C3, caracterizado en `c3-diag-nulos2.ts`).
   *
   * ⭐ Y llega **ya normalizado**, que es lo que lo hace utilizable: `<>`, `!=` y
   * `NOT (=)` colapsan las tres en `NOT ('col = val)`. Detectarlo sobre el SQL del
   * usuario habría exigido reconocer tres sintaxis; sobre el plan es una.
   *
   * `null` en una lectura. El lector NO los interpreta: qué significan es política de
   * la puerta.
   */
  argumentos: string | null;
}

/** Lo que el lector devuelve: los hechos, o el motivo por el que no hay hechos. */
export type LecturaDelPlan =
  | { ok: true; hechos: HechosDelPlan }
  /** Sintaxis inválida — el motor lo dijo, no lo dedujimos. */
  | { ok: false; motivo: 'sintaxis'; detalle: string }
  /**
   * ⛔ El lector vio una forma de nodo que NO reconoce.
   *
   * Es fail-closed a propósito (§5·2 del approach): quien llama **rechaza la query**.
   * Un lector que ante la duda «deja pasar» reconstruye el agujero que esto viene a
   * cerrar, y encima en silencio.
   */
  | { ok: false; motivo: 'forma-desconocida'; detalle: string };
