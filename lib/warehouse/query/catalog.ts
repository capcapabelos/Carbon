// lib/warehouse/query/catalog.ts
//
// EL resolutor de nombres del Warehouse: nombre lógico tecleado por el usuario →
// entrada del catálogo (id, schema, coordenada física, cuerpo de vista).
//
// Vivía inline en `app/api/sql-editor/execute/route.ts` (F4a lo extrajo). Resolver
// identidad lógica es trabajo del CATÁLOGO, no de una superficie: en cuanto
// `runQuery` (Junction) tiene que construir su `CatalogBinding`, la superficie deja
// de poder ser la dueña del resolutor — si no, cada superficie resolvería nombres a
// su manera y la puerta gobernaría sobre coordenadas que no controla.
//
// TENENCIA: el scope es POR USUARIO (`created_by`), heredado del SQL Editor. NO es
// por workspace — ese desajuste (catálogo per-usuario vs JWT per-workspace en
// duck-server) es justo lo que `runQuery` cierra rechazando queries que cruzan
// workspaces. Ver docs/architecture/junction-f4-sql-editor.md §2.2.

import supabaseAdmin from '@/lib/db/client';
import { qualifiedName } from '../qualified-name';

export interface DatasetCatalogEntry {
  id: string;
  name: string;
  display_name: string;
  schema: Array<{ name: string; type: string; nullable?: boolean }>;
  /** Presente sii la entrada es una VISTA (objeto del catálogo) — su SELECT
   *  almacenada. El motor la expande a una CTE en vez de hidratar filas. */
  viewSql?: string;
  /** Coordenada física para pre-cualificar hacia el motor. */
  iceberg_namespace?: string | null;
  workspace_id?: string | null;
}

export type WarehouseCatalog = Map<string, DatasetCatalogEntry>;

/**
 * Construye el catálogo virtual de un usuario: `nombre → entrada`.
 *
 * Registra CADA dataset bajo varias claves (todas en minúsculas): su `name`, su
 * `display_name` si difiere, y su nombre CUALIFICADO `catalog.schema.tabla` —
 * escrito como UN identificador entrecomillado (`FROM "main.default.a"`), de modo
 * que resuelve por la misma maquinaria que un nombre pelado pero desambiguando por
 * schema.
 */
export async function buildWarehouseCatalog(userId: string): Promise<WarehouseCatalog> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, display_name, schema, schema_id, iceberg_namespace, workspace_id, view_definition, schemas(name, catalogs(name))')
    .eq('created_by', userId)
    .order('updated_at', { ascending: false })
    .limit(500);

  if (error || !data) return new Map();

  const catalog: WarehouseCatalog = new Map();
  for (const ds of data) {
    const entry: DatasetCatalogEntry = {
      id: ds.id,
      name: ds.name,
      display_name: ds.display_name || ds.name,
      schema: (ds.schema || []) as any[],
      iceberg_namespace: (ds as any).iceberg_namespace ?? null,
      workspace_id: (ds as any).workspace_id ?? null,
      ...(ds.view_definition ? { viewSql: ds.view_definition as string } : {}),
    };
    // Nombres DUPLICADOS (dos datasets con el mismo nombre — p.ej. la copia real
    // + una de test/canary): gana el MÁS RECIENTE. Iteramos por updated_at DESC y
    // NO sobreescribimos una clave ya puesta. (Antes el ÚLTIMO `set` — el más
    // ANTIGUO — ganaba, resolviendo a la copia equivocada → COUNT=0 sobre una
    // tabla con datos. Fix 2026-07-10.)
    const put = (k: string) => {
      const key = k.toLowerCase();
      if (!catalog.has(key)) catalog.set(key, entry);
    };
    put(ds.name);
    if (ds.display_name && ds.display_name.toLowerCase() !== ds.name.toLowerCase()) {
      put(ds.display_name);
    }
    const qn = qualifiedName(ds as any);
    if (qn) {
      put(qn);
      const qnDisplay = ds.display_name && ds.display_name !== ds.name
        ? qualifiedName(ds as any, ds.display_name)
        : null;
      if (qnDisplay) put(qnDisplay);
    }
  }
  return catalog;
}

/** Quita las comillas dobles de un identificador SQL (`"a"` → `a`). */
function unquoteIdent(s: string): string {
  const t = s.trim();
  return t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).replace(/""/g, '"') : t;
}

/**
 * Resuelve una referencia tecleada → entrada del catálogo. Prueba la clave exacta
 * (nombre pelado o `catalog.schema.tabla`, ambos en minúsculas) y cae al SEGMENTO
 * de tabla pelado — así una FQN estilo Databricks cuyo catálogo/schema no coincidan
 * con la coordenada real de Carbon (p.ej. `workspace.public.ventas`) sigue
 * resolviendo.
 */
export function resolveCatalogRef(catalog: WarehouseCatalog, ref: string): DatasetCatalogEntry | null {
  let entry = catalog.get(ref.toLowerCase());
  if (!entry) {
    const bare = ref.split('.').map(unquoteIdent).filter(Boolean).pop();
    if (bare) entry = catalog.get(bare.toLowerCase());
  }
  return entry ?? null;
}
