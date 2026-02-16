// app/api/projects/route.ts
/**
 * Projects API — Full Compass filesystem CRUD
 *
 * GET  /api/projects?userId=X                                    → list all projects
 * GET  /api/projects?userId=X&projectId=Y                        → project + root files
 * GET  /api/projects?userId=X&projectId=Y&parentId=Z             → files in folder
 * GET  /api/projects?userId=X&projectId=Y&filter=trashed         → trashed files
 * GET  /api/projects?userId=X&projectId=Y&filter=pinned          → pinned files
 * GET  /api/projects?userId=X&projectId=Y&filter=autosaved       → autosaved files
 * GET  /api/projects?userId=X&projectId=Y&filter=file_ref        → file references
 * GET  /api/projects?userId=X&projectId=Y&filter=ext_ref         → external references
 * GET  /api/projects?userId=X&scope=my_files                     → all files created by user
 * POST /api/projects                                             → create project or file
 * PUT  /api/projects                                             → update project or file
 * DELETE /api/projects?userId=X&id=Y&type=project|file           → soft delete (trash)
 * DELETE /api/projects?userId=X&id=Y&type=file&permanent=true    → permanent delete
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// GET
// ============================================================================

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');
  const projectId = sp.get('projectId');
  const parentId = sp.get('parentId');
  const filter = sp.get('filter'); // trashed | pinned | autosaved | file_ref | ext_ref
  const scope = sp.get('scope');   // my_files | shared

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  // ── Scope: "Your files" — all files created by user across projects ──
  if (scope === 'my_files') {
    const { data, error } = await supabaseAdmin
      .from('project_files')
      .select('*, user_projects!inner(name, space)')
      .eq('user_id', userId)
      .eq('trash_status', 'active')
      .order('updated_at', { ascending: false })
      .limit(100);

    if (error) {
      console.error('[Projects API] my_files error:', error);
      return NextResponse.json({ files: [] });
    }
    return NextResponse.json({ files: data || [] });
  }

  // ── List all projects ──
  if (!projectId) {
    const { data, error } = await supabaseAdmin
      .from('user_projects')
      .select('*')
      .eq('user_id', userId)
      .eq('trash_status', 'active')
      .order('updated_at', { ascending: false });

    if (error) {
      console.error('[Projects API] GET list error:', error);
      return NextResponse.json({ projects: [] });
    }
    return NextResponse.json({ projects: data || [] });
  }

  // ── Get project ──
  const { data: project, error: projErr } = await supabaseAdmin
    .from('user_projects')
    .select('*')
    .eq('id', projectId)
    .eq('user_id', userId)
    .single();

  if (projErr || !project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  // ── Build files query based on filter ──
  let filesQuery = supabaseAdmin
    .from('project_files')
    .select('*')
    .eq('project_id', projectId)
    .eq('user_id', userId);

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
      // Normal files view — filter by parent
      filesQuery = filesQuery.eq('trash_status', 'active');
      if (parentId) {
        filesQuery = filesQuery.eq('parent_id', parentId);
      } else {
        filesQuery = filesQuery.is('parent_id', null);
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

  // Count total active files in project
  const { count } = await supabaseAdmin
    .from('project_files')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', projectId)
    .eq('trash_status', 'active');

  // Count pinned separately for the badge
  const { count: pinnedCount } = await supabaseAdmin
    .from('project_files')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', projectId)
    .eq('trash_status', 'active')
    .eq('pinned', true);

  // Count trashed for badge
  const { count: trashedCount } = await supabaseAdmin
    .from('project_files')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', projectId)
    .eq('trash_status', 'trashed');

  return NextResponse.json({
    project,
    files: files || [],
    totalFiles: count || 0,
    pinnedCount: pinnedCount || 0,
    trashedCount: trashedCount || 0,
  });
}

// ============================================================================
// POST — Create project or file/folder
// ============================================================================

export async function POST(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, type } = body;
  if (!userId) {
    console.error('[Projects API] POST missing userId');
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  // ── Create project ──
  if (type === 'project') {
    const { name, description, portfolio, space } = body;
    if (!name?.trim()) {
      return NextResponse.json({ error: 'name required' }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
      .from('user_projects')
      .insert({
        user_id: userId,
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

  const validTypes = ['folder', 'file', 'dataset', 'link', 'notebook'];
  if (!validTypes.includes(fileType)) {
    return NextResponse.json({ error: `Invalid fileType. Must be: ${validTypes.join(', ')}` }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from('project_files')
    .insert({
      project_id: projectId,
      user_id: userId,
      parent_id: parentId || null,
      name: name.trim(),
      type: fileType,
      url: url || '',
      source_id: sourceId || '',
      metadata: metadata || {},
      is_autosaved: isAutosaved || false,
      ref_type: refType || null,
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ file: data }, { status: 201 });
}

// ============================================================================
// PUT — Update project or file (supports pin, restore, etc.)
// ============================================================================

export async function PUT(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, id, type, updates } = body;
  if (!userId || !id || !updates) {
    return NextResponse.json({ error: 'userId, id, and updates required' }, { status: 400 });
  }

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

  const { data, error } = await supabaseAdmin
    .from(table)
    .update(safeFields)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ [type === 'project' ? 'project' : 'file']: data });
}

// ============================================================================
// DELETE — Soft delete (trash) or permanent delete
// ============================================================================

export async function DELETE(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');
  const id = sp.get('id');
  const type = sp.get('type');
  const permanent = sp.get('permanent') === 'true';

  if (!userId || !id || !type) {
    return NextResponse.json({ error: 'userId, id, and type required' }, { status: 400 });
  }

  const table = type === 'project' ? 'user_projects' : 'project_files';

  if (permanent) {
    // Hard delete — permanently remove
    const { error } = await supabaseAdmin
      .from(table)
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ success: true, deleted: id, permanent: true });
  }

  // Soft delete — move to trash
  const { error } = await supabaseAdmin
    .from(table)
    .update({ trash_status: 'trashed' })
    .eq('id', id)
    .eq('user_id', userId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true, trashed: id });
}