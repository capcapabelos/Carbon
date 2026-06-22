// app/api/schedules/resolve-projects/route.ts
// ═══════════════════════════════════════════════════════════════════
// Resolve a set of build-artifact ids → their owning project.
//
// A schedule's build resources are heterogeneous (dataset ids, project_files
// ids, object_type ids). The canonical id alone doesn't tell us the project,
// so we probe the tables that carry project_id and build an
// artifactId → projectId map, plus the project {id,name} list for display.
//
//   POST { ids: string[] } → { projects: [{id,name}], byArtifact: {id: projectId} }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function POST(request: NextRequest) {
  return withRLSContext(() => handlePOST(request));
}

async function handlePOST(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }
  const ids: string[] = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => typeof x === 'string') : [];
  if (ids.length === 0) return NextResponse.json({ projects: [], byArtifact: {} });

  const byArtifact: Record<string, string> = {};

  // 1. project_files (covers file-backed artifacts: sync, table_export, models,
  //    media_set/unstructured_dataset, datasets pushed from the Projects browser).
  const { data: pf } = await supabaseRLS.from('project_files').select('id, project_id').in('id', ids);
  for (const r of (pf || [])) if (r.project_id) byArtifact[r.id] = r.project_id as string;

  // 2. datasets by id (datasets pushed from the Datasets category use the dataset id).
  let remaining = ids.filter(id => !byArtifact[id]);
  if (remaining.length) {
    const { data: ds } = await supabaseRLS.from('datasets').select('id, project_id').in('id', remaining);
    for (const r of (ds || [])) if ((r as any).project_id) byArtifact[r.id] = (r as any).project_id;
  }

  // 3. object_types by id (object_type triggers) — guarded: the column may not
  //    exist in every deployment (object types can be workspace-level).
  remaining = ids.filter(id => !byArtifact[id]);
  if (remaining.length) {
    try {
      const { data: ot, error } = await supabaseRLS.from('object_types').select('id, project_id').in('id', remaining);
      if (!error) for (const r of (ot || [])) if ((r as any).project_id) byArtifact[r.id] = (r as any).project_id;
    } catch { /* no project_id on object_types — skip */ }
  }

  // Project display names.
  const projectIds = Array.from(new Set(Object.values(byArtifact)));
  const projects: { id: string; name: string }[] = [];
  if (projectIds.length) {
    const { data: projs } = await supabaseRLS.from('user_projects').select('id, name').in('id', projectIds);
    for (const p of (projs || [])) projects.push({ id: p.id, name: p.name });
  }

  return NextResponse.json({ projects, byArtifact });
}
