// app/api/graphs/route.ts
/**
 * Graphs API — per-graph canvas persistence.
 *
 * Backs the `graphs` table (see supabase/migrations/20260408_graphs_table.sql),
 * a 1:1 satellite of project_files(type='graph') that stores:
 *   - credential_id (selected data source)
 *   - service (denormalised source tag)
 *   - config (JSONB — paradigm: force, onion, view, …)
 *   - state  (JSONB — content: nodes, edges, viewport, …)
 *
 * Endpoints:
 *   GET   /api/graphs?fileId=Y   → load graph row (or null)
 *   PATCH /api/graphs                     → upsert (creates row on first call)
 *
 * Why PATCH/upsert (not POST then PUT):
 *   The first time a user opens a graph the row doesn't exist yet, so the
 *   client shouldn't have to know whether to create or update. The handler
 *   resolves it via INSERT ... ON CONFLICT (file_id) DO UPDATE.
 *
 * Why partial-field semantics:
 *   The client sends only the fields it wants to change (e.g. just
 *   credentialId when the user picks a source in the sidebar). Omitted
 *   fields are left untouched on UPDATE so a sidebar interaction can't
 *   accidentally wipe out canvas `state`, and an autosave can't churn
 *   `config`.
 *
 * @module app/api/graphs/route
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ============================================================================
// GET — load the graphs row for a given project_files.id
// ============================================================================

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const fileId = request.nextUrl.searchParams.get('fileId');
  if (!fileId) {
    return NextResponse.json(
      { error: 'bad_request', message: 'fileId is required' },
      { status: 400 },
    );
  }

  // maybeSingle() — first open of a graph won't have a row yet, and that
  // is NOT an error. Treat null as "no persisted state" and return 200.
  const { data, error } = await supabaseRLS
    .from('graphs')
    .select('*')
    
    .eq('file_id', fileId)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // User-specific mutable state — must never be cached by browsers,
  // service workers or intermediate proxies. Otherwise a stale GET
  // could overwrite a fresh PATCH on the next mount.
  return NextResponse.json(
    { graph: data || null },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

// ============================================================================
// PATCH — upsert. Creates the row on first call, partial-updates on later
// calls. Body: { userId, fileId, credentialId?, service?, config?, state? }
// ============================================================================

export async function PATCH(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const body = await request.json();
    const {
      fileId,
      credentialId,
      service,
      startMode,
      config,
      state,
    }: {
      fileId?: string;
      credentialId?: string | null;
      service?: string | null;
      startMode?: 'manual' | 'schema' | 'ai' | null;
      config?: Record<string, unknown>;
      state?: Record<string, unknown>;
    } = body || {};

    if (!fileId) {
      return NextResponse.json(
        { error: 'bad_request', message: 'fileId is required' },
        { status: 400 },
      );
    }

    // Validate the startMode enum at the API boundary so a 400 fires
    // before we hit the DB CHECK constraint and get a noisy error.
    if (
      startMode !== undefined &&
      startMode !== null &&
      startMode !== 'manual' &&
      startMode !== 'schema' &&
      startMode !== 'ai'
    ) {
      return NextResponse.json(
        { error: 'Invalid startMode (expected manual | schema | ai | null)' },
        { status: 400 },
      );
    }

    // Resolve project_id from project_files. Two reasons:
    //   1. The client doesn't have to know about it.
    //   2. It also doubles as a defence-in-depth check that the file
    //      actually exists, belongs to this user, and is a graph (the FK
    //      catches existence but not ownership / type).
    const { data: fileRow, error: fileErr } = await supabaseRLS
      .from('project_files')
      .select('id, created_by, project_id, type')
      .eq('id', fileId)
      .maybeSingle();

    if (fileErr) {
      return NextResponse.json({ error: fileErr.message }, { status: 500 });
    }
    if (!fileRow) {
      return NextResponse.json({ error: 'Graph file not found' }, { status: 404 });
    }
    if (fileRow.created_by !== userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (fileRow.type !== 'graph') {
      return NextResponse.json(
        { error: 'Target project_files row is not a graph' },
        { status: 400 },
      );
    }

    // Defence in depth: validate ownership of `credentialId` before
    // upserting. The FK guarantees the credential exists, but it
    // doesn't stop a malicious client from binding someone else's
    // credential to their own graph. Skip when null (= explicit
    // clear) and when undefined (= field not in this PATCH).
    if (credentialId) {
      const { data: cred, error: credErr } = await supabaseRLS
        .from('user_credentials')
        .select('id, created_by')
        .eq('id', credentialId)
        .maybeSingle();

      if (credErr) {
        return NextResponse.json({ error: credErr.message }, { status: 500 });
      }
      if (!cred) {
        return NextResponse.json(
          { error: 'Credential not found' },
          { status: 400 },
        );
      }
      if (cred.created_by !== userId) {
        return NextResponse.json(
          { error: 'Forbidden — credential not owned by this user' },
          { status: 403 },
        );
      }
    }

    // Build the upsert payload — required keys + only the columns the
    // client actually supplied. PostgREST's merge-duplicates resolution
    // will SET only the columns present in this payload, leaving any
    // other columns (config / state / credential_id …) untouched on
    // existing rows. That's the partial-update guarantee.
    const payload: Record<string, unknown> = {
      workspace_id: workspaceId,
      created_by: userId,
      file_id: fileId,
      project_id: fileRow.project_id,
    };
    if (credentialId !== undefined) payload.credential_id = credentialId;
    if (service !== undefined) payload.service = service;
    if (startMode !== undefined) payload.start_mode = startMode;
    if (config !== undefined) payload.config = config;
    if (state !== undefined) payload.state = state;

    const { data, error } = await supabaseRLS
      .from('graphs')
      .upsert(payload, { onConflict: 'file_id' })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ graph: data });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Bad request' },
      { status: 400 },
    );
  }
}
