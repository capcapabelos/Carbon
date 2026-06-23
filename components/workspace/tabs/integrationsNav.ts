// components/workspace/tabs/integrationsNav.ts
// ═══════════════════════════════════════════════════════════════════
// Session-persisted deep-link state for the Integrations (Data Connection)
// tab. Extracted from IntegrationsTab so surfaces that navigate INTO it —
// the WorkspaceShell recents replay, the openProjectFile dispatcher — can
// prime the deep-link WITHOUT importing the heavy, code-split IntegrationsTab
// component. IntegrationsTab reads this on mount (restoreIntNav) and lands on
// the requested sub-view (source overview, edit-syncs, a table export's
// detail, …) instead of the persisted session default.
// ═══════════════════════════════════════════════════════════════════

const IT_SESSION_KEY = 'integrations_tab_nav';

export interface IntNavState {
  activeView: string;
  integrationId: string | null;
  credentialId: string | null;
  /** Deep-link only: land SourceDetailView on this tab (e.g. 'edit-syncs'). */
  detailTab?: string | null;
  /** Deep-link only: auto-focus this sync (its project_files id) in Edit syncs. */
  focusSyncId?: string | null;
  /** Deep-link only: open this table export's detail view (its project_files id). */
  openExportFileId?: string | null;
}

export function saveIntNav(state: IntNavState) {
  try { sessionStorage.setItem(IT_SESSION_KEY, JSON.stringify(state)); } catch {}
}

export function restoreIntNav(): IntNavState | null {
  try {
    const raw = sessionStorage.getItem(IT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.activeView === 'string') return parsed;
  } catch {}
  return null;
}

/** Public deep-link helper: writes the IntegrationsTab session state so that
 *  the next time the tab mounts it lands directly on the requested view.
 *  Callers should call this BEFORE navigating to type:'integrations'. */
export function prepareIntegrationsDeepLink(state: { activeView: string; integrationId?: string | null; credentialId?: string | null; detailTab?: string | null; focusSyncId?: string | null; openExportFileId?: string | null }) {
  saveIntNav({
    activeView: state.activeView,
    integrationId: state.integrationId ?? null,
    credentialId: state.credentialId ?? null,
    detailTab: state.detailTab ?? null,
    focusSyncId: state.focusSyncId ?? null,
    openExportFileId: state.openExportFileId ?? null,
  });
}
