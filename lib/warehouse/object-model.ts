// ═══════════════════════════════════════════════════════════════════
// lib/warehouse/object-model.ts
//
// El modelo de objetos CANÓNICO del Warehouse — congelado (entregable A2 del
// Punto 1). Declara los CINCO átomos del Warehouse como una unión discriminada,
// reutilizando el SSOT del esquema (`ItemSchemaColumn`) y la coordenada de
// addressing (`WarehouseCoordinate`) que ya existen — no los reinventa.
//
//   Catalog › Schema › { Table | View | Volume }
//
// Es la "cintura estrecha" del control-plane hecha tipo: cada building block y
// cada motor razona sobre el Warehouse por estos átomos + el contrato de la
// puerta (`loadItemForConsumption`), nunca por paths de R2 ni por `dataset_rows`.
//
// Definición y deltas de migración: docs/architecture/warehouse-object-model.md.
// Marco: docs/architecture/warehouse-as-narrow-waist.md.
// ═══════════════════════════════════════════════════════════════════

import type { WarehouseCoordinate } from '@/lib/warehouse/qualified-name';
import type { ItemSchemaColumn, DatasetTier } from '@/lib/lakehouse/consumption-contract';

/** Versión del modelo de objetos del Warehouse. Sube al cambiar la forma de un
 *  átomo (añadir/retirar un átomo o un campo canónico). */
export const WAREHOUSE_OBJECT_MODEL_VERSION = 'warehouse-object-model/v1' as const;

/** Los cinco átomos del Warehouse. `catalog`/`schema` son contenedores de
 *  gobierno; `table`/`view`/`volume` son las hojas direccionables. */
export type WarehouseAtom = 'catalog' | 'schema' | 'table' | 'view' | 'volume';

/** La dirección completa de un átomo hoja: `catalog.schema.name`. Extiende la
 *  {@link WarehouseCoordinate} (que es el prefijo `catalog.schema`) con el nombre
 *  de la hoja dentro de su schema. */
export interface WarehouseObjectCoordinate extends WarehouseCoordinate {
  /** El nombre del átomo hoja (table/view/volume) dentro de su schema. */
  name: string;
}

/** Contenedor top por workspace (respaldo: tabla `public.catalogs`). */
export interface CatalogObject {
  atom: 'catalog';
  id: string;
  workspaceId: string;
  name: string;
  slug: string;
}

/** Namespace dentro de un Catalog = namespace Iceberg (respaldo: `public.schemas`). */
export interface SchemaObject {
  atom: 'schema';
  id: string;
  catalogId: string;
  workspaceId: string;
  name: string;
  slug: string;
}

/** Datos tabulares — fila `datasets` con `view_definition IS NULL` + el tridente. */
export interface TableObject {
  atom: 'table';
  /** = datasetId (la clave estable de la facade). */
  id: string;
  coordinate: WarehouseObjectCoordinate;
  /** SSOT del esquema (`datasets.schema`). */
  schema: ItemSchemaColumn[];
  /** Medallion; `null` = untiered/normal. */
  tier: DatasetTier | null;
  /** Namespace físico de la tabla Iceberg. Canónico: `{catalog.slug}.{schema.slug}`. */
  icebergNamespace: string;
}

/** SELECT almacenado — fila `datasets` con `view_definition IS NOT NULL`. Sin respaldo físico. */
export interface ViewObject {
  atom: 'view';
  /** = datasetId. */
  id: string;
  coordinate: WarehouseObjectCoordinate;
  /** El SELECT almacenado (`datasets.view_definition`). */
  viewDefinition: string;
}

/** Datos NO tabulares (ficheros/media) — respaldo: bytes en un prefijo de R2, sin
 *  tabla Iceberg (respaldo objetivo: tabla `public.volumes`, delta D4). */
export interface VolumeObject {
  atom: 'volume';
  id: string;
  coordinate: WarehouseObjectCoordinate;
  /** Prefijo en R2 donde viven los ficheros. */
  storagePrefix: string;
}

/** Un átomo del Warehouse — unión discriminada por `atom`. */
export type WarehouseObject =
  | CatalogObject
  | SchemaObject
  | TableObject
  | ViewObject
  | VolumeObject;

/** Los átomos hoja direccionables (los que tienen coordenada `catalog.schema.name`). */
export type WarehouseLeaf = TableObject | ViewObject | VolumeObject;

// ── Type guards ──────────────────────────────────────────────────────────────
export const isCatalogObject = (o: WarehouseObject): o is CatalogObject => o.atom === 'catalog';
export const isSchemaObject = (o: WarehouseObject): o is SchemaObject => o.atom === 'schema';
export const isTableObject = (o: WarehouseObject): o is TableObject => o.atom === 'table';
export const isViewObject = (o: WarehouseObject): o is ViewObject => o.atom === 'view';
export const isVolumeObject = (o: WarehouseObject): o is VolumeObject => o.atom === 'volume';

/**
 * Clasifica una fila `datasets` en su átomo hoja: una VISTA sii `view_definition`
 * está presente y no vacío; en caso contrario una TABLA. (Un Volume vive en su
 * propia tabla, no en `datasets`.) Ancla en código la invariante de A1 §1.3/§1.4.
 */
export function datasetAtom(row: { view_definition?: string | null }): 'table' | 'view' {
  return row.view_definition != null && row.view_definition !== '' ? 'view' : 'table';
}
