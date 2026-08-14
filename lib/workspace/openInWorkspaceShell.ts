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
//
// El vocabulario del parámetro es exactamente `PlatformShellView`
// (lib/workspace/platformNav.ts). Antes eran tres valores sueltos
// ('workspace-home' | 'integrations' | 'sql-editor'), así que Files, Query
// History, Lineage y Organization funcionaban dentro del shell y eran
// INALCANZABLES desde cualquier página de fuera: no había forma de pedirlas.
import { buildWorkspacePath } from './url';
import { platformNavTarget, type PlatformShellView } from './platformNav';

export const WS_VIEW_PARAM = 'ws_view';

export type WorkspaceShellDeepView = PlatformShellView;

export function workspaceShellViewPath(slug: string, view: WorkspaceShellDeepView): string {
  return buildWorkspacePath(slug, `/dashboard?${WS_VIEW_PARAM}=${view}`);
}

/**
 * La href de una entrada del PlatformSidebar vista DESDE FUERA del shell
 * (Warehouse, Catalog, Notebooks, Integraciones, Data Prep). Traduce las
 * vistas internas a un deep-link `?ws_view=` y deja las rutas reales tal
 * cual. `null` = esa entrada todavía no tiene pantalla detrás.
 *
 * Las páginas de fuera no pueden abrir una vista del shell "en sitio", así
 * que aquí no hay decisión que tomar: todo destino acaba en un `router.push`.
 */
export function platformNavHref(id: string, slug: string): string | null {
  const target = platformNavTarget(id, slug);
  if (!target) return null;
  return target.kind === 'route' ? target.path : workspaceShellViewPath(slug, target.view);
}
