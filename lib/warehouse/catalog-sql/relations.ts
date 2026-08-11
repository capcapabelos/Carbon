// lib/warehouse/catalog-sql/relations.ts
//
// M3 · F4 · LAS RELACIONES DE METADATA — una sola lectura de Index, y todo lo demás
// se DERIVA de ella.
//
// ⚠️ El pecado que cierra esto es el mismo que M2 erradicó de los parsers: **dos
// piezas que deben coincidir**. Había DOS lecturas de `datasets` contestando a la
// misma pregunta, con distinto tope y distinto orden:
//
//   | | `buildWarehouseCatalog` (resolver `FROM`) | `fetchUserWarehouse` (contestar `SHOW`) |
//   |---|---|---|
//   | tope   | `.limit(500)`      | sin tope explícito |
//   | orden  | `updated_at DESC`  | `name ASC` |
//
// Consecuencia comprobable: **un usuario con más de 500 datasets veía en `SHOW TABLES`
// tablas que `FROM` no resolvía.** No es un bug de una de las dos: es que había dos.
//
// La lección que dejó Unity Catalog en el cotejo (§1 del approach) es exactamente
// ésta — *la metadata es una API RELACIONAL, y el filtrado es propiedad de la
// relación, no de cada handler*. Aquí: **una lectura, N relaciones derivadas**. Ningún
// handler vuelve a consultar `datasets` por su cuenta, así que no pueden divergir.

import supabaseAdmin from '@/lib/db/client';
import { datasetCoordinate, qualifiedName } from '../qualified-name';
import { TOPE_OBJETOS } from './grammar';
import { tipoCanonico } from './types';
import type { PrincipalWarehouse } from './principal';
import { legibilidad, filtroDeTenencia } from './visibility';

export { TOPE_OBJETOS };

// El TOPE vive con la gramática (`grammar.ts`), no aquí: es parte del CONTRATO
// publicado, y el harness que publica la superficie tiene que poder leerlo **sin
// tocar la base de datos**. Este módulo importa Supabase; aquél no puede.

/** Una columna del esquema que guarda Index. */
export interface ColumnaObjeto { name: string; type?: string; nullable?: boolean }

/** Un objeto del Warehouse, tal y como lo conoce Index. La FUENTE de todas las
 *  relaciones y del catálogo de resolución. */
export interface ObjetoWarehouse {
  datasetId: string;
  name: string;
  displayName: string;
  /** Coordenada lógica (`catalog.schema`) derivada por `datasetCoordinate`. */
  catalog: string;
  schemaName: string;
  schemaId: string | null;
  /** El nombre CUALIFICADO como un solo identificador (`main.default.ventas`). */
  qualified: string | null;
  /** Ídem con el `display_name`, cuando difiere del `name`. */
  qualifiedDisplay: string | null;
  tier: string | null;
  rowCount: number | null;
  sizeBytes: number | null;
  service: string | null;
  owner: string | null;
  createdAt: string | null;
  /** Coordenada FÍSICA (namespace Iceberg). */
  namespace: string | null;
  workspaceId: string | null;
  isView: boolean;
  viewDefinition: string | null;
  /** M4 · DEFINER: nombre lógico → dataset_id, atado al CREAR la vista. `null` en las
   *  vistas anteriores a M4 (se resuelven como antes hasta que G3 las ate). */
  viewBindings: Record<string, string> | null;
  viewDialect: string | null;
  viewDefaultNamespace: string[] | null;
  viewVersionId: number | null;
  columns: ColumnaObjeto[];
}

/**
 * LA lectura. Devuelve los objetos del principal ordenados por `updated_at DESC` —
 * el orden importa y es semántico: ante dos objetos con el mismo nombre gana **el más
 * reciente** (fix de 2026-07-10; antes ganaba el más antiguo y un `COUNT` podía
 * resolver a la copia equivocada y devolver 0).
 *
 * ⭐ M5 · N2 · LA TENENCIA ES EL WORKSPACE, no el dueño. Antes filtraba por
 * `created_by`, con dos consecuencias medidas:
 *   ① ese `userId` venía del BODY de la petición y nadie lo contrastaba con la sesión
 *      (`principal.ts` lo cuenta entero) — o sea, no era una frontera;
 *   ② el catálogo era per-usuario mientras Junction valida per-workspace y el índice
 *      único de la BD es `(workspace_id, schema_id, lower(name))`. Tres ámbitos para
 *      la misma pregunta.
 *
 * Delta medido antes de cambiarlo (`scripts/dataspaces/m5-metadata-census.ts`):
 * **0 objetos ganados, 0 perdidos** — 1 workspace, 1 creador. El cambio es correcto
 * hoy y se encarece con cada creador nuevo.
 */
export async function leerWarehouse(principal: PrincipalWarehouse): Promise<ObjetoWarehouse[]> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select(
      'id, name, display_name, schema, schema_id, tier, row_count, size_bytes, service, ' +
      'created_by, created_at, iceberg_namespace, workspace_id, view_definition, ' +
      'view_bindings, view_dialect, view_default_namespace, view_version_id, ' +
      'schemas(name, catalogs(name))',
    )
    .eq(...filtroDeTenencia(principal))
    .order('updated_at', { ascending: false })
    .limit(TOPE_OBJETOS);

  if (error || !data) return [];

  return data.map((ds: any): ObjetoWarehouse => {
    const coord = datasetCoordinate(ds);
    return {
      datasetId: ds.id,
      name: ds.name,
      displayName: ds.display_name || ds.name,
      catalog: coord?.catalog ?? 'main',
      schemaName: coord?.schema ?? 'default',
      schemaId: ds.schema_id ?? null,
      qualified: qualifiedName(ds) ?? null,
      qualifiedDisplay:
        ds.display_name && ds.display_name !== ds.name ? qualifiedName(ds, ds.display_name) ?? null : null,
      tier: ds.tier ?? null,
      rowCount: ds.row_count ?? null,
      sizeBytes: ds.size_bytes ?? null,
      service: ds.service ?? null,
      owner: ds.created_by ?? null,
      createdAt: ds.created_at ?? null,
      namespace: ds.iceberg_namespace ?? null,
      workspaceId: ds.workspace_id ?? null,
      isView: ds.view_definition != null,
      viewDefinition: ds.view_definition ?? null,
      viewBindings: (ds.view_bindings as Record<string, string> | null) ?? null,
      viewDialect: ds.view_dialect ?? null,
      viewDefaultNamespace: (ds.view_default_namespace as string[] | null) ?? null,
      viewVersionId: ds.view_version_id ?? null,
      columns: Array.isArray(ds.schema) ? ds.schema : [],
    };
  });
}

// ── Las relaciones derivadas ─────────────────────────────────────────────────
//
// Puras: entran objetos, salen filas. Se testean sin BD, y —lo que importa— **no
// pueden apuntar a un universo distinto del que resuelve `FROM`**, porque es el mismo
// array.

const porNombre = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** `tables` — las tablas (una vista NO es una tabla). Ordenadas por nombre. */
export function relacionTables(objs: ObjetoWarehouse[]): ObjetoWarehouse[] {
  return objs.filter((o) => !o.isView).sort(porNombre);
}

/** `views` — los objetos-vista. */
export function relacionViews(objs: ObjetoWarehouse[]): ObjetoWarehouse[] {
  return objs.filter((o) => o.isView).sort(porNombre);
}

/** `schemata` — las coordenadas ocupadas, con cuántos objetos hay en cada una. */
export function relacionSchemata(objs: ObjetoWarehouse[]): Array<{ catalog: string; schema: string; num_tables: number }> {
  const vistos = new Map<string, { catalog: string; schema: string; num_tables: number }>();
  for (const o of objs) {
    const clave = `${o.catalog}.${o.schemaName}`;
    const cur = vistos.get(clave) ?? { catalog: o.catalog, schema: o.schemaName, num_tables: 0 };
    cur.num_tables++;
    vistos.set(clave, cur);
  }
  return [...vistos.values()];
}

/** Fila de `information_schema.columns` — el esquema declarado en
 *  `information-schema.ts::INFO_SCHEMA_OUTPUT`. */
export interface FilaColumna {
  table_catalog: string; table_schema: string; table_name: string; column_name: string;
  data_type: string; ordinal_position: number; is_nullable: string; column_default: string | null;
  character_maximum_length: number | null; numeric_precision: number | null; numeric_scale: number | null;
}

/**
 * `columns` — una fila por columna de cada objeto, **completa y sin motor** (M5·N1).
 *
 * `data_type` publica el **vocabulario de Carbon SQL** (nombres Databricks), no el
 * tipo que reportó el sistema origen: `CHARACTER VARYING`, `TEXT` y `STRING` son la
 * misma columna en el lago y ahora se publican igual. La traducción la hace
 * `tipoCanonico`, que deriva del MISMO mapeo que escribió el tipo físico.
 *
 * `numeric_precision` / `numeric_scale` se **derivan** con la regla de Databricks
 * (bits para integrales y flotantes, dígitos para DECIMAL) en vez de preguntárselos
 * al motor — lo que costaba **65,7 s del único lock del motor** por consulta.
 *
 * `character_maximum_length` es **NULL por contrato**: es lo que Databricks
 * documenta (*«Always NULL, reserved for future use»*) y lo que el motor devolvía
 * en el 100 % de las 830 columnas medidas.
 */
export function relacionColumns(objs: ObjetoWarehouse[]): FilaColumna[] {
  const filas: FilaColumna[] = [];
  for (const o of objs) {
    o.columns.forEach((col, i) => {
      const t = tipoCanonico(col.type);
      filas.push({
        table_catalog: o.catalog,
        table_schema: o.schemaName,
        table_name: o.name,
        column_name: col.name,
        data_type: t.tipo,
        ordinal_position: i + 1,
        is_nullable: col.nullable === false ? 'NO' : 'YES',
        column_default: null,
        character_maximum_length: null,
        numeric_precision: t.precision,
        numeric_scale: t.escala,
      });
    });
  }
  return filas;
}

/**
 * `information_schema.<relacion>` → filas con la forma DECLARADA en
 * `RELACIONES[relacion].output`. Es la MISMA lectura que contesta `SHOW`, vista de otra
 * manera: la relación es la sustancia, el comando es azúcar (Snowflake · Unity Catalog).
 *
 * `columns` no está aquí porque necesita un paso más —el enriquecimiento del motor, que
 * corta M5—; lo compone `handlers.ts`.
 */
export function filasDeRelacion(relacion: string, objs: ObjetoWarehouse[]): Array<Record<string, unknown>> {
  switch (relacion) {
    case 'tables':
      // ANSI: las vistas TAMBIÉN salen en `tables`, con `table_type = 'VIEW'`.
      return [...objs].sort(porNombre).map((o) => ({
        table_catalog: o.catalog,
        table_schema: o.schemaName,
        table_name: o.name,
        table_type: o.isView ? 'VIEW' : 'BASE TABLE',
        table_owner: o.owner,
        created: o.createdAt,
        location: o.namespace ?? 'datasets',
        row_count: o.rowCount,
        size_bytes: o.sizeBytes,
        tier: o.tier ?? 'normal',
      }));
    case 'views':
      return relacionViews(objs).map((o) => ({
        table_catalog: o.catalog,
        table_schema: o.schemaName,
        table_name: o.name,
        view_definition: o.viewDefinition,
      }));
    case 'schemata':
      return relacionSchemata(objs).map((s) => ({
        catalog_name: s.catalog,
        schema_name: s.schema,
        num_tables: s.num_tables,
      }));
    default:
      return [];
  }
}

// ── El catálogo de RESOLUCIÓN, derivado de la MISMA lectura ──────────────────

export interface EntradaCatalogo {
  id: string;
  name: string;
  display_name: string;
  schema: ColumnaObjeto[];
  viewSql?: string;
  /** M4 · las ataduras de la vista viajan con ella: el plan de lectura resuelve su
   *  cuerpo con ELLAS, no re-resolviendo nombres contra el catálogo del lector. */
  viewBindings?: Record<string, string> | null;
  iceberg_namespace?: string | null;
  workspace_id?: string | null;
  /** M5 · N3 · **ver ≠ leer**. La entrada está en el catálogo porque el principal la
   *  VE (BROWSE); esto dice si además puede LEERLA (SELECT). `false` ⇒ el plan la
   *  rechaza con su motivo en vez de construirle una FQN que no existe. */
  legible?: boolean;
  /** El motivo, para que el rechazo sea explicable y no un «no existe». */
  motivoNoLegible?: string;
}

export type CatalogoWarehouse = Map<string, EntradaCatalogo>;

/**
 * `nombre tecleado → entrada`. Cada objeto se registra bajo su `name`, su
 * `display_name` si difiere, y su nombre CUALIFICADO (`catalog.schema.tabla`, como UN
 * identificador entrecomillado), todo en minúsculas.
 *
 * ⭐ Que esto DERIVE de `leerWarehouse` es el entregable de F4: lo que `SHOW TABLES`
 * enseña y lo que `FROM` resuelve salen del mismo array, así que no pueden divergir
 * **por construcción**. Antes eran dos consultas con distinto tope.
 */
export function catalogoDesde(objs: ObjetoWarehouse[]): CatalogoWarehouse {
  const catalogo: CatalogoWarehouse = new Map();
  for (const o of objs) {
    // M5 · N3 — la entrada entra SIEMPRE (el principal la ve: BROWSE) y viaja
    // marcada. Excluirla aquí daría «no existe», que es falso y además peor mensaje:
    // el objeto existe, lo que no hay es dato detrás.
    const l = legibilidad(o);
    const entrada: EntradaCatalogo = {
      id: o.datasetId,
      name: o.name,
      display_name: o.displayName,
      schema: o.columns,
      iceberg_namespace: o.namespace,
      workspace_id: o.workspaceId,
      legible: l.legible,
      ...(l.legible ? {} : { motivoNoLegible: l.explicacion }),
      ...(o.viewDefinition ? { viewSql: o.viewDefinition, viewBindings: o.viewBindings } : {}),
    };
    // ── ⭐⭐ NOMBRES DUPLICADOS: la LEGIBILIDAD manda sobre la fecha ──────────
    //
    // Antes ganaba el MÁS RECIENTE a secas, y eso destapó un daño real: el owner
    // tiene DOS datasets llamados `animals` —uno con 5 filas y otro sin materializar
    // (`ns=null`, 0 filas)— y el fantasma, por ser más reciente, se quedaba con el
    // nombre. Resultado: **sus 5 filas eran ilegibles por CUALQUIER nombre**, y
    // escribir la coordenada tampoco rescataba (se colapsa antes de resolver).
    //
    // ⇒ La recencia sólo desempata entre candidatos IGUAL de legibles. Uno legible
    // siempre desplaza a uno que no lo es: entre dos tablas con el mismo nombre, la
    // que tiene datos es la que el usuario quiere decir. Casi siempre, y desde luego
    // más que «la que se tocó última».
    //
    // ⚠️ No sustituye a N·5 (gobernar la coordenada): esto desempata cuando el nombre
    // es ambiguo, no impide que lo sea. Pero convierte un dato inalcanzable en uno
    // alcanzable, que es lo urgente.
    const put = (k: string | null) => {
      if (!k) return;
      const clave = k.toLowerCase();
      const previo = catalogo.get(clave);
      if (!previo) { catalogo.set(clave, entrada); return; }
      if (!previo.legible && entrada.legible) catalogo.set(clave, entrada);
    };
    put(o.name);
    if (o.displayName.toLowerCase() !== o.name.toLowerCase()) put(o.displayName);
    put(o.qualified);
    put(o.qualifiedDisplay);
  }
  return catalogo;
}
