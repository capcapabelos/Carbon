// app/(app)/[slug]/warehouse/workspaceHandoff.ts
// The Warehouse Actions menu needs to open several legacy WorkspaceShell
// views (SQL Editor, Preview/media-set, Jupyter, Pipelines, Ontology
// Manager, Lineage) with rich `deepState` payloads that those features'
// own UI already knows how to consume — rebuilding them is out of scope,
// and the thin `?ws_view=` contract (lib/workspace/openInWorkspaceShell.ts)
// only covers 'workspace-home'/'integrations' today.
//
// WorkspaceShell already restores its view from sessionStorage on mount
// (`ws_current_view`, see WorkspaceShell.tsx's restore-from-session effect)
// — that effect is mount-only, which is exactly why `?ws_view=` exists for
// same-route (/dashboard → /dashboard) navigations where the instance can
// be reused. We're never in that situation here: /warehouse is a different
// route than /dashboard, so routing there always unmounts this page and
// mounts a fresh WorkspaceShell, and the mount-only effect is guaranteed to
// fire. No WorkspaceShell.tsx edits required — this only writes the same
// key it already reads.
'use client';

import type { WorkspaceTab } from '@/components/workspace/WorkspaceShell';
import { buildWorkspacePath } from '@/lib/workspace/url';

const SESSION_KEY = 'ws_current_view';

type Router = { push: (href: string) => void };

export function openWorkspaceShellTab(router: Router, slug: string, tab: Omit<WorkspaceTab, 'id'> & { id?: string }) {
  const id = tab.id ?? `${tab.type}-${Date.now()}`;
  const full: WorkspaceTab = { ...tab, id, closeable: tab.closeable ?? true };
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(full));
  } catch {}
  router.push(buildWorkspacePath(slug, '/dashboard'));
}
