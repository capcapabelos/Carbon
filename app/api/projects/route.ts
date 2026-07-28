// app/api/projects/route.ts — v2.0 (workspace migration)
/**
 * Projects API — Full Compass filesystem CRUD
 *
 * v2.0: Clerk Organizations + RLS (post user_projects migration 20260427/28)
 *   - `user_projects.workspace_id` is NOT NULL; `user_id` renamed to `created_by`.
 *   - `user_projects`, `project_files`, `datasets`, `object_types`, `objects`,
 *     `link_types`, `object_links`, `dataset_rows`, `dataset_transactions` are
 *     all RLS-enforced. Reads/writes go through `supabaseRLS`.
 *   - `requirePermission('view' | 'write')` replaces `?userId=` threading.
 *   - Redundant `.eq('user_id', …)` / `.eq('created_by', …)` filters dropped —
 *     tenancy is enforced at the DB layer.
 *   - `supabaseAdmin` is no longer used here (no cross-tenant ops required).
 *
 * GET  /api/projects                                               → list all projects
 * GET  /api/projects?projectId=Y                                   → project + root files
 * GET  /api/projects?projectId=Y&parentId=Z                        → files in folder
 * GET  /api/projects?projectId=Y&filter=trashed                    → trashed files
 * GET  /api/projects?projectId=Y&filter=pinned                     → pinned files
 * GET  /api/projects?projectId=Y&filter=autosaved                  → autosaved files
 * GET  /api/projects?projectId=Y&filter=file_ref                   → file references
 * GET  /api/projects?projectId=Y&filter=ext_ref                    → external references
 * GET  /api/projects?scope=my_files                                → all files in workspace
 * GET  /api/projects?scope=training_runs                           → all training runs
 * GET  /api/projects?scope=favorite_location                       → workspace favorite folder (default save location)
 * POST /api/projects                                               → create project or file
 * PUT  /api/projects                                               → update project or file
 * DELETE /api/projects?id=Y&type=project|file                      → soft delete (trash)
 * DELETE /api/projects?id=Y&type=file&permanent=true               → permanent delete
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  syncDashboardSchemaDependencies,
  dropDashboardSchemaDependencies,
} from '@/lib/datasets/dashboardDependencies';
import { KEEP_NON_INTERMEDIATE_FILES_OR } from '@/lib/datasets/intermediate';

// ── Enrich object_type / object files with icon & color from object_types ──
async function enrichObjectFiles(files: any[]) {
  const needsEnrich = files.filter(
    (f: any) => (f.type === 'object_type' || f.type === 'object') && !f.metadata?.icon
  );
  if (needsEnrich.length === 0) return;
  const otIds = [...new Set(needsEnrich.map((f: any) =>
    f.source_id || f.metadata?.objectTypeId || f.metadata?.object_type_id
  ).filter(Boolean))];
  if (otIds.length === 0) return;
  const { data: otRows } = await supabaseRLS
    .from('object_types').select('id, icon, color').in('id', otIds);
  if (!otRows || otRows.length === 0) return;
  const otMap = new Map(otRows.map((r: any) => [r.id, r]));
  for (const f of needsEnrich) {
    const otId = f.type === 'object_type'
      ? (f.source_id || f.metadata?.objectTypeId)
      : (f.metadata?.objectTypeId || f.metadata?.object_type_id);
    const ot = otMap.get(otId);
    if (ot) {
      f.metadata = { ...(f.metadata || {}), icon: ot.icon || 'cube', color: ot.color || '#2d72d2' };
    }
  }
}

// ── Resolve a source's Warehouse destination coordinate ──
// Given a credential, returns the catalog/schema its synced datasets land in:
// the credential's `metadata.warehouse_destination`, or the workspace's
// canonical `main.default`. Names are resolved (not just ids) so callers can
// render the fully-qualified route `catalog.schema[.table]` — the Warehouse
// identity that replaces the legacy project/files folder path in sync UIs.
async function resolveWarehouseDestination(credentialId: string): Promise<{
  schemaId: string | null;
  schemaName: string | null;
  catalogName: string | null;
}> {
  const { data: cred } = await supabaseRLS
    .from('user_credentials')
    .select('workspace_id, metadata')
    .eq('id', credentialId)
    .maybeSingle();
  if (!cred) return { schemaId: null, schemaName: null, catalogName: null };

  const wsId = (cred as any).workspace_id as string | null;
  const dest = (cred as any).metadata?.warehouse_destination ?? null;
  let schemaId: string | null = dest?.schemaId ?? null;
  let schemaName: string | null = dest?.schemaName ?? null;
  let catalogName: string | null = dest?.catalogName ?? null;

  // No explicit destination → the workspace's canonical main.default coordinate.
  if (!schemaId && wsId) {
    const { data: mainCat } = await supabaseRLS
      .from('catalogs').select('id, name').eq('workspace_id', wsId).eq('name', 'main').maybeSingle();
    if (mainCat?.id) {
      catalogName = catalogName ?? (mainCat.name as string) ?? 'main';
      const { data: defSchema } = await supabaseRLS
        .from('schemas').select('id, name').eq('catalog_id', mainCat.id as string).eq('name', 'default').maybeSingle();
      schemaId = (defSchema?.id as string) ?? null;
      schemaName = (defSchema?.name as string) ?? schemaName;
    }
  }

  // Backfill any missing names from the resolved schemaId (explicit two-step
  // lookup — no PostgREST embed, so it's robust to relationship naming).
  if (schemaId && (!schemaName || !catalogName)) {
    const { data: s } = await supabaseRLS
      .from('schemas').select('name, catalog_id').eq('id', schemaId).maybeSingle();
    schemaName = schemaName ?? ((s?.name as string) ?? null);
    if (!catalogName && s?.catalog_id) {
      const { data: cat } = await supabaseRLS
        .from('catalogs').select('name').eq('id', s.catalog_id as string).maybeSingle();
      catalogName = (cat?.name as string) ?? null;
    }
  }

  return { schemaId, schemaName, catalogName };
}

async function enrichLinkTypeFiles(files: any[]) {
  const linkFiles = files.filter((f: any) => f.type === 'link_type' && f.source_id && !f.name?.includes('→'));
  if (linkFiles.length === 0) return;
  const ltIds = [...new Set(linkFiles.map((f: any) => f.source_id).filter(Boolean))];
  if (ltIds.length === 0) return;
  const { data: ltRows } = await supabaseRLS
    .from('link_types')
    .select('id, source_type_id, target_type_id, source_type:object_types!link_types_source_type_id_fkey(name), target_type:object_types!link_types_target_type_id_fkey(name)')
    .in('id', ltIds);
  if (!ltRows || ltRows.length === 0) return;
  const ltMap = new Map(ltRows.map((r: any) => [r.id, r]));
  for (const f of linkFiles) {
    const lt = ltMap.get(f.source_id);
    if (lt) {
      const srcName = (lt.source_type as any)?.name || 'Source';
      const tgtName = (lt.target_type as any)?.name || 'Target';
      f.name = `${srcName} → ${tgtName}`;
    }
  }
}

// ============================================================================
// GET
// ============================================================================

export async function GET(request: NextRequest) {
  return withRLSContext(() => handleGET(request));
}

async function handleGET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  const sp = request.nextUrl.searchParams;
  const projectId = sp.get('projectId');
  const parentId = sp.get('parentId');
  const filter = sp.get('filter'); // trashed | pinned | autosaved | file_ref | ext_ref
  const scope = sp.get('scope');   // my_files | shared | training_runs
  // Browse surfaces hide intermediate (utilitarian pipeline-operation)
  // datasets; canvas source-reuse pickers pass ?includeIntermediates=true
  // to see them. By-id / breadcrumb (?allFiles=true) resolution is never
  // filtered — a hidden row must still resolve when opened directly.
  const includeIntermediates = sp.get('includeIntermediates') === 'true';

  // ── Scope: file_path — build the breadcrumb /space/project/folder/.../file.name ──
  // Walks project_files.parent_id from a fileId up to the root, then prepends
  // the project name + space. Used by the dataset selection panel in the graph
  // editor sidebar (and reusable for any other "show me where this lives" UI).
  if (scope === 'file_path') {
    const fileId = sp.get('fileId');
    if (!fileId) return NextResponse.json({ error: 'fileId required' }, { status: 400 });

    // Walk up parent_id, collecting names. Cap at 16 levels for safety.
    // Also captures the leaf file's parent_id — used by deep-link navigation
    // to open the folder containing the file in Project & Files.
    const segments: string[] = [];
    // Ancestor folders (root → immediate parent), each with its id so a
    // breadcrumb can deep-link into Project & Files. Excludes the leaf file
    // itself (the first hop); `segments` still carries every name incl. leaf.
    const ancestors: { id: string; name: string }[] = [];
    let currentId: string | null = fileId;
    let projectId: string | null = null;
    let parentFolderId: string | null = null;
    let isFirstHop = true;
    for (let depth = 0; depth < 16 && currentId; depth++) {
      const result: { data: { id: string; name: string; parent_id: string | null; project_id: string | null } | null; error: any } = await supabaseRLS
        .from('project_files')
        .select('id, name, parent_id, project_id')
        .eq('id', currentId)
        .single();
      if (result.error || !result.data) break;
      segments.unshift(result.data.name);
      if (!isFirstHop) ancestors.unshift({ id: result.data.id, name: result.data.name });
      projectId = result.data.project_id || projectId;
      if (isFirstHop) {
        parentFolderId = result.data.parent_id || null;
        isFirstHop = false;
      }
      currentId = result.data.parent_id || null;
    }

    let projectName: string | null = null;
    let space: string | null = null;
    if (projectId) {
      const { data: proj } = await supabaseRLS
        .from('user_projects')
        .select('name, space')
        .eq('id', projectId)
        .single();
      projectName = proj?.name || null;
      space = proj?.space || null;
    }

    const pathParts = [space, projectName, ...segments].filter((s): s is string => Boolean(s));
    const path = pathParts.length > 0 ? `/${pathParts.join('/')}` : null;

    return NextResponse.json({ path, space, projectName, segments, ancestors, projectId, parentFolderId });
  }

  // ── Scope: favorite_location — the workspace's default save folder ──
  // Returns the favorite folder as a LocationSelection so every save/create
  // dialog can pre-select it (the user can still Browse to override). The
  // favorite is the oldest pinned folder in the workspace (created_at asc) —
  // i.e. the one auto-favorited on first folder creation. RLS scopes the
  // query to the workspace, so no projectId is needed. { favorite: null }
  // when the workspace has no pinned folder yet.
  if (scope === 'favorite_location') {
    const { data: fav, error: favErr } = await supabaseRLS
      .from('project_files')
      .select('id, name, parent_id, project_id')
      .eq('type', 'folder')
      .eq('pinned', true)
      .eq('trash_status', 'active')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (favErr || !fav) return NextResponse.json({ favorite: null });

    const { data: proj } = await supabaseRLS
      .from('user_projects')
      .select('name')
      .eq('id', fav.project_id)
      .maybeSingle();
    if (!proj) return NextResponse.json({ favorite: null });

    const segments: string[] = [fav.name];
    let cursor: string | null = fav.parent_id;
    for (let depth = 0; depth < 16 && cursor; depth++) {
      const { data: p, error: pErr } = await supabaseRLS
        .from('project_files')
        .select('name, parent_id')
        .eq('id', cursor)
        .maybeSingle();
      if (pErr || !p) break;
      segments.unshift(p.name);
      cursor = p.parent_id || null;
    }

    return NextResponse.json({
      favorite: {
        projectId: fav.project_id,
        projectName: proj.name,
        folderId: fav.id,
        folderPath: `/${[proj.name, ...segments].join('/')}`,
      },
    });
  }

  // ── Scope: source_by_credential — find the single `source` file for a credential ──
  // Used by SyncPanel/SourceDetailView to determine the default output folder
  // (the source's own location in project & files) when creating new syncs.
  // Returns { source: ProjectFile | null }. One credential = at most one source file.
  if (scope === 'source_by_credential') {
    const credentialId = sp.get('credentialId');
    if (!credentialId) {
      return NextResponse.json({ error: 'credentialId required' }, { status: 400 });
    }
    const { data, error } = await supabaseRLS
      .from('project_files')
      .select('*')
      .eq('type', 'source')
      .eq('source_id', credentialId)
      .eq('trash_status', 'active')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error('[Projects API] source_by_credential error:', error);
      return NextResponse.json({ source: null });
    }
    // Warehouse destination coordinate (catalog.schema) this source's synced
    // datasets land in — surfaced so the sync UI can show the Warehouse route
    // instead of the legacy project/files folder path.
    const warehouseDestination = await resolveWarehouseDestination(credentialId);
    return NextResponse.json({ source: data || null, warehouseDestination });
  }

  // ── Scope: file_by_source — find the project_files mirror row for any
  //                              entity whose canonical id lives in another
  //                              table (action_types, object_types, etc.) ──
  // Caller passes sourceId + type; we return the single mirror file (if any),
  // so the caller can feed its id into `file_path` to render Location rows.
  if (scope === 'file_by_source') {
    const sourceId = sp.get('sourceId');
    const type = sp.get('type');
    if (!sourceId) {
      return NextResponse.json({ error: 'sourceId required' }, { status: 400 });
    }
    let q = supabaseRLS
      .from('project_files')
      .select('*')
      .eq('source_id', sourceId)
      .eq('trash_status', 'active')
      .order('created_at', { ascending: true })
      .limit(1);
    if (type) q = q.eq('type', type);
    const { data, error } = await q.maybeSingle();
    if (error) {
      console.error('[Projects API] file_by_source error:', error);
      return NextResponse.json({ file: null });
    }
    return NextResponse.json({ file: data || null });
  }

  // ── Scope: files_by_type — list every active project_files row of a given
  //    type across the workspace (RLS-scoped). Used by the Model Manager
  //    Shared properties section to enumerate shared_property artifacts. ──
  if (scope === 'files_by_type') {
    const type = sp.get('type');
    if (!type) return NextResponse.json({ error: 'type required' }, { status: 400 });
    let q = supabaseRLS
      .from('project_files')
      .select('id, name, type, metadata, project_id, parent_id, created_at')
      .eq('type', type)
      .eq('trash_status', 'active')
      .order('created_at', { ascending: false });
    if (type === 'dataset' && !includeIntermediates) {
      q = q.or(KEEP_NON_INTERMEDIATE_FILES_OR);
    }
    const { data, error } = await q;
    if (error) {
      console.error('[Projects API] files_by_type error:', error);
      return NextResponse.json({ files: [] });
    }
    return NextResponse.json({ files: data || [] });
  }

  // ── Scope: trashed_source_credentials — list credential ids whose
  //                                           source file is in trash ──
  // Used by IntegracionesClient/SourcesList to show a "trashed" badge
  // next to sources whose filesystem entry has been soft-deleted but
  // whose credential is still alive. Returns { credentialIds: string[] }.
  if (scope === 'trashed_source_credentials') {
    const { data, error } = await supabaseRLS
      .from('project_files')
      .select('source_id')
      .eq('type', 'source')
      .eq('trash_status', 'trashed')
      .not('source_id', 'is', null);

    if (error) {
      console.error('[Projects API] trashed_source_credentials error:', error);
      return NextResponse.json({ credentialIds: [] });
    }
    const credentialIds = Array.from(
      new Set((data ?? []).map(r => r.source_id).filter(Boolean) as string[])
    );
    return NextResponse.json({ credentialIds });
  }

  // ── Scope: sync_counts — count of `sync` files grouped by credential ──
  // Used by IntegracionesClient/SourcesList to show "X syncs" per source
  // without having to issue one request per credential. Single round trip.
  // Returns { counts: { [credentialId]: number } }.
  if (scope === 'sync_counts') {
    const { data, error } = await supabaseRLS
      .from('project_files')
      .select('source_id')
      .eq('type', 'sync')
      .eq('trash_status', 'active')
      .not('source_id', 'is', null);

    if (error) {
      console.error('[Projects API] sync_counts error:', error);
      return NextResponse.json({ counts: {} });
    }
    const counts: Record<string, number> = {};
    for (const row of data || []) {
      const cid = (row as { source_id: string | null }).source_id;
      if (cid) counts[cid] = (counts[cid] || 0) + 1;
    }
    return NextResponse.json({ counts });
  }

  // ── Scope: syncs_by_credential — list all `sync` files for a credential ──
  // Used by SourceDetailView to render the list of existing syncs of a source.
  // Returns { syncs: ProjectFile[] }. N syncs per credential.
  if (scope === 'syncs_by_credential') {
    const credentialId = sp.get('credentialId');
    if (!credentialId) {
      return NextResponse.json({ error: 'credentialId required' }, { status: 400 });
    }
    const { data, error } = await supabaseRLS
      .from('project_files')
      .select('*, user_projects!inner(name, space)')
      .eq('type', 'sync')
      .eq('source_id', credentialId)
      .eq('trash_status', 'active')
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[Projects API] syncs_by_credential error:', error);
      return NextResponse.json({ syncs: [] });
    }
    return NextResponse.json({ syncs: data || [] });
  }

  // ── Scope: files_by_ids — bulk lookup of project_files rows by id list ──
  // Used by GraphEditor.expandArtifact to hydrate metadata for candidate
  // artifacts during expansion (training_run, trained_model, notebook, sync,
  // etc.). Idempotent, scoped by RLS. Returns { files: [] }.
  if (scope === 'files_by_ids') {
    const idsParam = sp.get('ids') || '';
    const ids = idsParam.split(',').map(s => s.trim()).filter(Boolean);
    if (ids.length === 0) {
      return NextResponse.json({ files: [] });
    }
    // Hard cap to keep query bounded — callers should batch if they need more.
    const safeIds = ids.slice(0, 500);
    const { data, error } = await supabaseRLS
      .from('project_files')
      .select('id, name, type, project_id, parent_id, source_id, url, metadata, pinned, created_at, updated_at')
      .in('id', safeIds)
      .eq('trash_status', 'active');

    if (error) {
      console.error('[Projects API] files_by_ids error:', error);
      return NextResponse.json({ files: [] });
    }
    return NextResponse.json({ files: data || [] });
  }

  // ── Scope: source_schema_datasets — coordinate-aware "already synced" guard ──
  // Given a source's credential, returns the source-fed dataset NAMES present in
  // that source's TARGET Warehouse schema (its warehouse_destination, or
  // main.default), each tagged `mine` (this credential) vs a collision (another
  // source already owns that catalog.schema.name). ExploreSource/SyncPanel use it
  // to grey out already-synced tables (mine) and warn on cross-source collisions.
  // Returns { schemaName, catalogName, datasets: [{ name, mine }] }.
  if (scope === 'source_schema_datasets') {
    const credentialId = sp.get('credentialId');
    if (!credentialId) {
      return NextResponse.json({ error: 'credentialId required' }, { status: 400 });
    }
    const { schemaId, schemaName, catalogName } = await resolveWarehouseDestination(credentialId);
    if (!schemaId) return NextResponse.json({ schemaName, catalogName, datasets: [] });

    // Source-fed datasets (credential_id NOT NULL) at that coordinate.
    const { data: rows, error: dsErr } = await supabaseRLS
      .from('datasets')
      .select('name, credential_id')
      .eq('schema_id', schemaId)
      .not('credential_id', 'is', null);
    if (dsErr) {
      console.error('[Projects API] source_schema_datasets error:', dsErr.message);
      return NextResponse.json({ schemaName, catalogName, datasets: [] });
    }
    const datasets = (rows ?? []).map((r: any) => ({
      name: r.name as string,
      mine: r.credential_id === credentialId,
    }));
    return NextResponse.json({ schemaName, catalogName, datasets });
  }

  // ── Scope: training_runs — all training runs across projects ──
  if (scope === 'training_runs') {
    const statusFilter = sp.get('status'); // queued | training | ready | failed

    let query = supabaseRLS
      .from('project_files')
      .select('*, user_projects!inner(name, space)')
      .eq('trash_status', 'active')
      .eq('type', 'training_run')
      .order('updated_at', { ascending: false });

    // Optionally filter by status in metadata
    // Note: Supabase supports jsonb filtering with ->>'key'
    if (statusFilter) {
      query = query.filter('metadata->>status', 'eq', statusFilter);
    }

    const { data, error } = await query.limit(100);

    if (error) {
      console.error('[Projects API] training_runs error:', error);
      return NextResponse.json({ runs: [] });
    }
    return NextResponse.json({ runs: data || [] });
  }

  // ── Scope: "graphs" — all twin graphs (project_files of type 'graph') ──
  // Used by the Twin home view to list every graph in the workspace across
  // projects. The 'graph' type is reserved for Twin items as of the
  // paradigm shift; the legacy NodeTab editor's graphs share the type
  // for now (no migration), but this scope returns them all the same
  // and the home view treats every row as a Twin graph.
  if (scope === 'graphs') {
    // Embed the satellite `graphs` row (1:0..1 via the UNIQUE FK
    // graphs.file_id → project_files.id) so the home view gets the
    // canvas state + the "real" updated_at in a single round trip.
    //   • state → drives the {x nodes, x edges} meta line
    //   • updated_at → "real" last-edited (graphs.updated_at fires on
    //     every PATCH; project_files.updated_at only moves when the
    //     workspace tree mutates the file row)
    // PostgREST returns the embed as an array of length 0 or 1 — the
    // client picks [0] when present.
    //
    // Note: pulling the full `state` blob in a list query is fine
    // while graphs are sketching-scale. When graphs grow, denormalise
    // node/edge counts into columns on the graphs table and select
    // those instead.
    const { data, error } = await supabaseRLS
      .from('project_files')
      .select(
        'id, name, type, project_id, parent_id, source_id, metadata, created_at, updated_at, graphs(state, updated_at)',
      )
      .eq('type', 'graph')
      .eq('trash_status', 'active')
      .order('updated_at', { ascending: false })
      .limit(200);

    if (error) {
      console.error('[Projects API] graphs scope error:', error);
      return NextResponse.json({ graphs: [] });
    }
    return NextResponse.json({ graphs: data || [] });
  }

  // ── Scope: "Your files" — all files in the workspace across projects ──
  if (scope === 'my_files') {
    let q = supabaseRLS
      .from('project_files')
      .select('*, user_projects!inner(name, space)')
      .eq('trash_status', 'active')
      .order('updated_at', { ascending: false })
      .limit(100);
    if (!includeIntermediates) q = q.or(KEEP_NON_INTERMEDIATE_FILES_OR);
    const { data, error } = await q;

    if (error) {
      console.error('[Projects API] my_files error:', error);
      return NextResponse.json({ files: [] });
    }
    if (data && data.length > 0) await enrichObjectFiles(data); await enrichLinkTypeFiles(data);
    return NextResponse.json({ files: data || [] });
  }

  // ── Scope: Global search — search ALL items (projects, files, folders, datasets) ──
  if (scope === 'search') {
    const q = sp.get('q') || '';
    const searchResults: any[] = [];

    if (!q.trim()) {
      // Empty query → return recent items across all types
      const { data: recentProjects } = await supabaseRLS
        .from('user_projects')
        .select('id, name, description, space, updated_at')
        .eq('trash_status', 'active')
        .order('updated_at', { ascending: false })
        .limit(5);

      let recentFilesQuery = supabaseRLS
        .from('project_files')
        .select('id, name, type, parent_id, project_id, source_id, metadata, updated_at, user_projects!inner(name, space)')
        .eq('trash_status', 'active')
        .order('updated_at', { ascending: false })
        .limit(15);
      if (!includeIntermediates) recentFilesQuery = recentFilesQuery.or(KEEP_NON_INTERMEDIATE_FILES_OR);
      const { data: recentFiles } = await recentFilesQuery;

      if (recentFiles && recentFiles.length > 0) {
        await enrichObjectFiles(recentFiles);
        await enrichLinkTypeFiles(recentFiles);
      }

      for (const f of (recentFiles || [])) {
        const proj = (f as any).user_projects;
        searchResults.push({
          id: f.id, name: f.name, type: f.type,
          projectId: f.project_id,
          parentId: f.parent_id || null,
          sourceId: (f as any).source_id || null,
          metadata: (f as any).metadata || null,
          path: `/${proj?.space || 'Default'}/${proj?.name || 'Project'}`,
          updatedAt: f.updated_at,
        });
      }

      for (const p of (recentProjects || [])) {
        searchResults.push({
          id: p.id, name: p.name, type: 'project',
          path: `/${p.space}`, updatedAt: p.updated_at,
        });
      }

      searchResults.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      return NextResponse.json({ results: searchResults.slice(0, 15) });
    }

    // Query provided → search by name
    const searchTerm = `%${q.trim()}%`;

    // Hide intermediate datasets from name search too (built ahead of the
    // Promise.all so the optional .or() can branch on the opt-out).
    let matchedFilesQuery = supabaseRLS
      .from('project_files')
      .select('id, name, type, parent_id, project_id, source_id, metadata, updated_at, user_projects!inner(name, space)')
      .eq('trash_status', 'active')
      .ilike('name', searchTerm)
      .order('updated_at', { ascending: false })
      .limit(20);
    if (!includeIntermediates) matchedFilesQuery = matchedFilesQuery.or(KEEP_NON_INTERMEDIATE_FILES_OR);

    // Run all queries in parallel
    const [
      { data: matchedProjects },
      { data: matchedFiles },
      { data: matchedObjectTypes },
      { data: matchedObjects },
    ] = await Promise.all([
      supabaseRLS
        .from('user_projects')
        .select('id, name, description, space, updated_at')
        .eq('trash_status', 'active')
        .ilike('name', searchTerm)
        .order('updated_at', { ascending: false })
        .limit(10),
      matchedFilesQuery,
      supabaseRLS
        .from('object_types')
        .select('id, name, color, icon, status, updated_at')
        .neq('status', 'archived')
        .ilike('name', searchTerm)
        .order('name')
        .limit(10),
      supabaseRLS
        .from('objects')
        .select('id, name, object_type_id, updated_at, object_types!inner(name, color, icon)')
        .neq('status', 'archived')
        .ilike('name', searchTerm)
        .order('name')
        .limit(10),
    ]);

    for (const p of (matchedProjects || [])) {
      searchResults.push({
        id: p.id, name: p.name, type: 'project',
        path: `/${p.space}`, updatedAt: p.updated_at,
      });
    }

    if (matchedFiles && matchedFiles.length > 0) {
      await enrichObjectFiles(matchedFiles);
      await enrichLinkTypeFiles(matchedFiles);
    }

    // Track IDs already added from project_files to avoid duplicates
    const seenSourceIds = new Set<string>();
    for (const f of (matchedFiles || [])) {
      const proj = (f as any).user_projects;
      if ((f as any).source_id) seenSourceIds.add((f as any).source_id);
      searchResults.push({
        id: f.id, name: f.name, type: f.type,
        projectId: f.project_id,
        parentId: f.parent_id || null,
        sourceId: (f as any).source_id || null,
        metadata: (f as any).metadata || null,
        path: `/${proj?.space || 'Default'}/${proj?.name || 'Project'}`,
        updatedAt: f.updated_at,
      });
    }

    // Add object types not already present via project_files
    for (const ot of (matchedObjectTypes || [])) {
      if (seenSourceIds.has(ot.id)) continue;
      searchResults.push({
        id: ot.id, name: ot.name, type: 'object_type',
        sourceId: ot.id,
        metadata: { objectTypeId: ot.id, icon: ot.icon || 'cube', color: ot.color || '#2d72d2' },
        path: 'Ontology Manager',
        updatedAt: ot.updated_at,
      });
    }

    // Add objects not already present via project_files
    for (const o of (matchedObjects || [])) {
      if (seenSourceIds.has(o.id)) continue;
      const ot = (o as any).object_types;
      searchResults.push({
        id: o.id, name: o.name, type: 'object',
        sourceId: o.id,
        metadata: {
          objectId: o.id, objectTypeId: o.object_type_id,
          objectTypeName: ot?.name || '',
          icon: ot?.icon || 'cube', color: ot?.color || '#2d72d2',
        },
        path: `Model > ${ot?.name || 'Type'}`,
        updatedAt: o.updated_at,
      });
    }

    searchResults.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return NextResponse.json({ results: searchResults.slice(0, 25) });
  }

  // ── List all projects ──
  if (!projectId) {
    const { data, error } = await supabaseRLS
      .from('user_projects')
      .select('*')
      .eq('trash_status', 'active')
      .order('updated_at', { ascending: false });

    if (error) {
      console.error('[Projects API] GET list error:', error);
      return NextResponse.json({ projects: [] });
    }
    return NextResponse.json({ projects: data || [] });
  }

  // ── Get project ──
  // RLS hides rows outside the workspace — collapse "not found" / "not yours"
  // into a single 404 (security via obscurity: don't leak existence).
  const { data: project, error: projErr } = await supabaseRLS
    .from('user_projects')
    .select('*')
    .eq('id', projectId)
    .single();

  if (projErr || !project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  // ── Build files query based on filter ──
  let filesQuery = supabaseRLS
    .from('project_files')
    .select('*')
    .eq('project_id', projectId);

  switch (filter) {
    case 'trashed':
      filesQuery = filesQuery.eq('trash_status', 'trashed')
        .order('trashed_at', { ascending: false });
      break;

    case 'pinned':
      filesQuery = filesQuery.eq('trash_status', 'active')
        .eq('pinned', true)
        .order('name', { ascending: true });
      break;

    case 'autosaved':
      filesQuery = filesQuery.eq('trash_status', 'active')
        .eq('is_autosaved', true)
        .order('updated_at', { ascending: false });
      break;

    case 'file_ref':
      filesQuery = filesQuery.eq('trash_status', 'active')
        .eq('ref_type', 'file_ref')
        .order('name', { ascending: true });
      break;

    case 'ext_ref':
      filesQuery = filesQuery.eq('trash_status', 'active')
        .eq('ref_type', 'ext_ref')
        .order('name', { ascending: true });
      break;

    default:
      // Normal files view — filter by parent.
      // ?allFiles=true bypasses the parent filter and returns every active file
      // in the project — used by deep-link breadcrumb resolution to walk the
      // parent_id chain client-side without N round trips.
      filesQuery = filesQuery.eq('trash_status', 'active');
      if (sp.get('allFiles') !== 'true') {
        if (parentId) {
          filesQuery = filesQuery.eq('parent_id', parentId);
        } else {
          filesQuery = filesQuery.is('parent_id', null);
        }
        // Hide intermediate datasets from the normal folder browse. NOT
        // applied in ?allFiles=true mode — deep-link breadcrumb resolution
        // walks the full parent chain and must still see every row.
        if (!includeIntermediates) {
          filesQuery = filesQuery.or(KEEP_NON_INTERMEDIATE_FILES_OR);
        }
      }
      filesQuery = filesQuery
        .order('type', { ascending: true })  // folders first
        .order('name', { ascending: true });
      break;
  }

  const { data: files, error: filesErr } = await filesQuery;

  if (filesErr) {
    return NextResponse.json({ error: filesErr.message }, { status: 500 });
  }

  // Enrich object_type / object files with icon & color from object_types
  if (files && files.length > 0) await enrichObjectFiles(files); await enrichLinkTypeFiles(files);

  // Count total active files in project (excluding intermediates so the
  // badge matches the hidden-from-browse rule).
  let countQuery = supabaseRLS
    .from('project_files')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', projectId)
    .eq('trash_status', 'active');
  if (!includeIntermediates) countQuery = countQuery.or(KEEP_NON_INTERMEDIATE_FILES_OR);
  const { count } = await countQuery;

  // Count pinned separately for the badge
  const { count: pinnedCount } = await supabaseRLS
    .from('project_files')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', projectId)
    .eq('trash_status', 'active')
    .eq('pinned', true);

  // Count trashed for badge
  const { count: trashedCount } = await supabaseRLS
    .from('project_files')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', projectId)
    .eq('trash_status', 'trashed');

  // If inside a folder, fetch its name for breadcrumb
  let folderName: string | null = null;
   let folderParentId: string | null = null;
   if (parentId) {
    const { data: parentFolder } = await supabaseRLS
       .from('project_files')
       .select('name, parent_id')
      .eq('id', parentId)
       .single();
     folderName = parentFolder?.name || null;
     folderParentId = parentFolder?.parent_id || null;
   }

   return NextResponse.json({
     project,
     files: files || [],
     totalFiles: count || 0,
     pinnedCount: pinnedCount || 0,
     trashedCount: trashedCount || 0,
     ...(folderName && { folderName }),
     ...(folderParentId && { folderParentId }),
   });
}

// ============================================================================
// POST — Create project or file/folder
// ============================================================================

export async function POST(request: NextRequest) {
  return withRLSContext(() => handlePOST(request));
}

async function handlePOST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { type } = body;

  // ── Create project ──
  if (type === 'project') {
    const { name, description, portfolio, space } = body;
    if (!name?.trim()) {
      return NextResponse.json({ error: 'name required' }, { status: 400 });
    }

    // user_projects is workspace-scoped (migration 20260427/28):
    //   workspace_id NOT NULL, created_by TEXT (formerly user_id). RLS
    //   enforces the tenant boundary — we set both columns on INSERT.
    const { data, error } = await supabaseRLS
      .from('user_projects')
      .insert({
        workspace_id: workspaceId,
        created_by: userId,
        name: name.trim(),
        description: description || '',
        portfolio: portfolio || '',
        space: space || 'Default',
      })
      .select()
      .single();

    if (error) {
      console.error('[Projects API] Create project error:', error);
      return NextResponse.json({ error: error.message, hint: error.hint || '', code: error.code }, { status: 500 });
    }

    return NextResponse.json({ project: data }, { status: 201 });
  }

  // ── Create file/folder inside a project ──
  const { projectId, parentId, name, fileType, url, sourceId, metadata, isAutosaved, refType } = body;
  if (!projectId || !name?.trim() || !fileType) {
    return NextResponse.json({ error: 'projectId, name, fileType required' }, { status: 400 });
  }

const validTypes = ['folder', 'file', 'dataset', 'page', 'link', 'notebook', 'object_type', 'object', 'graph', 'lineage', 'training_run', 'trained_model', 'workflow', 'dashboard', 'link_type', 'action_type', 'shared_property', 'knowledge', 'source', 'sync', 'pipeline', 'transform_path', 'map', 'media_set', 'unstructured_dataset', 'table_export', 'sql', 'python'];
  if (!validTypes.includes(fileType)) {
    return NextResponse.json({ error: `Invalid fileType. Must be: ${validTypes.join(', ')}` }, { status: 400 });
  }

  // First folder ever created in a workspace is auto-favorited once; the flag
  // lives in workspaces.settings.onboarding and is consumed permanently, so
  // deleting that folder never re-arms the behavior.
  let autoFavorite = false;
  let wsSettings: Record<string, any> = {};
  if (fileType === 'folder') {
    const { data: ws } = await supabaseRLS
      .from('workspaces')
      .select('settings')
      .eq('id', workspaceId)
      .maybeSingle();
    wsSettings = (ws?.settings && typeof ws.settings === 'object') ? ws.settings : {};
    autoFavorite = wsSettings?.onboarding?.firstFolderAutoFavorited !== true;
  }

  const { data, error } = await supabaseRLS
    .from('project_files')
    .insert({
      project_id: projectId,
      workspace_id: workspaceId,
      created_by: userId,
      parent_id: parentId || null,
      name: name.trim(),
      type: fileType,
      url: url || '',
      source_id: sourceId || '',
      metadata: metadata || {},
      is_autosaved: isAutosaved || false,
      ref_type: refType || null,
      ...(autoFavorite ? { pinned: true } : {}),
    })
    .select()
    .single();

  if (error) {
    // 23505 = unique_violation. Today the only partial unique on
    // project_files is ux_project_files_training_run_path
    // (migration 20261105) — surfaces as 409 so the wizard can
    // show "name already in use" without parsing the message. If
    // future partial uniques land on other types we generalise
    // the trigger here.
    if ((error as any).code === '23505') {
      return NextResponse.json(
        { error: 'name_in_use', message: 'A file with that name already exists at this path.' },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (autoFavorite) {
    const onboarding = (wsSettings.onboarding && typeof wsSettings.onboarding === 'object') ? wsSettings.onboarding : {};
    await supabaseRLS
      .from('workspaces')
      .update({ settings: { ...wsSettings, onboarding: { ...onboarding, firstFolderAutoFavorited: true } } })
      .eq('id', workspaceId);
  }

  return NextResponse.json({ file: data }, { status: 201 });
}

// ============================================================================
// PUT — Update project or file (supports pin, restore, etc.)
// ============================================================================

export async function PUT(request: NextRequest) {
  return withRLSContext(() => handlePUT(request));
}

async function handlePUT(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { id, type, updates } = body;
  if (!id || !updates) {
    return NextResponse.json({ error: 'id and updates required' }, { status: 400 });
  }

  // Both tables are RLS-enforced — dynamic table name is safe: RLS
  // prevents cross-workspace updates even via dynamic routing.
  const table = type === 'project' ? 'user_projects' : 'project_files';

  const safeFields: Record<string, any> = {};
  const allowedProject = ['name', 'description', 'documentation', 'starred', 'portfolio', 'space', 'tags', 'metadata', 'trash_status'];
  const allowedFile = ['name', 'tags', 'url', 'metadata', 'parent_id', 'trash_status', 'pinned', 'is_autosaved', 'ref_type'];
  const allowed = type === 'project' ? allowedProject : allowedFile;

  for (const key of allowed) {
    if (updates[key] !== undefined) safeFields[key] = updates[key];
  }

  if (Object.keys(safeFields).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
  }

  // metadata is a jsonb blob shared by several surfaces (Project & Files
  // Overview + the Share modal). The column is replaced wholesale on write, so
  // a partial patch from any caller would nuke sibling keys. Merge server-side
  // against the live row so writing one key (e.g. description) preserves the
  // others (documentation, point_of_contact, …) regardless of caller discipline
  // or a stale client snapshot.
  if (safeFields.metadata && typeof safeFields.metadata === 'object' && !Array.isArray(safeFields.metadata)) {
    const { data: existingRow } = await supabaseRLS
      .from(table)
      .select('metadata')
      .eq('id', id)
      .single();
    const currentMeta = (existingRow?.metadata as Record<string, any> | null) || {};
    safeFields.metadata = { ...currentMeta, ...safeFields.metadata };
  }

  // ── Camino Z: when a `sync` file is moved (parent_id change), propagate
  //    the new location to its metadata.outputFolder so the polling worker
  //    starts writing datasets at the new path on the next run.
  if (
    type === 'file'
    && safeFields.parent_id !== undefined
  ) {
    const { data: existing } = await supabaseRLS
      .from('project_files')
      .select('type, project_id, metadata')
      .eq('id', id)
      .single();

    if (existing?.type === 'sync') {
      // Resolve the human-readable folder path of the new parent.
      // Walk parent_id chain up from the new parent_id, collecting names.
      const newParentId: string | null = safeFields.parent_id || null;
      let folderPath = '';
      let projectName: string | null = null;

      if (newParentId) {
        const segments: string[] = [];
        let cursor: string | null = newParentId;
        for (let depth = 0; depth < 16 && cursor; depth++) {
          const result: { data: { name: string; parent_id: string | null } | null } = await supabaseRLS
            .from('project_files')
            .select('name, parent_id')
            .eq('id', cursor)
            .single();
          if (!result.data) break;
          segments.unshift(result.data.name);
          cursor = result.data.parent_id || null;
        }
        const { data: proj } = await supabaseRLS
          .from('user_projects')
          .select('name')
          .eq('id', existing.project_id)
          .single();
        projectName = proj?.name || null;
        folderPath = projectName
          ? `/${projectName}/${segments.join('/')}`
          : `/${segments.join('/')}`;
      } else {
        // Moved to project root
        const { data: proj } = await supabaseRLS
          .from('user_projects')
          .select('name')
          .eq('id', existing.project_id)
          .single();
        projectName = proj?.name || null;
        folderPath = projectName ? `/${projectName}` : '';
      }

      // Merge into metadata.outputFolder. Don't clobber unrelated fields.
      const currentMeta = (existing.metadata as Record<string, any>) || {};
      const mergedMetadata = {
        ...currentMeta,
        outputFolder: {
          ...(currentMeta.outputFolder || {}),
          projectId: existing.project_id,
          folderId: newParentId,
          folderPath,
          projectName: projectName || currentMeta.outputFolder?.projectName,
        },
      };
      // If caller also passed a metadata update, prefer their fields on top
      // (but our outputFolder still wins because we set it last)
      safeFields.metadata = {
        ...mergedMetadata,
        ...(safeFields.metadata || {}),
        outputFolder: mergedMetadata.outputFolder,
      };
    }
  }

  const { data, error } = await supabaseRLS
    .from(table)
    .update(safeFields)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    // 23505 = unique_violation. With ux_project_files_artifact_path
    // (migration 20261117) a rename that collides with a sibling of the
    // same type in the same folder surfaces here — return a clean 409 so
    // the inline-rename UI shows "name in use" instead of a generic 500.
    if ((error as any).code === '23505') {
      return NextResponse.json(
        { error: 'name_in_use', message: 'A file with that name already exists at this path.' },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // If restoring from trash (trash_status changed to 'active'), also restore associated datasets
  if (type === 'file' && safeFields.trash_status === 'active') {
    await supabaseRLS
      .from('datasets')
      .update({ status: 'active' })
      .eq('file_id', id);
  }

  // Phase 3b: when a dashboard's metadata.widgets[] changes, sync
  // the schema_dependencies for each widget. Idempotent — runs even
  // when widgets weren't touched. Best-effort: errors don't block
  // the PUT response.
  if (
    type === 'file' &&
    data &&
    (data as { type?: string }).type === 'dashboard' &&
    safeFields.metadata !== undefined
  ) {
    const widgets = (safeFields.metadata as { widgets?: unknown })?.widgets;
    await syncDashboardSchemaDependencies(String(data.id), workspaceId, widgets);
  }

  return NextResponse.json({ [type === 'project' ? 'project' : 'file']: data });
}

// ============================================================================
// DELETE — Soft delete (trash) or permanent delete
// ============================================================================

export async function DELETE(request: NextRequest) {
  return withRLSContext(() => handleDELETE(request));
}

async function handleDELETE(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const sp = request.nextUrl.searchParams;
  const id = sp.get('id');
  const type = sp.get('type');
  const permanent = sp.get('permanent') === 'true';

  if (!id || !type) {
    return NextResponse.json({ error: 'id and type required' }, { status: 400 });
  }

  const table = type === 'project' ? 'user_projects' : 'project_files';

  if (permanent && type === 'project') {
    // Project hard-delete: cascade through every project_file (and its
    // datasets) before dropping the project row, otherwise the FK
    // project_files.project_id → user_projects(id) blocks the delete.
    const { data: projectFiles } = await supabaseRLS
      .from('project_files')
      .select('id')
      .eq('project_id', id);

    const fileIds = (projectFiles || []).map(f => f.id);
    if (fileIds.length > 0) {
      const { data: linkedDs } = await supabaseRLS
        .from('datasets')
        .select('id')
        .in('file_id', fileIds);

      const dsIds = (linkedDs || []).map(d => d.id);
      if (dsIds.length > 0) {
        await supabaseRLS.from('dataset_rows').delete().in('dataset_id', dsIds);
        await supabaseRLS.from('dataset_transactions').delete().in('dataset_id', dsIds);
        await supabaseRLS.from('datasets').delete().in('id', dsIds);
      }
      await supabaseRLS.from('project_files').delete().in('id', fileIds);
    }

    const { error } = await supabaseRLS
      .from('user_projects')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('[Projects API] Project hard-delete error:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ success: true, deleted: id, permanent: true });
  }

  if (permanent) {
    // Hard delete — permanently remove + cascade to datasets
    // Phase 3b: capture file type FIRST so we can scrub schema
    // dependencies for dashboards before the row vanishes.
    const { data: fileBeforeDelete } = await supabaseRLS
      .from('project_files')
      .select('id, type')
      .eq('id', id)
      .maybeSingle();
    if (fileBeforeDelete?.type === 'dashboard') {
      await dropDashboardSchemaDependencies(String(fileBeforeDelete.id), workspaceId);
    }

    // 1. Delete associated dataset_rows and datasets if this is a dataset file
    const { data: linkedDatasets } = await supabaseRLS
      .from('datasets')
      .select('id')
      .eq('file_id', id);

    if (linkedDatasets && linkedDatasets.length > 0) {
      const datasetIds = linkedDatasets.map(d => d.id);
      // Delete rows first
      for (const dsId of datasetIds) {
        await supabaseRLS.from('dataset_rows').delete().eq('dataset_id', dsId);
        await supabaseRLS.from('dataset_transactions').delete().eq('dataset_id', dsId);
      }
      // Delete datasets
      await supabaseRLS.from('datasets').delete().in('id', datasetIds);
      console.log(`[Projects API] Cascade-deleted ${datasetIds.length} datasets for file ${id}`);
    }

    // 2. If it's a folder, also delete children recursively
    if (type === 'file') {
      // Get all child files (for folders)
      const { data: children } = await supabaseRLS
        .from('project_files')
        .select('id')
        .eq('parent_id', id);

      if (children && children.length > 0) {
        for (const child of children) {
          // Cascade-delete child datasets
          const { data: childDs } = await supabaseRLS
            .from('datasets')
            .select('id')
            .eq('file_id', child.id);

          if (childDs && childDs.length > 0) {
            for (const ds of childDs) {
              await supabaseRLS.from('dataset_rows').delete().eq('dataset_id', ds.id);
              await supabaseRLS.from('dataset_transactions').delete().eq('dataset_id', ds.id);
            }
            await supabaseRLS.from('datasets').delete().in('id', childDs.map(d => d.id));
          }
        }
        // Delete all children files
        await supabaseRLS.from('project_files').delete().in('id', children.map(c => c.id));
      }
    }

    // 3. Delete the file/project itself
    const { error } = await supabaseRLS
      .from(table)
      .delete()
      .eq('id', id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ success: true, deleted: id, permanent: true });
  }

  // Soft delete — move to trash (cascade to children if folder)
  const now = new Date().toISOString();
  const { error } = await supabaseRLS
    .from(table)
    .update({ trash_status: 'trashed', trashed_at: now })
    .eq('id', id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Also mark associated datasets as trashed (soft — reversible)
  if (type === 'file') {
    await supabaseRLS
      .from('datasets')
      .update({ status: 'trashed' })
      .eq('file_id', id);
  }

  // Cascade: also trash children if it's a folder
  if (type === 'file') {
    const { data: children } = await supabaseRLS
      .from('project_files')
      .select('id')
      .eq('parent_id', id);

    await supabaseRLS
      .from('project_files')
      .update({ trash_status: 'trashed', trashed_at: now })
      .eq('parent_id', id);

    // Also trash datasets of children
    if (children && children.length > 0) {
      for (const child of children) {
        await supabaseRLS
          .from('datasets')
          .update({ status: 'trashed' })
          .eq('file_id', child.id);
      }
    }
  }

  return NextResponse.json({ success: true, trashed: id });
}
