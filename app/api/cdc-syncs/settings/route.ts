// app/api/cdc-syncs/settings/route.ts
// Source-level CDC settings (the "CDC settings" card of a source's CDC syncs
// tab): Postgres logical-replication slot/publication names, auto-create
// publication, compute profile. One row per (workspace, credential). The engine
// reads auto_create_publication + publication_name when activating a sync.
//
//   GET ?credentialId=…  read the settings for a source (null if unset)
//   PUT                   upsert the settings

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(request: NextRequest) {
  return withRLSContext(() => handleGET(request));
}

async function handleGET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = request.nextUrl.searchParams.get('credentialId');
  if (!credentialId) return NextResponse.json({ error: 'credentialId is required' }, { status: 400 });

  const { data, error } = await supabaseRLS
    .from('cdc_source_settings')
    .select('slot_name, publication_name, auto_create_publication, compute_profile, config')
    .eq('credential_id', credentialId)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ settings: data ?? null });
}

export async function PUT(request: NextRequest) {
  return withRLSContext(() => handlePUT(request));
}

async function handlePUT(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const { credentialId, slotName, publicationName, autoCreatePublication, computeProfile, config } = body;
  if (!credentialId) return NextResponse.json({ error: 'credentialId is required' }, { status: 400 });

  const { data, error } = await supabaseRLS
    .from('cdc_source_settings')
    .upsert({
      workspace_id: workspaceId,
      credential_id: credentialId,
      slot_name: slotName || null,
      publication_name: publicationName || null,
      auto_create_publication: !!autoCreatePublication,
      compute_profile: computeProfile || null,
      config: config && typeof config === 'object' ? config : {},
      created_by: userId,
    }, { onConflict: 'workspace_id,credential_id' })
    .select('slot_name, publication_name, auto_create_publication, compute_profile, config')
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ settings: data });
}
