// app/api/dataspace/catalog/route.ts
// ═══════════════════════════════════════════════════════════════════
// Warehouse — el árbol del catálogo (Catalog → Schema → Dataset/Volume).
//   GET → { workspaceId,
//           catalogs:[{ id,name,comment,
//                       schemas:[{ id,name,comment, datasets:[…], volumes:[…] }] }],
//           shares:[…] }
// Lee del modelo nuevo (catalogs/schemas/datasets.schema_id — W0/W1). Los
// media sets (service='media_set') se separan como Volumes. "shares" = assets
// consumidos vía EDC (dataspace_transfers direction='in').
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { warehouseKind } from '@/lib/datasets/warehouse-kind';

export async function GET() {
  return withRLSContext(() => handleGET());
}

async function handleGET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;

  const [catalogsRes, schemasRes, datasetsRes, sharesRes] = await Promise.all([
    supabaseRLS
      .from('catalogs')
      .select('id, name, comment, created_at, created_by')
      .eq('workspace_id', workspaceId)
      .order('name', { ascending: true }),
    supabaseRLS
      .from('schemas')
      .select('id, name, comment, catalog_id, legacy_project_id, created_at, created_by')
      .eq('workspace_id', workspaceId)
      .order('name', { ascending: true }),
    supabaseRLS
      .from('datasets')
      .select('id, name, display_name, service, content_type, status, tier, row_count, column_count, size_bytes, schema_id, file_id, view_definition, updated_at, created_at, created_by, description')
      .eq('workspace_id', workspaceId)
      .order('name', { ascending: true }),
    supabaseRLS
      .from('dataspace_transfers')
      .select('id, counterparty, asset_id, state, target_dataset_id, created_at')
      .eq('workspace_id', workspaceId)
      .eq('direction', 'in')
      .order('created_at', { ascending: false }),
  ]);

  const catalogs = catalogsRes.data ?? [];
  const schemas = schemasRes.data ?? [];
  const datasets = datasetsRes.data ?? [];
  const shares = sharesRes.data ?? [];

  // Split datasets vs volumes (media sets) y agrupa por schema_id.
  const dsBySchema = new Map<string, any[]>();
  const volBySchema = new Map<string, any[]>();
  // Unstructured datasets are their OWN category — file-backed like a media set
  // (a Volume) but a distinct kind, NOT a tabular table. Split them out so the
  // Warehouse can render them apart from both Tables and Volumes.
  const unstructuredBySchema = new Map<string, any[]>();
  // Views are catalog objects (a `datasets` row with `view_definition`); their
  // own bucket, apart from Tables. warehouseKind resolves 'view' first.
  const viewBySchema = new Map<string, any[]>();
  for (const d of datasets) {
    const sid = (d as any).schema_id as string | null;
    if (!sid) continue; // huérfano — se re-adjunta a 'default' más abajo (defensivo)
    // Classify by DATA SHAPE (content_type), not origin service — so a notebook
    // upload / SDK file dataset (content_type='file') lands in Unstructured, not
    // Tables. warehouseKind is the SSOT shared with WarehouseTab.
    const kind = warehouseKind(d as any);
    const map = kind === 'volume' ? volBySchema
      : kind === 'unstructured' ? unstructuredBySchema
      : kind === 'view' ? viewBySchema
      : dsBySchema;
    const arr = map.get(sid) ?? [];
    arr.push(d);
    map.set(sid, arr);
  }

  const schemasByCatalog = new Map<string, any[]>();
  for (const s of schemas) {
    const datasets = dsBySchema.get(s.id) ?? [];
    const volumes = volBySchema.get(s.id) ?? [];
    const unstructuredDatasets = unstructuredBySchema.get(s.id) ?? [];
    const views = viewBySchema.get(s.id) ?? [];
    // Desacople de proyectos: un schema DERIVADO de un proyecto (legacy_project_id)
    // solo se muestra si tiene datos. Los creados a mano (legacy_project_id NULL,
    // incl. 'default') se muestran siempre — así el Warehouse deja de espejar las
    // carpetas de Files sin perder los datos existentes.
    const isProjectDerived = !!(s as any).legacy_project_id;
    if (isProjectDerived && datasets.length === 0 && volumes.length === 0 && unstructuredDatasets.length === 0 && views.length === 0) continue;
    const node = {
      id: s.id,
      name: s.name,
      comment: (s as any).comment ?? null,
      created_at: (s as any).created_at ?? null,
      owner: (s as any).created_by ?? null,
      datasets,
      volumes,
      unstructuredDatasets,
      views,
    };
    const arr = schemasByCatalog.get((s as any).catalog_id) ?? [];
    arr.push(node);
    schemasByCatalog.set((s as any).catalog_id, arr);
  }

  const tree = catalogs.map((c: any) => ({
    id: c.id,
    name: c.name,
    comment: c.comment ?? null,
    created_at: c.created_at ?? null,
    owner: c.created_by ?? null,
    schemas: schemasByCatalog.get(c.id) ?? [],
  }));

  // Defensivo: datasets sin schema_id (p. ej. creados entre W0 y W1) → al
  // schema 'default' del catalog 'main', para no ocultar datos. Con la
  // migración W1 aplicada (trigger + backfill) esto queda vacío.
  const orphans = datasets.filter((d: any) => !d.schema_id);
  if (orphans.length) {
    const main = tree.find((c: any) => c.name === 'main');
    const def = main?.schemas.find((s: any) => s.name === 'default');
    if (def) {
      for (const d of orphans) {
        const kind = warehouseKind(d as any);
        (kind === 'volume' ? def.volumes
          : kind === 'unstructured' ? def.unstructuredDatasets
          : kind === 'view' ? def.views
          : def.datasets).push(d);
      }
    }
  }

  return NextResponse.json({ workspaceId, catalogs: tree, shares });
}
