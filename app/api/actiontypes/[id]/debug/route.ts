// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/[id]/debug/route.ts
//
// Diagnostic endpoint — strictly READ-ONLY. Returns the raw
// `action_types` + active `action_type_versions` rows so we can see
// EXACTLY what's persisted for an action type, without RLS or schema
// projection sanitising the shape. Useful when execution fails with
// "Missing X" errors and we want to inspect whether the field is
// missing on disk vs. lost in the loader.
//
// GET /api/actiontypes/:id/debug
// Returns: {
//   record: { ...all columns from action_types... },
//   version: { ...all columns from action_type_versions... } | null,
//   resolution: {
//     linkTypeId:     { fromColumn, fromConfig, fromMetadata },
//     sourceObjectId: { fromConfig, fromMetadata, fromVersion },
//     targetObjectId: { fromConfig, fromMetadata, fromVersion },
//     joinMethod:     { fromConfig, fromMetadata },
//     ...
//   }
// }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/graphs/auth';
import { supabaseRLS } from '@/lib/db/supabase-rls';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireWorkspace();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: 'Missing id' }, { status: 400 });
  }

  const { data: record, error: recErr } = await supabaseRLS
    .from('action_types')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (recErr) return NextResponse.json({ error: recErr.message }, { status: 500 });
  if (!record) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const versionId = (record as any).current_version_id;
  let version: any = null;
  if (versionId) {
    const { data: v } = await supabaseRLS
      .from('action_type_versions')
      .select('*')
      .eq('id', versionId)
      .maybeSingle();
    version = v ?? null;
  }

  const cfg     = (record as any).config   ?? {};
  const meta    = (record as any).metadata ?? {};
  const linkM   = meta.link ?? {};
  const vCfg    = version?.config ?? null;

  const resolution = {
    linkTypeId: {
      fromColumn:   (record as any).target_link_type_id ?? null,
      fromConfig:   cfg.linkTypeId ?? null,
      fromMetadata: linkM.linkTypeId ?? null,
      fromVersion:  vCfg?.linkTypeId ?? null,
    },
    sourceObjectId: {
      fromConfig:   cfg.sourceObjectId ?? null,
      fromMetadata: linkM.source?.objectId ?? null,
      fromVersion:  vCfg?.sourceObjectId ?? null,
    },
    targetObjectId: {
      fromConfig:   cfg.targetObjectId ?? null,
      fromMetadata: linkM.target?.objectId ?? null,
      fromVersion:  vCfg?.targetObjectId ?? null,
    },
    joinMethod: {
      fromConfig:   cfg.joinMethod ?? null,
      fromMetadata: linkM.joinMethod ?? null,
      fromVersion:  vCfg?.joinMethod ?? null,
    },
    backing: {
      fromConfig:   cfg.backing   ?? null,
      fromMetadata: linkM.backing ?? null,
      fromVersion:  vCfg?.backing ?? null,
    },
  };

  return NextResponse.json({
    record,
    version,
    resolution,
  });
}
