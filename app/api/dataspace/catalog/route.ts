// app/api/dataspace/catalog/route.ts
// ═══════════════════════════════════════════════════════════════════
// Data Space — el árbol del catálogo (Unity-Catalog style).
//   GET → { projects:[{id,name,datasets:[…]}], orphans:[…], shares:[…] }
// Punteros de Lakekeeper + metadata de PG. Los datasets del workspace
// agrupados por proyecto; "shares" = assets consumidos vía EDC.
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

  const [projectsRes, datasetsRes, sharesRes] = await Promise.all([
    supabaseRLS
      .from('user_projects')
      .select('id, name, created_at')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: true }),
    supabaseRLS
      .from('datasets')
      .select('id, name, display_name, service, status, row_count, column_count, size_bytes, project_id, file_id, updated_at')
      .eq('workspace_id', workspaceId)
      .order('name', { ascending: true }),
    supabaseRLS
      .from('dataspace_transfers')
      .select('id, counterparty, asset_id, state, target_dataset_id, created_at')
      .eq('workspace_id', workspaceId)
      .eq('direction', 'in')
      .order('created_at', { ascending: false }),
  ]);

  const projects = projectsRes.data ?? [];
  const datasets = datasetsRes.data ?? [];
  const shares = sharesRes.data ?? [];

  const byProject = new Map<string, any[]>();
  for (const d of datasets) {
    const key = (d as any).project_id as string;
    if (!key) continue;
    const arr = byProject.get(key) ?? [];
    arr.push(d);
    byProject.set(key, arr);
  }

  const projectIds = new Set(projects.map((p: any) => p.id));
  const tree = projects
    .map((p: any) => ({ id: p.id, name: p.name, datasets: byProject.get(p.id) ?? [] }))
    .filter((p: any) => p.datasets.length > 0);
  const orphans = datasets.filter((d: any) => !d.project_id || !projectIds.has(d.project_id));

  return NextResponse.json({ workspaceId, projects: tree, orphans, shares });
}
