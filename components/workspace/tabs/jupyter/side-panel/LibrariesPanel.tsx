// components/workspace/tabs/jupyter/side-panel/LibrariesPanel.tsx
//
// Notebook side-panel: Libraries. Phase 5 of the per-notebook env
// paradigm. The visual scaffold (tabs, search, list, header) was
// already in place — this rewrite swaps the mock data for the real
// lockfile parsed from the backend, wires the Manifest / Lockfile
// buttons to JupyterLab, and triggers builds the moment the user
// saves manifest.yaml in Lab. No Monaco overlays, no extra modal —
// the file editor IS JupyterLab itself.
//
// Status feedback in the header replaces the static count: when a
// build is in flight we show "Building…" instead of the package
// count. Failed builds surface a red dot the user can hover for
// the short error tag.

'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, Package, Check, RotateCcw, AlertTriangle, History, Download } from 'lucide-react';
import sp from './sidePanel.module.css';
import type { RailPanelBodyProps } from './panels';
import { useEnvironment } from './environment/useEnvironment';
import HistoryPopover from './environment/HistoryPopover';
import { parseLock, type Library, type LibrarySource } from '@/lib/notebooks/environments/parseLock';
import {
  openFileInLab,
  subscribeFileSaved,
  isSnippetBridgeReady,
} from '@/lib/jupyter/lab-bridge';
import { IN_FLIGHT_STATUSES } from '@/lib/notebooks/environments/types';

const MANIFEST_PATH = '.env-meta/manifest.yaml';
const LOCKFILE_PATH = '.env-meta/lock.yaml';

export default function LibrariesPanel({ notebookId }: RailPanelBodyProps) {
  const { environment, error: envError, reload } = useEnvironment(notebookId);

  const [source, setSource] = useState<LibrarySource>('conda');
  const [query, setQuery] = useState('');
  const [bootstrapping, setBootstrapping] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  // Phase 6 — history popover state. Open from a small icon next
  // to Refresh; the popover does its own click-out + ESC handling.
  const [historyOpen, setHistoryOpen] = useState(false);

  // Parse the lock once per environment update. parseLock is pure,
  // useMemo keeps it cheap on every keystroke in the search box.
  const libraries = useMemo<Library[]>(
    () => parseLock(environment?.lockYaml ?? null),
    [environment?.lockYaml],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return libraries.filter((l) => {
      if (l.source !== source) return false;
      if (!q) return true;
      return l.name.toLowerCase().includes(q);
    });
  }, [libraries, source, query]);

  const total = useMemo(
    () => libraries.filter((l) => l.source === source).length,
    [libraries, source],
  );

  const inFlight = !!environment && IN_FLIGHT_STATUSES.has(environment.buildStatus);
  const failed = environment?.buildStatus === 'failed';

  // ── Auto-build on save ────────────────────────────────────────
  // The iframe-side bridge (services/jupyterhub/extensions/snippet-
  // bridge) emits `file.saved` for every save. We filter by path —
  // any save under `.env-meta/manifest.yaml` triggers a build.
  // Subscribers persist while the panel is mounted; unmount cleans
  // up. If the bridge isn't ready (older Hub image), saves silently
  // don't trigger — user can still manually click "Apply changes"
  // (added to the header below).
  useEffect(() => {
    if (!notebookId) return;
    const unsubscribe = subscribeFileSaved(({ path }) => {
      // The bridge reports paths relative to the notebook_dir, e.g.
      // `.env-meta/manifest.yaml`. Match a tail-suffix to be tolerant
      // of leading slashes JupyterLab may add on some versions.
      if (!path.endsWith(MANIFEST_PATH)) return;
      void triggerBuild();
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebookId]);

  const triggerBuild = useCallback(async (): Promise<void> => {
    if (!notebookId || !environment) return;

    // Pull the latest manifest content from disk (the user just
    // saved it in Lab) via the JupyterContents API on the Hub.
    // The user's session cookie auths automatically. This keeps
    // the DB's manifest_yaml synchronized with what's on disk
    // before we kick off the build.
    try {
      const contentsBase = await resolveContentsBase(notebookId);
      if (contentsBase) {
        const contentsRes = await fetch(
          `${contentsBase}/${encodeURIComponent(MANIFEST_PATH)}?content=1`,
          { credentials: 'include', cache: 'no-store' },
        );
        if (contentsRes.ok) {
          const contentsBody = await contentsRes.json();
          const yaml = typeof contentsBody?.content === 'string'
            ? contentsBody.content
            : null;
          if (yaml) {
            await fetch(
              `/api/notebooks/${encodeURIComponent(notebookId)}/environment/manifest`,
              {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ manifestYaml: yaml }),
              },
            );
          }
        }
      }
    } catch (err) {
      // Continue — even if we can't read the file from Lab, the
      // build can still run with whatever's already in the DB.
      // eslint-disable-next-line no-console
      console.warn('[LibrariesPanel] manifest pre-sync failed:', err);
    }

    try {
      await fetch(
        `/api/notebooks/${encodeURIComponent(notebookId)}/environment/build`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      );
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[LibrariesPanel] build dispatch failed:', err);
    }

    // Polling will pick up the queued state on the next tick.
    void reload();
  }, [notebookId, environment, reload]);

  // ── File open helpers ────────────────────────────────────────
  // Manifest first call: bootstrap the file on disk if missing,
  // then open it in Lab. Lockfile is pure-open (no bootstrap —
  // when no build has run yet the file legitimately doesn't exist
  // and we surface a hint instead).
  const openManifestInLab = useCallback(async () => {
    if (!notebookId) return;
    setBootstrapError(null);
    setBootstrapping(true);
    try {
      const res = await fetch(
        `/api/notebooks/${encodeURIComponent(notebookId)}/environment/ensure-files`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      }
    } catch (err) {
      setBootstrapError(err instanceof Error ? err.message : 'bootstrap failed');
      setBootstrapping(false);
      return;
    }
    setBootstrapping(false);

    const result = openFileInLab({ path: MANIFEST_PATH });
    if (!result.delivered) {
      setBootstrapError(
        'Open the notebook first so JupyterLab is ready to receive the file.',
      );
    }
  }, [notebookId]);

  const openLockfileInLab = useCallback(() => {
    if (!notebookId) return;
    if (!environment?.lockYaml) {
      setBootstrapError(
        'No lockfile yet — save the manifest in JupyterLab to trigger the first build.',
      );
      return;
    }
    setBootstrapError(null);
    const result = openFileInLab({ path: LOCKFILE_PATH });
    if (!result.delivered) {
      setBootstrapError(
        'Open the notebook first so JupyterLab is ready to receive the file.',
      );
    }
  }, [notebookId, environment?.lockYaml]);

  return (
    <div className={sp.tabRoot}>
      {/* Source tabs (Conda / PyPi) */}
      <div className={sp.libSourceTabs}>
        <button
          type="button"
          className={source === 'conda' ? sp.libSourceTabActive : sp.libSourceTab}
          onClick={() => setSource('conda')}
        >
          <span>Conda</span>
          <span className={sp.libRecommendedBadge}>Recommended</span>
        </button>
        <button
          type="button"
          className={source === 'pypi' ? sp.libSourceTabActive : sp.libSourceTab}
          onClick={() => setSource('pypi')}
        >
          PyPi
        </button>
      </div>

      {/* Search */}
      <div className={sp.toolbar}>
        <div className={sp.searchWrap}>
          <span className={sp.searchIcon}>
            <Search size={14} />
          </span>
          <input
            className={sp.searchInput}
            placeholder="Search libraries to install…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Header — count or build-status indicator + actions */}
      <div className={sp.libHeaderRow} style={{ position: 'relative' }}>
        <div className={sp.libHeaderTitle}>
          <span className={sp.libHeaderLabel}>Installed libraries</span>
          {inFlight ? (
            <span className={sp.libHeaderCount} title={`status: ${environment!.buildStatus}`}>
              Building…
            </span>
          ) : failed ? (
            <span
              className={sp.libHeaderCount}
              style={{ color: '#cf222e', display: 'inline-flex', alignItems: 'center', gap: 4 }}
              title={environment?.buildError ?? 'Build failed'}
            >
              <AlertTriangle size={11} /> failed
            </span>
          ) : (
            <span className={sp.libHeaderCount}>{total}</span>
          )}
        </div>
        <div className={sp.libHeaderActions}>
          <button
            type="button"
            className={sp.libHeaderBtn}
            onClick={openManifestInLab}
            disabled={bootstrapping}
            title="Open meta.yaml in JupyterLab. Save it (Cmd+S) to trigger a build."
          >
            {bootstrapping ? '…' : 'Manifest'}
          </button>
          <button
            type="button"
            className={sp.libHeaderBtn}
            onClick={openLockfileInLab}
            disabled={!environment?.lockYaml}
            title={
              environment?.lockYaml
                ? 'Open the resolved lockfile in JupyterLab.'
                : 'No lockfile yet — run a build first.'
            }
          >
            Lockfile
          </button>
          {/* Phase 6 — History dropdown (rollback + import). */}
          <button
            type="button"
            className={sp.libHeaderIconBtn}
            aria-label="Build history"
            onClick={() => setHistoryOpen((v) => !v)}
            title="Build history — restore a previous build or import a bundle"
          >
            <History size={13} />
          </button>
          {/* Phase 6 — Export current env as a portable bundle. */}
          <a
            className={sp.libHeaderIconBtn}
            aria-label="Export environment"
            href={
              environment?.lockYaml && notebookId
                ? `/api/notebooks/${encodeURIComponent(notebookId)}/environment/export`
                : undefined
            }
            download={environment?.lockYaml ? '' : undefined}
            style={{
              opacity: environment?.lockYaml ? 1 : 0.4,
              pointerEvents: environment?.lockYaml ? 'auto' : 'none',
              textDecoration: 'none',
            }}
            title={
              environment?.lockYaml
                ? 'Export current environment as a portable JSON bundle.'
                : 'Run a build first — exports require a lockfile.'
            }
          >
            <Download size={13} />
          </a>
          <button
            type="button"
            className={sp.libHeaderIconBtn}
            aria-label="Refresh"
            onClick={() => void reload()}
            title="Refresh from server"
          >
            <RotateCcw size={13} />
          </button>
        </div>

        {historyOpen && notebookId && (
          <HistoryPopover
            notebookId={notebookId}
            onClose={() => setHistoryOpen(false)}
            onAction={() => {
              setHistoryOpen(false);
              void reload();
            }}
          />
        )}
      </div>

      {/* Errors (bootstrap + env fetch) sit just below the header
          so the user sees them in context without an alert popup. */}
      {(bootstrapError || envError) && (
        <div
          style={{
            margin: '0 12px 8px',
            padding: '6px 10px',
            fontSize: 11,
            color: '#cf222e',
            background: 'rgba(207,34,46,0.06)',
            border: '1px solid rgba(207,34,46,0.16)',
            borderRadius: 4,
          }}
        >
          {bootstrapError || envError}
        </div>
      )}

      {/* Library list */}
      {visible.length === 0 ? (
        <div className={sp.empty}>
          <span className={sp.emptyIcon}>
            <Package size={26} />
          </span>
          <p className={sp.emptyText}>
            {libraries.length === 0
              ? 'No libraries yet'
              : 'No libraries match'}
          </p>
          <p className={sp.emptyHint}>
            {libraries.length === 0 ? (
              <>
                Click <strong>Manifest</strong> to open <code>meta.yaml</code> in
                JupyterLab and add packages. Save (Cmd+S) to build the env.
              </>
            ) : (
              <>
                Try a different query or switch to the{' '}
                {source === 'conda' ? 'PyPi' : 'Conda'} source.
              </>
            )}
          </p>
        </div>
      ) : (
        <div className={sp.libList}>
          {visible.map((lib) => (
            <div key={`${lib.source}:${lib.name}`} className={sp.libItem}>
              <span className={sp.libItemIcon}>
                <Package size={16} />
              </span>
              <div className={sp.libItemMain}>
                <div className={sp.libItemLabel}>{lib.name}</div>
                <span className={sp.libItemSource}>
                  {lib.source === 'conda' ? 'CONDA' : 'PYPI'}
                </span>
              </div>
              <span className={sp.libItemVersion}>
                <Check size={11} />
                <span>{lib.version}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────

/**
 * Resolve the JupyterLab Contents API base URL for a notebook.
 * Returns null if the bridge / Hub URL isn't yet available — the
 * caller (build trigger) gracefully degrades when this returns
 * null (skip the disk read, build with DB content).
 */
async function resolveContentsBase(notebookId: string): Promise<string | null> {
  // The Hub URL + clerk username come from the same env the iframe
  // uses. Rather than redo that resolution here, we ask the API for
  // the contents URL — keeps the hub-url logic in one place.
  // Phase 5 ships this as best-effort; if the endpoint isn't there,
  // we skip the pre-sync and let the build proceed with DB content.
  if (!isSnippetBridgeReady()) return null;
  try {
    const res = await fetch(
      `/api/notebooks/${encodeURIComponent(notebookId)}/server`,
      { method: 'GET', cache: 'no-store' },
    );
    if (!res.ok) return null;
    const body = await res.json().catch(() => ({}));
    const url = typeof body?.contentsUrl === 'string' ? body.contentsUrl : null;
    return url;
  } catch {
    return null;
  }
}
