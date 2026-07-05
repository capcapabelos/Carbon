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
      .select('id, name, comment')
      .eq('workspace_id', workspaceId)
      .order('name', { ascending: true }),
    supabaseRLS
      .from('schemas')
      .select('id, name, comment, catalog_id')
      .eq('workspace_id', workspaceId)
      .order('name', { ascending: true }),
    supabaseRLS
      .from('datasets')
      .select('id, name, display_name, service, status, row_count, column_count, size_bytes, schema_id, file_id, updated_at')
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
  for (const d of datasets) {
    const sid = (d as any).schema_id as string | null;
    if (!sid) continue; // huérfano — se re-adjunta a 'default' más abajo (defensivo)
    const map = (d as any).service === 'media_set' ? volBySchema : dsBySchema;
    const arr = map.get(sid) ?? [];
    arr.push(d);
    map.set(sid, arr);
  }

  const schemasByCatalog = new Map<string, any[]>();
  for (const s of schemas) {
    const node = {
      id: s.id,
      name: s.name,
      comment: (s as any).comment ?? null,
      datasets: dsBySchema.get(s.id) ?? [],
      volumes: volBySchema.get(s.id) ?? [],
    };
    const arr = schemasByCatalog.get((s as any).catalog_id) ?? [];
    arr.push(node);
    schemasByCatalog.set((s as any).catalog_id, arr);
  }

  const tree = catalogs.map((c: any) => ({
    id: c.id,
    name: c.name,
    comment: c.comment ?? null,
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
        ((d as any).service === 'media_set' ? def.volumes : def.datasets).push(d);
      }
    }
  }

  return NextResponse.json({ workspaceId, catalogs: tree, shares });
}
