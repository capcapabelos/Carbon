// lib/workspace/platformNav.ts
//
// EL router de PlatformSidebar. Antes no había ninguno: el sidebar sólo
// emitía un id (`onNavigate('catalog.lineage')`) y cada pantalla que lo
// montaba —WorkspaceShell, Warehouse, Catalog, Notebooks, Integraciones,
// Data Prep— llevaba su propia cadena de `else if` con un subconjunto
// distinto de destinos. Resultado: la misma entrada del menú navegaba desde
// /dashboard y era un click muerto desde /warehouse. Este fichero es la
// ÚNICA tabla de destinos; los seis hosts la consultan en vez de repetirla.
//
// Hay dos clases de destino porque la app tiene dos paradigmas de navegación
// conviviendo:
//   - `route`: una ruta Next.js de verdad (/<slug>/warehouse).
//   - `shell`: una vista INTERNA de WorkspaceShell, que no es una ruta —
//     el shell conmuta `currentView` en memoria. Desde fuera del shell se
//     alcanza con `?ws_view=<vista>` (ver openInWorkspaceShell.ts).
// Un id sin destino todavía devuelve `null`: está declarado en el menú pero
// no existe la pantalla. El sidebar lo pinta deshabilitado en vez de
// tragarse el click en silencio.
import { buildWorkspacePath } from './url';

/** Las vistas internas de WorkspaceShell alcanzables desde el sidebar. Son
 *  nombres de `TabType` (components/workspace/WorkspaceShell.tsx); el shell
 *  comprueba la correspondencia con un `satisfies` al importarlas. */
export type PlatformShellView =
  | 'home'
  | 'files'
  | 'workspace-home'
  | 'sql-editor'
  | 'query-history'
  | 'lineage'
  | 'integrations'
  | 'organization'
  | 'observability';

export type PlatformNavTarget =
  | { kind: 'route'; path: string }
  | { kind: 'shell'; view: PlatformShellView };

/** Ids del menú con destino real. El resto (External Data, Share, Jobs, el
 *  resto del grupo Governance de Catalog — Data Quality, Permissions &
 *  Policies, Properties —, AI/ML, Open Graph, Alerts…) están declarados en
 *  PlatformSidebar pero sin pantalla detrás — `platformNavTarget` devuelve
 *  `null` para ellos. */
const TARGETS: Record<string, PlatformNavTarget | ((slug: string) => PlatformNavTarget)> = {
  home: { kind: 'shell', view: 'home' },
  'projects.workspaces': { kind: 'shell', view: 'workspace-home' },
  'projects.files': { kind: 'shell', view: 'files' },
  'catalog.warehouse-explorer': (slug) => ({ kind: 'route', path: buildWorkspacePath(slug, '/warehouse') }),
  'catalog.lineage': { kind: 'shell', view: 'lineage' },
  'catalog.governance.tags': (slug) => ({ kind: 'route', path: buildWorkspacePath(slug, '/catalog/governance/tags') }),
  'catalog.governance.api-tokens': (slug) => ({ kind: 'route', path: buildWorkspacePath(slug, '/catalog/governance/api-tokens') }),
  'catalog.governance.users': (slug) => ({ kind: 'route', path: buildWorkspacePath(slug, '/catalog/governance/users') }),
  'catalog.governance.access-control-policies': (slug) => ({ kind: 'route', path: buildWorkspacePath(slug, '/catalog/governance/access-control-policies') }),
  'catalog.governance.roles': (slug) => ({ kind: 'route', path: buildWorkspacePath(slug, '/catalog/governance/roles') }),
  'sql.sql-editor': { kind: 'shell', view: 'sql-editor' },
  'sql.query-history': { kind: 'shell', view: 'query-history' },
  'observability.overview': { kind: 'shell', view: 'observability' },
  'data.ingestion': { kind: 'shell', view: 'integrations' },
  // No es una hoja de SECTIONS — es la fila fija del pie (organización
  // activa), pero comparte el vocabulario de ids.
  organization: { kind: 'shell', view: 'organization' },
};

/** Destino de una entrada del sidebar, o `null` si aún no tiene pantalla. */
export function platformNavTarget(id: string, slug: string): PlatformNavTarget | null {
  const entry = TARGETS[id];
  if (!entry) return null;
  return typeof entry === 'function' ? entry(slug) : entry;
}

/** `true` si la entrada navega a algún sitio. Lo consume PlatformSidebar
 *  para deshabilitar las hojas que todavía no llevan a ninguna parte. */
export function isPlatformNavEnabled(id: string): boolean {
  return id in TARGETS;
}

/** El id de nav que corresponde a una vista interna del shell — la dirección
 *  inversa, para que el shell pueda decir qué entrada resaltar. Devuelve
 *  `null` (no `undefined`) cuando la vista actual no vive en el sidebar: en
 *  ese contrato `null` significa "controlado, nada activo" y evita que el
 *  resaltado se quede pegado a lo último que se pulsó. */
export function platformNavIdForShellView(view: string): string | null {
  for (const [id, entry] of Object.entries(TARGETS)) {
    if (typeof entry !== 'function' && entry.kind === 'shell' && entry.view === view) return id;
  }
  return null;
}
