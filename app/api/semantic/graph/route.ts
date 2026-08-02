// app/api/semantic/graph/route.ts
// ═══════════════════════════════════════════════════════════════════
// Semantic Context Graph — LECTURA del grafo entero del workspace.
//   GET → SemanticGraph { glossaries, terms, relations, bindings, classifications }
//
// Se sirve entero a propósito: un grafo semántico CURADO es de cientos de
// nodos, no de millones (lo grande es el Warehouse, no su significado).
// Servirlo de una vez evita un protocolo de expansión incremental que hoy no
// aporta nada. Si algún día no cabe, el corte natural es por glosario.
//
// La tenencia la hace cumplir la RLS (workspace_id IN user_workspace_ids()).
// Ver docs/architecture/semantic-context-graph.md §4.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  PROJECTION_COLUMNS, toBinding, toClassification, toGlossary, toRelation, toTag, toTerm,
} from '@/lib/semantic/rows';
import type { SemanticGraph, Tag } from '@/lib/semantic/types';

export async function GET() {
  return withRLSContext(() => handleGET());
}

async function handleGET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const [glossaries, terms, relations, bindings, classifications, tags] = await Promise.all([
    supabaseRLS.from('semantic_glossaries')
      .select(`id, name, display_name, description, mutually_exclusive, created_by, created_at, updated_at, ${PROJECTION_COLUMNS}`)
      .order('name'),
    supabaseRLS.from('semantic_terms')
      .select(`id, glossary_id, parent_id, name, display_name, description, fqn, synonyms, term_references, status, extension, created_by, created_at, updated_at, ${PROJECTION_COLUMNS}`)
      .order('fqn'),
    supabaseRLS.from('semantic_term_relations')
      .select('id, from_term_id, to_term_id, kind, description, created_at'),
    // El join a datasets denormaliza el nombre + la posición de catálogo para
    // que el panel de detalle no tenga que ir al Warehouse por separado.
    supabaseRLS.from('semantic_bindings')
      .select(`id, term_id, dataset_id, column_name, created_by, created_at, ${PROJECTION_COLUMNS}, datasets:dataset_id ( name, schemas:schema_id ( name, catalogs:catalog_id ( name ) ) )`),
    supabaseRLS.from('semantic_classifications')
      .select(`id, name, description, mutually_exclusive, created_at, updated_at, ${PROJECTION_COLUMNS}`)
      .order('name'),
    supabaseRLS.from('semantic_tags')
      .select(`id, classification_id, name, description, color, created_at, ${PROJECTION_COLUMNS}`)
      .order('name'),
  ]);

  const failure = [glossaries, terms, relations, bindings, classifications, tags].find(r => r.error);
  if (failure?.error) {
    return NextResponse.json(
      { error: 'semantic_graph_read_failed', message: failure.error.message },
      { status: 500 },
    );
  }

  const termRows = terms.data ?? [];
  const bindingRows = bindings.data ?? [];

  // Contadores derivados en una pasada — la UI los pinta en cada fila del
  // árbol, y hacerlos en PG costaría dos agregados más por una cifra trivial.
  const childCount = new Map<string, number>();
  for (const t of termRows) {
    if (t.parent_id) childCount.set(t.parent_id, (childCount.get(t.parent_id) ?? 0) + 1);
  }
  const bindingCount = new Map<string, number>();
  for (const b of bindingRows) {
    bindingCount.set(b.term_id, (bindingCount.get(b.term_id) ?? 0) + 1);
  }
  const termsPerGlossary = new Map<string, number>();
  for (const t of termRows) {
    termsPerGlossary.set(t.glossary_id, (termsPerGlossary.get(t.glossary_id) ?? 0) + 1);
  }

  const tagsByClassification = new Map<string, any[]>();
  for (const tg of tags.data ?? []) {
    const list = tagsByClassification.get(tg.classification_id) ?? [];
    list.push(tg);
    tagsByClassification.set(tg.classification_id, list);
  }

  const graph: SemanticGraph = {
    glossaries: (glossaries.data ?? []).map(g => toGlossary(g, termsPerGlossary.get(g.id) ?? 0)),
    terms: termRows.map(t => toTerm(t, childCount.get(t.id) ?? 0, bindingCount.get(t.id) ?? 0)),
    relations: (relations.data ?? []).map(toRelation),
    bindings: bindingRows.map(b => {
      // PostgREST embebe la relación como objeto (FK singular) — pero tipa el
      // campo como objeto O array según cómo infiera la cardinalidad, así que
      // se normaliza aquí en vez de confiar en la forma.
      const ds: any = Array.isArray((b as any).datasets) ? (b as any).datasets[0] : (b as any).datasets;
      const sch: any = Array.isArray(ds?.schemas) ? ds.schemas[0] : ds?.schemas;
      const cat: any = Array.isArray(sch?.catalogs) ? sch.catalogs[0] : sch?.catalogs;
      return toBinding(b, { name: ds?.name ?? null, schema: sch?.name ?? null, catalog: cat?.name ?? null });
    }),
    classifications: (classifications.data ?? []).map(c => {
      const tagList: Tag[] = (tagsByClassification.get(c.id) ?? []).map(tg => toTag(tg, c.name));
      return toClassification(c, tagList);
    }),
  };

  return NextResponse.json(graph);
}
