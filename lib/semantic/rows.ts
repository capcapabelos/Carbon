// lib/semantic/rows.ts
// ═══════════════════════════════════════════════════════════════════
// Traducción fila-de-PG → contrato del Semantic Context Graph.
// Un solo sitio donde vive el mapeo snake_case ↔ camelCase, y donde se
// absorben las dos concesiones que el esquema hace a SQL:
//   · `term_references` (porque `references` es palabra reservada)
//   · las columnas de proyección planas → el objeto `ProjectionState`
// ═══════════════════════════════════════════════════════════════════
import type {
  AssetBinding, Classification, Glossary, GlossaryTerm, ProjectionState,
  SyncState, Tag, TermReference, TermRelation, TermStatus,
} from './types';

/** Las columnas de proyección que toda tabla proyectable comparte. */
export const PROJECTION_COLUMNS = 'om_id, om_fqn, om_version, sync_state, synced_at, sync_error';

interface ProjectionRow {
  om_id: string | null;
  om_fqn: string | null;
  om_version: number | string | null;
  sync_state: string;
  synced_at: string | null;
  sync_error: string | null;
}

function toProjection(row: ProjectionRow): ProjectionState {
  return {
    omId: row.om_id,
    omFqn: row.om_fqn,
    // `numeric` vuelve como string por el driver — normalizamos a number.
    omVersion: row.om_version == null ? null : Number(row.om_version),
    syncState: row.sync_state as SyncState,
    syncedAt: row.synced_at,
    syncError: row.sync_error,
  };
}

export function toGlossary(row: any, termCount = 0): Glossary {
  return {
    id: row.id,
    name: row.name,
    displayName: row.display_name ?? null,
    description: row.description ?? '',
    // El FQN de un glosario raíz en OM es su propio nombre.
    fqn: row.name,
    mutuallyExclusive: !!row.mutually_exclusive,
    owners: [],
    reviewers: [],
    termCount,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    projection: toProjection(row),
  };
}

export function toTerm(row: any, childCount = 0, bindingCount = 0): GlossaryTerm {
  return {
    id: row.id,
    glossaryId: row.glossary_id,
    parentId: row.parent_id ?? null,
    name: row.name,
    displayName: row.display_name ?? null,
    description: row.description ?? '',
    fqn: row.fqn ?? '',
    synonyms: Array.isArray(row.synonyms) ? row.synonyms : [],
    references: normalizeReferences(row.term_references),
    status: row.status as TermStatus,
    owners: [],
    reviewers: [],
    tags: [],
    extension: (row.extension && typeof row.extension === 'object') ? row.extension : {},
    childCount,
    bindingCount,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    projection: toProjection(row),
  };
}

/** jsonb libre → `TermReference[]`. Se descartan las entradas que no tengan
 *  las dos mitades: una referencia sin endpoint no es navegable. */
export function normalizeReferences(raw: unknown): TermReference[] {
  if (!Array.isArray(raw)) return [];
  const out: TermReference[] = [];
  for (const r of raw) {
    if (r && typeof r === 'object') {
      const name = (r as any).name;
      const endpoint = (r as any).endpoint;
      if (typeof name === 'string' && typeof endpoint === 'string' && name && endpoint) {
        out.push({ name, endpoint });
      }
    }
  }
  return out;
}

export function toRelation(row: any): TermRelation {
  return {
    id: row.id,
    fromTermId: row.from_term_id,
    toTermId: row.to_term_id,
    kind: row.kind,
    description: row.description ?? null,
    createdAt: row.created_at,
  };
}

/** `datasetRef` trae el nombre del dataset y su posición de catálogo, para que
 *  el panel de detalle no tenga que ir a buscarlos al Warehouse. */
export function toBinding(
  row: any,
  datasetRef?: { name?: string | null; catalog?: string | null; schema?: string | null },
): AssetBinding {
  return {
    id: row.id,
    termId: row.term_id,
    datasetId: row.dataset_id,
    columnName: row.column_name ?? null,
    datasetName: datasetRef?.name ?? null,
    catalogName: datasetRef?.catalog ?? null,
    schemaName: datasetRef?.schema ?? null,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    projection: toProjection(row),
  };
}

export function toTag(row: any, classificationName: string): Tag {
  return {
    id: row.id,
    classificationId: row.classification_id,
    name: row.name,
    description: row.description ?? '',
    fqn: `${classificationName}.${row.name}`,
    color: row.color ?? null,
    createdAt: row.created_at,
    projection: toProjection(row),
  };
}

export function toClassification(row: any, tags: Tag[]): Classification {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    fqn: row.name,
    mutuallyExclusive: !!row.mutually_exclusive,
    tags,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    projection: toProjection(row),
  };
}
