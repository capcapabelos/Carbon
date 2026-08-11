// lib/workspace/openInWorkspaceShell.ts
//
// WorkspaceShell (components/workspace/WorkspaceShell.tsx) is the app's
// primary navigation paradigm: it owns an internal view-switcher
// (`currentView`), not a set of separate routes. Standalone Carbon pages
// outside it (Data Prep, Integraciones) have sidebar leaves like
// "Workspaces" and "Ingestion" that conceptually belong to the shell, not
// to a separate page — clicking them needs to open that SPECIFIC internal
// view, not just land on /dashboard defaulting to Home.
//
// `?ws_view=<type>` is the contract. WorkspaceShell watches this param with
// a `useSearchParams()`-driven effect that re-runs on every URL change —
// deliberately NOT a mount-only effect. A first attempt seeded
// sessionStorage instead (matching WorkspaceShell's own popstate-restore
// mechanism) and only worked on a cold mount: Next's client-side router
// cache can reuse an already-mounted WorkspaceShell instance when
// navigating back to /dashboard, in which case a mount-only effect never
// reruns and the seed is silently ignored. A reactive query param fixes
// that regardless of whether the instance is fresh or reused.
import { buildWorkspacePath } from './url';

export const WS_VIEW_PARAM = 'ws_view';

export type WorkspaceShellDeepView = 'workspace-home' | 'integrations' | 'sql-editor';

export function workspaceShellViewPath(slug: string, view: WorkspaceShellDeepView): string {
  return buildWorkspacePath(slug, `/dashboard?${WS_VIEW_PARAM}=${view}`);
}
