// lib/warehouse/carbon-sql-contract.ts
// ============================================================================
// ⭐⭐ EL CONTRATO DE CARBON SQL — declarado como DATOS.
// ============================================================================
//
// Approach: `docs/architecture/carbon-sql-contract-approach.md`.
// Lo publica `scripts/warehouse/carbon-sql-surface.ts` (C4).
// Lo verifica contra el motor vivo `scripts/bridge/c0-pinneo.ts` (C5).
//
// ── POR QUÉ EL CONTRATO ES DATO Y NO PROSA ───────────────────────────────────
//
// Es el mismo movimiento que M3 hizo con la gramática de catálogo, y por las mismas
// tres razones: la superficie **se genera** (nunca se escribe a mano, así que no
// envejece), cada punto declara **desde qué versión** rige, y **el motor se puede
// contrastar con la declaración** en vez de con el recuerdo de alguien.
//
// ⭐ Y de ahí sale gratis la pieza de C5: **la deriva entre lo DECLARADO aquí y lo
// MEDIDO en el motor es, por definición, un cambio de comportamiento**. No hace falta
// un mecanismo nuevo para detectarlos: hace falta que el contrato exista.
//
// ⚠️ Nada de aquí se edita «a ojo». Cada valor lo midió `c0-pinneo.ts` el 2026-08-11
// contra el Spark que sirve producción, y cambiarlo exige volver a medir **y** subir
// el bundle (§ política de cambio).

/** La versión del contrato publicado. Crecer exige versión nueva, no un añadido. */
export const VERSION = 'v1' as const;

/**
 * El BUNDLE de comportamiento vigente, al estilo Snowflake: año + ordinal.
 *
 * Un cambio en cualquier valor de `MOTOR` o `INTERRUPTORES` **es un cambio de
 * comportamiento** —la misma sentencia puede significar otra cosa— y entra por aquí,
 * con su nombre, no por un despliegue silencioso.
 */
export const BUNDLE = '2026_08' as const;

/** El motor pinneado. Un dialecto sin versión de motor no dice nada: Spark 4.0 volteó
 *  `ansi.enabled` a `true` por defecto, y con él el significado de miles de queries. */
export const MOTOR = { producto: 'Apache Spark SQL', version: '4.1.2' } as const;

export interface Interruptor {
  clave: string;
  valor: string;
  gobierna: string;
  /** true = si el motor deja de tener este valor, cambia lo que las queries SIGNIFICAN. */
  semantico: boolean;
}

/** ⭐ Medidos, no supuestos: `c0-pinneo.ts` 2026-08-11. */
export const INTERRUPTORES: Interruptor[] = [
  { clave: 'spark.sql.ansi.enabled', valor: 'true', semantico: true,
    gobierna: 'errores en tiempo de ejecución en vez de `null` silencioso' },
  { clave: 'spark.sql.storeAssignmentPolicy', valor: 'ANSI', semantico: true,
    gobierna: '⭐ el casting implícito AL INSERTAR EN UNA TABLA. Es INDEPENDIENTE del anterior y es el que gobierna el camino de escritura' },
  { clave: 'spark.sql.ansi.doubleQuotedIdentifiers', valor: 'false', semantico: true,
    gobierna: '⭐ que `"x"` sea un LITERAL DE CADENA y no un identificador' },
  { clave: 'spark.sql.ansi.enforceReservedKeywords', valor: 'false', semantico: false,
    gobierna: 'que las palabras reservadas ANSI no se impongan' },
  { clave: 'spark.sql.session.timeZone', valor: 'GMT', semantico: true,
    gobierna: 'la semántica de todo timestamp' },
  { clave: 'spark.sql.caseSensitive', valor: 'false', semantico: true,
    gobierna: 'la resolución de identificadores' },
  { clave: 'spark.sql.legacy.timeParserPolicy', valor: 'CORRECTED', semantico: true,
    gobierna: 'que una fecha inválida lance en vez de deslizarse' },
  { clave: 'spark.sql.ansi.relationPrecedence', valor: 'false', semantico: false,
    gobierna: 'la precedencia de JOIN frente a la coma' },
  { clave: 'spark.sql.sources.partitionOverwriteMode', valor: 'STATIC', semantico: true,
    gobierna: 'la semántica de sobreescritura de particiones' },
];

/** El citado, que es la decisión que D1/D2 obligaron a tomar (approach §4·2). */
export const CITADO = {
  identificador: '`backtick`',
  literal: "comilla simple '…' **y comilla doble \"…\"**",
  advertencia:
    '⚠️ **`SELECT "col"` devuelve la CADENA `col`, no la columna.** Es la divergencia '
    + 'número uno para quien viene de PostgreSQL o DuckDB, y **no da ningún error**. '
    + 'Se hereda de Spark con el pinneo vigente y NO se cambia sin bundle: activar '
    + '`doubleQuotedIdentifiers` alteraría el significado de todas las queries ya guardadas.',
} as const;

export interface Verbo { verbo: string; desde: typeof VERSION; nota?: string }

export const VERBOS_DENTRO: Verbo[] = [
  { verbo: 'SELECT / WITH', desde: 'v1' },
  { verbo: 'UPDATE', desde: 'v1' },
  { verbo: 'DELETE', desde: 'v1', nota: '⚠️ ver la divergencia `delete-igualdad-negada`' },
  { verbo: 'MERGE INTO', desde: 'v1' },
  { verbo: 'CREATE TABLE', desde: 'v1', nota: 'el destino se materializa en Index por la cara' },
  { verbo: 'CREATE TABLE … AS SELECT', desde: 'v1' },
  // ⭐⭐⭐ C·5 · la COPIA desde un origen externo. Es la MISMA forma que el CTAS de
  // arriba, y lo que las separa no es la sintaxis sino **si el primer segmento
  // del origen es una conexión declarada** — la desambiguación es de EXISTENCIA.
  //
  // ⛔ Y NO aporta vocabulario nuevo: por eso no está en `sql-lexico.ts`, que es
  // sólo para gramáticas con palabras propias. Aquí la puerta intercepta una
  // forma que ya existe y le da otro destino; el resaltado no tiene nada que
  // aprender. Registrarla allí habría coloreado lo que ya se colorea y sugerido
  // que hay verbos nuevos que no hay.
  { verbo: 'CREATE TABLE … AS SELECT * FROM <conexión>.<esquema>.<tabla>', desde: 'v1',
    nota: 'la puerta la DESCOMPONE en CREATE + carga con MERGE, y compensa si la carga falla' },
  // ⭐⭐ METADATA-ONLY: la estructura sin los datos. Sale del mismo mecanismo —el
  // esquema ya se obtiene del motor antes de crear nada— y **no necesita** el
  // catálogo federado temporal que el flujo canónico de Databricks crea y borra:
  // aquí la conexión ya es un securable, así que el origen se nombra directamente.
  { verbo: 'CREATE TABLE … LIKE <conexión>.<esquema>.<tabla>', desde: 'v1',
    nota: 'sólo la estructura: nace con el esquema del origen y CERO filas' },
];

/** ⭐ Cada exclusión con su MOTIVO MEDIDO. Nunca «pendiente de re-mirar». */
export const VERBOS_FUERA: Array<{ verbo: string; motivo: string }> = [
  { verbo: 'INSERT … SELECT',
    motivo: 'Fuera de los verbos de la puerta. ⭐ Ya NO es imposibilidad: W4·4 demostró que la puerta sabe resolver una fuente. Es decisión pendiente, y depende de que el corpus de escritura la cubra.' },
  { verbo: 'DROP TABLE',
    motivo: 'A PROPÓSITO: el principal del editor no tiene `TABLE_DROP`. Crear de más deja una tabla que sobra —contable y borrable—; soltar de menos no deja nada.' },
  { verbo: 'QUALIFY',
    motivo: 'Spark no lo tiene (DuckDB sí). Se escribe con una subconsulta sobre `row_number()`. Divergencia de CAPACIDAD, medida.' },
  { verbo: 'Vistas materializadas',
    motivo: 'No existen en la plataforma todavía.' },
  { verbo: 'Time travel en SQL',
    motivo: 'Los snapshots existen; el SQL no los expone aún.' },
  { verbo: 'Renombrar un NAMESPACE (esquema)',
    motivo: '⛔ **Límite del FORMATO, no decisión nuestra.** El spec de Iceberg REST tiene '
      + '`renameTable` y `renameView` pero **no `renameNamespace`** (apache/iceberg #13023, '
      + 'abierto). Ni siquiera la referencia lo tiene entero: Unity Catalog renombra un '
      + 'ESQUEMA pero **no un CATÁLOGO por SQL** — hay que crear otro y mover los activos. '
      + '⇒ El camino equivalente aquí es el mismo, y es barato: `renameTable` en lote '
      + '**no mueve bytes**. Renombrar una TABLA sí está soportado.' },
];

/**
 * ⭐ EL NAMESPACE POR DEFECTO — qué es y qué NO es.
 *
 * Se publica porque la pregunta se hace sola en cuanto alguien ve un nombre sin
 * cualificar: *«¿me obliga esto a vivir en un solo catálogo?»*. **No.**
 *
 * En toda la referencia el default es una **cadena de fallback** para nombres sin
 * cualificar, no una restricción: Databricks resuelve `USE CATALOG` (sesión) → config
 * del cluster → **default del workspace**, y Snowflake lo lleva como propiedad **del
 * usuario** (`ALTER USER … SET DEFAULT_NAMESPACE = db.schema`). La coordenada completa
 * funciona siempre, apunte a donde apunte el default.
 *
 * ⚠️ Y hay **DOS defaults distintos**, que conviene no confundir:
 *   · el de **COLOCACIÓN** — dónde nace un dataset al que nadie dio coordenada;
 *   · el de **RESOLUCIÓN** — qué significa un nombre pelado al leer.
 * No tienen por qué coincidir.
 */
export const NAMESPACE_POR_DEFECTO = {
  resolucion: 'main.default',
  /** ⚠️ TRANSITORIO: hoy es un valor global y debe pasar a ser **por workspace**,
   *  como el *workspace default catalog* de Databricks. Vale mientras haya un solo
   *  inquilino con datos; declararlo evita que se fosilice como constante. */
  transitorio: true,
} as const;

export const LIMITES: Array<{ que: string; valor: string; donde: string }> = [
  { que: 'Objetos del Warehouse leídos por principal', valor: '5.000', donde: 'catalog-sql/grammar.ts · TOPE_OBJETOS' },
  { que: 'Filas de una relación inline (`information_schema`)', valor: '20.000', donde: 'catalog-sql/inline-relation.ts · TOPE_FILAS_INLINE' },
  { que: 'Espera máxima de una sentencia', valor: '50 s', donde: 'services/spark-bridge · `wait_timeout_s`' },
  { que: 'Anidamiento de vistas', valor: '12', donde: 'warehouse/query/duck-plan.ts · MAX_VIEW_DEPTH' },
  { que: 'Tamaño del resultado', valor: 'INLINE — sin `EXTERNAL_LINKS`', donde: 'pendiente (B3)' },
];
