// lib/warehouse/catalog-sql/view-contract.ts
//
// M4 · El CONTRATO DE UNA VISTA — la forma del Iceberg View Spec, y la regla que ata
// sus referencias.
//
// ⚠️ POR QUÉ EXISTE, medido el 2026-08-01 sobre la única vista del sistema:
//
//   gold_order_risk_episodes  vive en `main.test`  y su cuerpo dice `from bronze_customers`
//   …y hay DOS `bronze_customers`:
//        main.test     99.441 filas   (updated 2026-07-11)  ← a ésta resuelve HOY
//        main.default       30 filas   (updated 2026-07-08)
//
// Resuelve a la primera **porque se actualizó más tarde**. El día que alguien toque la
// otra, la vista pasa a leer 30 filas en vez de 99.441 — y no falla: MIENTE. Es el
// mismo tipo de fallo que M2c encontró en la sustitución por texto, en otro sitio.
//
// El spec lo resuelve con `default-namespace`; los motores, además, con **DEFINER**:
// Trino (`SECURITY DEFINER` por defecto), Databricks (*«views set the authorized user
// to their owner»*) y Postgres resuelven el cuerpo con el contexto de **quien creó la
// vista**, no de quien la consulta. Aquí eso se materializa atando cada referencia a un
// `dataset_id` **en el momento de crearla**.
//
// Este módulo es PURO: no toca la base. Lo usan el `CREATE VIEW` y el backfill, para que
// la regla de atado sea UNA — que es la lección de todo M3.

/** Lo mínimo que este módulo necesita saber de un objeto del Warehouse. */
export interface ObjetoAtable {
  datasetId: string;
  name: string;
  catalog: string;
  schemaName: string;
}

export interface ContratoVista {
  /** Requerido por el spec. Nuestro dialecto de registro. */
  dialect: 'duckdb';
  /** Opcional en el spec. */
  defaultCatalog: string;
  /** Requerido, y es una LISTA de niveles: `main.default` es UNA coordenada. */
  defaultNamespace: string[];
  /** DEFINER: nombre lógico (minúsculas) → `dataset_id`, atado al crear. */
  bindings: Record<string, string>;
  /** Entero, inmutable. Un `CREATE OR REPLACE` incrementa; no machaca. */
  versionId: number;
  /** El slot que el spec reserva para «quién escribió esto». */
  summary: Record<string, unknown>;
  /** M5 · N4 · el esquema de SALIDA del cuerpo, calculado por el motor AL CREAR y
   *  sellado con la versión. `[]` si no se pudo calcular (se marca, no se adivina). */
  schema: ColumnaSalida[];
  /** M5 · N4 · identifica ese esquema. Dos versiones cuyo cuerpo cambia **sin**
   *  cambiar la salida COMPARTEN `schemaId` — que es lo que pide el spec y lo que
   *  distingue «cambió lo que devuelve» de «cambió cómo lo calcula». */
  schemaId: number;
}

/** Una columna del esquema de salida. Misma forma que `datasets.schema`, y con el
 *  `type` OBLIGATORIO: esa columna lo exige, y un tipo ausente que se rellena luego
 *  es un default escondido — el patrón que este pilar acaba de erradicar en N1. */
export interface ColumnaSalida { name: string; type: string; nullable: boolean }

/** Firma de contenido de un esquema — para decidir si DOS versiones devuelven lo
 *  mismo. Nombre y tipo; el orden CUENTA (`SELECT a, b` ≠ `SELECT b, a`). */
export function firmaEsquema(cols: ColumnaSalida[]): string {
  return cols.map((c) => `${c.name}:${(c.type ?? '').toLowerCase()}`).join('|');
}

/**
 * El `schema-id` que le toca a esta versión: **el de la primera versión que
 * introdujo ese mismo esquema**, o el `versionId` actual si es nuevo.
 *
 * Es la semántica del spec —las versiones referencian esquemas, no los poseen— y
 * tiene un uso real: `CREATE OR REPLACE` que sólo cambia el `WHERE` mantiene el
 * `schema-id`, así que un consumidor pineado al esquema **no tiene que revalidarse**.
 */
export function resolverSchemaId(
  esquema: ColumnaSalida[],
  previas: Array<{ schemaId: number | null; schema: ColumnaSalida[] | null }>,
  versionId: number,
): number {
  const firma = firmaEsquema(esquema);
  for (const p of previas) {
    if (p.schemaId != null && p.schema && firmaEsquema(p.schema) === firma) return p.schemaId;
  }
  return versionId;
}

export type Atadura =
  | { estado: 'atada'; ref: string; datasetId: string }
  /** El nombre no existe en el catálogo del DUEÑO. */
  | { estado: 'sin-resolver'; ref: string }
  /** Varios objetos con ese nombre y ninguno en el namespace de la vista. **No se
   *  adivina**: se marca. Adivinar aquí es elegir en silencio entre dos tablas. */
  | { estado: 'ambigua'; ref: string; candidatos: string[] };

/**
 * Ata las referencias de una vista, con una regla en tres pasos y sin adivinar:
 *
 *   ① si hay un objeto con ese nombre **en el namespace de la vista**, ése —
 *      es literalmente lo que significa `default-namespace`;
 *   ② si no, y hay **exactamente uno** en todo el catálogo, ése;
 *   ③ si hay varios y ninguno en su namespace → **AMBIGUA**, se marca.
 *
 * Nunca desempata por fecha, que es lo que hace la resolución por nombre pelado y lo
 * que hace que la misma vista pueda cambiar de significado sin que nadie la toque.
 */
export function atarReferencias(
  refs: string[],
  objs: ObjetoAtable[],
  defaultNamespace: string[],
): Atadura[] {
  const [cat, esq] = defaultNamespace;
  return refs.map((ref): Atadura => {
    // La referencia puede venir cualificada (`main.test.ventas`): el nombre es el
    // último segmento, y los de delante son una coordenada que ya desambigua.
    const partes = ref.split('.');
    const nombre = partes[partes.length - 1].toLowerCase();
    const catRef = partes.length >= 3 ? partes[partes.length - 3].toLowerCase() : null;
    const esqRef = partes.length >= 2 ? partes[partes.length - 2].toLowerCase() : null;

    const candidatos = objs.filter((o) => o.name.toLowerCase() === nombre);
    if (candidatos.length === 0) return { estado: 'sin-resolver', ref };

    // ⓪ La propia referencia trae coordenada → manda ella.
    if (esqRef) {
      const exacto = candidatos.find(
        (o) => o.schemaName.toLowerCase() === esqRef && (!catRef || o.catalog.toLowerCase() === catRef),
      );
      if (exacto) return { estado: 'atada', ref, datasetId: exacto.datasetId };
    }

    // ① El namespace de la vista.
    const enSuNamespace = candidatos.filter(
      (o) => o.catalog.toLowerCase() === (cat ?? '').toLowerCase()
        && o.schemaName.toLowerCase() === (esq ?? '').toLowerCase(),
    );
    if (enSuNamespace.length === 1) return { estado: 'atada', ref, datasetId: enSuNamespace[0].datasetId };
    if (enSuNamespace.length > 1) {
      return { estado: 'ambigua', ref, candidatos: enSuNamespace.map((o) => o.datasetId) };
    }

    // ② Uno solo en todo el catálogo.
    if (candidatos.length === 1) return { estado: 'atada', ref, datasetId: candidatos[0].datasetId };

    // ③ Varios, y ninguno suyo.
    return { estado: 'ambigua', ref, candidatos: candidatos.map((o) => o.datasetId) };
  });
}

/** `{ref: datasetId}` de las atadas. Lo que se persiste en `view_bindings`. */
export function bindingsDe(ataduras: Atadura[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of ataduras) if (a.estado === 'atada') out[a.ref.toLowerCase()] = a.datasetId;
  return out;
}

/** Las que impiden crear (o marcan) la vista, con su motivo legible. */
export function problemasDe(ataduras: Atadura[]): string[] {
  return ataduras.flatMap((a) => {
    if (a.estado === 'sin-resolver') return [`"${a.ref}" no existe en tu Warehouse`];
    if (a.estado === 'ambigua') {
      return [`"${a.ref}" es ambigua: ${a.candidatos.length} objetos con ese nombre y ninguno en el namespace de la vista — cualifícala (esquema.tabla)`];
    }
    return [];
  });
}

/** El contrato completo, listo para persistir. */
export function construirContrato(input: {
  ataduras: Atadura[];
  defaultNamespace: string[];
  versionId: number;
  autor: string;
  motor?: string;
  /** M5 · N4 · lo que el motor dijo que devuelve el cuerpo, preguntado UNA vez al
   *  crear. `[]` = no se pudo calcular; se marca en el `summary`, no se inventa. */
  esquemaSalida?: ColumnaSalida[];
  /** Las versiones anteriores, para compartir `schemaId` cuando la salida no cambia. */
  esquemasPrevios?: Array<{ schemaId: number | null; schema: ColumnaSalida[] | null }>;
}): ContratoVista {
  const esquema = input.esquemaSalida ?? [];
  return {
    dialect: 'duckdb',
    defaultCatalog: input.defaultNamespace[0] ?? 'main',
    defaultNamespace: input.defaultNamespace,
    bindings: bindingsDe(input.ataduras),
    versionId: input.versionId,
    schema: esquema,
    schemaId: resolverSchemaId(esquema, input.esquemasPrevios ?? [], input.versionId),
    // El spec reserva `summary` para `engine-name`/`engine-version`; se usa para lo
    // que es: quién escribió esta versión y con qué.
    summary: {
      'engine-name': input.motor ?? 'duckdb',
      autor: input.autor,
      // Si el motor no pudo decir qué devuelve el cuerpo, la versión lo DICE. Una
      // vista sin esquema de salida no es un fallo silencioso: es un hecho anotado.
      ...(esquema.length === 0 ? { 'schema-sin-calcular': true } : {}),
    },
  };
}
