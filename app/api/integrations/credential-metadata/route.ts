// app/api/integrations/credential-metadata/route.ts
/**
 * Credential Metadata Update API
 *
 * PATCH /api/integrations/credential-metadata
 *   Body: { userId, credentialId, metadataUpdate: { output_folder: { ... } } }
 *   → Merges metadataUpdate into user_credentials.metadata
 *
 * Used by SourceDetailView to persist output_folder immediately after connect.
 * Workers later read output_folder from metadata to know where to create datasets.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function PATCH(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const { credentialId, metadataUpdate } = await request.json();

    if (!credentialId || !metadataUpdate) {
      return NextResponse.json(
        { error: 'credentialId and metadataUpdate required' },
        { status: 400 }
      );
    }

    // Read current metadata
    const { data: current, error: readErr } = await supabaseAdmin
      .from('user_credentials')
      .select('metadata')
      .eq('id', credentialId)
      
      .single();

    if (readErr || !current) {
      return NextResponse.json({ error: 'Credential not found' }, { status: 404 });
    }

    // Merge update into existing metadata
    const merged = {
      ...((current.metadata as Record<string, any>) || {}),
      ...metadataUpdate,
    };

    const { error: updateErr } = await supabaseAdmin
      .from('user_credentials')
      .update({ metadata: merged, updated_at: new Date().toISOString() })
      .eq('id', credentialId)
      ;

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Update failed' }, { status: 500 });
  }
}
