// app/api/projects/shared-with-me/route.ts
/**
 * GET /api/projects/shared-with-me — files shared with the caller via
 * Share ▸ Access grants (file_access_grants): direct user grants, grants
 * to workspace groups the caller belongs to, and grants to the org.
 *
 * Backs Project & Files ▸ "Shared with you". Files the caller created
 * are excluded — those live in "Your files"; this surface is what OTHER
 * people shared. One row per file: a direct grant wins over group
 * grants; among group grants the highest role wins.
 */

import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import supabaseAdmin from '@/lib/db/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROLE_LEVEL: Record<string, number> = { owner: 3, editor: 2, viewer: 1 };

type Via = { kind: 'direct' } | { kind: 'org' } | { kind: 'group'; name: string };

export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  try {
    // My groups (for group-grant resolution + "via" labels).
    const { data: gm, error: gmErr } = await supabaseAdmin
      .from('workspace_group_members')
      .select('group_id')
      .eq('workspace_id', ctx.workspaceId)
      .eq('user_id', ctx.userId);
    if (gmErr) throw new Error(gmErr.message);
    const groupIds = (gm ?? []).map((r) => r.group_id);

    const groupNames = new Map<string, string>();
    if (groupIds.length) {
      const { data: wg } = await supabaseAdmin
        .from('workspace_groups')
        .select('id, name')
        .in('id', groupIds);
      for (const g of wg ?? []) groupNames.set(g.id, g.name);
    }

    const groupPrincipalIds = [...groupIds];
    if (ctx.clerkOrgId) groupPrincipalIds.push(ctx.clerkOrgId);

    const GRANT_COLS = 'file_id, role, granted_by, created_at, principal_type, principal_id, principal_name';
    const [userRes, groupRes] = await Promise.all([
      supabaseAdmin
        .from('file_access_grants')
        .select(GRANT_COLS)
        .eq('workspace_id', ctx.workspaceId)
        .eq('principal_type', 'user')
        .eq('principal_id', ctx.userId),
      groupPrincipalIds.length
        ? supabaseAdmin
            .from('file_access_grants')
            .select(GRANT_COLS)
            .eq('workspace_id', ctx.workspaceId)
            .eq('principal_type', 'group')
            .in('principal_id', groupPrincipalIds)
        : Promise.resolve({ data: [], error: null } as any),
    ]);
    if (userRes.error) throw new Error(userRes.error.message);
    if (groupRes.error) throw new Error(groupRes.error.message);

    // One winning grant per file: direct beats group; then highest role.
    type GrantPick = { role: string; grantedBy: string | null; sharedAt: string; via: Via };
    const byFile = new Map<string, GrantPick>();
    for (const g of groupRes.data ?? []) {
      const via: Via = g.principal_id === ctx.clerkOrgId
        ? { kind: 'org' }
        : { kind: 'group', name: groupNames.get(g.principal_id) ?? g.principal_name ?? 'a group' };
      const cur = byFile.get(g.file_id);
      if (!cur || (ROLE_LEVEL[g.role] ?? 0) > (ROLE_LEVEL[cur.role] ?? 0)) {
        byFile.set(g.file_id, { role: g.role, grantedBy: g.granted_by, sharedAt: g.created_at, via });
      }
    }
    for (const g of userRes.data ?? []) {
      byFile.set(g.file_id, { role: g.role, grantedBy: g.granted_by, sharedAt: g.created_at, via: { kind: 'direct' } });
    }

    const fileIds = Array.from(byFile.keys());
    if (fileIds.length === 0) return NextResponse.json({ shared: [] }, { headers: { 'Cache-Control': 'no-store' } });

    const { data: files, error: filesErr } = await supabaseAdmin
      .from('project_files')
      .select('id, name, type, updated_at, created_by, project_id, source_id, url, metadata, user_projects(name, space)')
      .in('id', fileIds)
      .eq('trash_status', 'active');
    if (filesErr) throw new Error(filesErr.message);

    const shared = (files ?? [])
      .filter((f) => f.created_by !== ctx.userId)
      .map((f) => {
        const pick = byFile.get(f.id)!;
        const project = (f as any).user_projects as { name?: string; space?: string } | null;
        return {
          fileId: f.id,
          name: f.name,
          type: f.type,
          updatedAt: f.updated_at,
          projectName: project?.name ?? null,
          space: project?.space ?? null,
          role: pick.role,
          via: pick.via,
          grantedBy: pick.grantedBy,
          sharedAt: pick.sharedAt,
          // Fields the open-dispatcher needs to deep-link into the owning app.
          projectId: (f as any).project_id ?? null,
          sourceId: (f as any).source_id ?? null,
          url: (f as any).url ?? null,
          metadata: (f as any).metadata ?? null,
        };
      })
      .sort((a, b) => (a.sharedAt < b.sharedAt ? 1 : -1));

    return NextResponse.json({ shared }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed to load shared files' }, { status: 500 });
  }
}
