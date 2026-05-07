// components/workspace/tabs/jupyter/side-panel/LibrariesPanel.tsx
//
// Notebook side-panel: Libraries. Phase 5 of the per-notebook env
// paradigm. The visual scaffold (tabs, search, list, header) is in
// place; the lockfile parsed from the backend feeds the list, and
// the History popover handles rollback / import.
//
// Manifest and Lockfile buttons are intentional NO-OP CARCASES at
// the moment: the previous implementation (POST ensure-files →
// Tornado writes the file → JupyterLab opens it via contents API
// + auto-build-on-save listener) hit four orthogonal failure modes
// in production (allow_hidden default, contents API path encoding,
// bridge ready timing, manifest pre-sync race). We're rebuilding
// the manifest-edit flow from scratch — the buttons stay visible
// to preserve the panel's chrome but do nothing on click.

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, Package, Check, RotateCcw, AlertTriangle, History, Download } from 'lucide-react';
import sp from './sidePanel.module.css';
import type { RailPanelBodyProps } from './panels';
import { useEnvironment } from './environment/useEnvironment';
import { useBaselineLibraries } from './environment/useBaselineLibraries';
import HistoryPopover from './environment/HistoryPopover';
import { parseLock, type Library, type LibrarySource } from '@/lib/notebooks/environments/parseLock';
import { IN_FLIGHT_STATUSES } from '@/lib/notebooks/environments/types';
import { openFileInLab, subscribeFileSaved } from '@/lib/jupyter/lab-bridge';

// Files materialized by jupyterhub_config.py:_materialize_env_files
// at every named-server spawn. Paths are RELATIVE to the user's
// notebook_dir on the user-server (= /workspace/<ws>/<nb>/), which
// is what JupyterLab's docmanager:open expects.
const MANIFEST_PATH = 'manifest.yaml';
// `environment.lock` (not `lock.yaml`): the post-Build content is
// micromamba's @EXPLICIT format — comments + a directive + URLs —
// which isn't valid YAML. `.lock` is the conda/mamba/Poetry/Pipenv
// convention. Stays in sync with the Hub-side path.
const LOCKFILE_PATH = 'environment.lock';

export default function LibrariesPanel({ notebookId }: RailPanelBodyProps) {
  const { environment, error: envError, reload } = useEnvironment(notebookId);
  const baseline = useBaselineLibraries();

  // Default to PyPi tab — every baseline library is pip-installed,
  // so that's where they all live until the user runs a Build with
  // conda packages in the manifest.
  const [source, setSource] = useState<LibrarySource>('pypi');
  const [query, setQuery] = useState('');
  // Phase 6 — history popover state. Open from a small icon next
  // to Refresh; the popover does its own click-out + ESC handling.
  const [historyOpen, setHistoryOpen] = useState(false);
  // Save-as-Apply state. `applying` covers the brief window between
  // the user hitting Cmd+S in JupyterLab and the env-builder picking
  // up the dispatched job (after which `inFlight` from the build
  // status takes over the visual indicator).
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  // When the notebook has a per-notebook lock, that's the truth.
  // Otherwise fall back to the Hub's published baseline list — the
  // packages that any kernel using the baseline image (= every
  // notebook without a Build yet) can `import` right now.
  //
  // Source of baseline data: Supabase singleton row populated by
  // jupyterhub_config.py at Hub boot. Same-origin fetch via
  // /api/notebooks/baseline-libraries; no CORS, no Hub auth.
  const isBaseline = !environment?.lockYaml;
  const libraries = useMemo<Library[]>(() => {
    if (environment?.lockYaml) {
      return parseLock(environment.lockYaml);
    }
    return baseline.libraries;
  }, [environment?.lockYaml, baseline.libraries]);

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

  // ── Manifest / Lockfile open handlers ──
  // Both files are materialized at spawn time by the Hub's
  // pre_spawn_hook (jupyterhub_config.py:_materialize_env_files),
  // which seeds them from notebook_environments in Supabase. By the
  // time the panel is rendered the files exist on disk — clicking
  // is a single postMessage to the iframe, no bootstrap, no fetch.
  //
  // Lockfile is gated by environment.lockYaml because environment.lock only
  // exists on disk after the first successful build (no build →
  // lock_yaml NULL in DB → pre_spawn_hook removes any stale file).
  const openManifestInLab = useCallback(() => {
    if (!notebookId) return;
    openFileInLab({ path: MANIFEST_PATH });
  }, [notebookId]);

  // Lockfile button is enabled regardless of `environment.lockYaml`.
  // The pre_spawn_hook materializes <notebook_dir>/environment.lock from
  // either (a) the real lock in the DB, or (b) a synthetic baseline
  // snapshot from `node_baseline_libraries` when there's no Build
  // yet. Either way the file exists post-spawn.
  const openLockfileInLab = useCallback(() => {
    if (!notebookId) return;
    openFileInLab({ path: LOCKFILE_PATH });
  }, [notebookId]);

  // ── Save-as-Apply ──
  // When the user hits Cmd+S on manifest.yaml in JupyterLab, the
  // iframe extension emits `file.saved`. We POST to /apply which
  // server-side reads the fresh content via the contents API,
  // validates, persists to DB, and dispatches a build.
  //
  // Debounced: rapid sequences (Cmd+S Cmd+S) collapse into a single
  // request after 500ms of silence. The env-builder also dedups by
  // manifest_hash, so duplicate content is cheap; debounce just
  // saves a roundtrip.
  const applyManifest = useCallback(async () => {
    if (!notebookId) return;
    setApplying(true);
    setApplyError(null);
    try {
      const res = await fetch(
        `/api/notebooks/${encodeURIComponent(notebookId)}/environment/apply`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        // 409 (build_already_in_flight) is benign here — the manifest
        // PUT already landed; the in-flight build will pick up the
        // new content if it hasn't started solving yet, or the next
        // build will. Surface as a soft warning, not a hard error.
        if (res.status === 409) {
          setApplyError(
            'A build is already running. Your changes will apply on the next build.',
          );
        } else if (res.status === 400 && body?.error === 'invalid_manifest') {
          const issues = Array.isArray(body.validationIssues)
            ? body.validationIssues
                .filter((i: { severity?: string }) => i?.severity === 'error')
                .map((i: { message?: string }) => i?.message)
                .filter(Boolean)
                .join('; ')
            : '';
          setApplyError(`Manifest invalid: ${issues || 'unknown error'}`);
        } else if (res.status === 429 && body?.error === 'quota_exceeded') {
          setApplyError(`Quota exceeded: ${body.quota?.kind ?? 'unknown'}`);
        } else {
          throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
        }
      }
      void reload();
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : 'Apply failed');
    } finally {
      setApplying(false);
    }
  }, [notebookId, reload]);

  const applyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!notebookId) return;
    const unsubscribe = subscribeFileSaved(({ path }) => {
      // The bridge reports paths relative to the notebook_dir. Match
      // tail-suffix to be tolerant of leading slashes some Lab
      // versions add.
      if (!path.endsWith(MANIFEST_PATH)) return;
      // Debounce: clear any pending apply, schedule a fresh one.
      if (applyTimerRef.current) clearTimeout(applyTimerRef.current);
      applyTimerRef.current = setTimeout(() => {
        applyTimerRef.current = null;
        void applyManifest();
      }, 500);
    });
    return () => {
      unsubscribe();
      if (applyTimerRef.current) {
        clearTimeout(applyTimerRef.current);
        applyTimerRef.current = null;
      }
    };
  }, [notebookId, applyManifest]);

  return (
    <div className={sp.tabRoot}>
      {/* Source tabs always visible. In baseline mode the Conda
          tab will be empty (educational hint guides the user); the
          PyPi tab shows every baseline library. Post-Build both
          tabs populate from the lockfile. */}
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
            placeholder="Search installed libraries…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Header — count or build-status indicator + actions */}
      <div className={sp.libHeaderRow} style={{ position: 'relative' }}>
        <div className={sp.libHeaderTitle}>
          <span className={sp.libHeaderLabel}>Installed libraries</span>
          {applying ? (
            <span
              className={sp.libHeaderCount}
              title="Reading manifest from Lab, persisting to DB, dispatching to env-builder…"
            >
              Applying…
            </span>
          ) : inFlight ? (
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
          ) : isBaseline && libraries.length > 0 ? (
            <span
              className={sp.libHeaderCount}
              style={{ fontStyle: 'italic', opacity: 0.85 }}
              title="Pre-installed in the Hub baseline image. Run a Build to customize this notebook's environment."
            >
              Baseline · {total}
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
            title="Open manifest.yaml in JupyterLab"
          >
            Manifest
          </button>
          <button
            type="button"
            className={sp.libHeaderBtn}
            onClick={openLockfileInLab}
            title={
              environment?.lockYaml
                ? 'Open environment.lock — reproducible micromamba lockfile'
                : 'Open environment.lock — current baseline image snapshot (read-only)'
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

      {/* Env fetch + apply errors. Apply errors (validation,
          quota, network) take priority — the user just hit Cmd+S
          and needs immediate feedback. envError is older state. */}
      {(applyError || envError) && (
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
          {applyError || envError}
        </div>
      )}

      {/* Library list */}
      {visible.length === 0 ? (
        <div className={sp.empty}>
          <span className={sp.emptyIcon}>
            <Package size={26} />
          </span>
          <p className={sp.emptyText}>
            {(() => {
              if (libraries.length === 0 && isBaseline && baseline.loading) {
                return 'Loading…';
              }
              if (libraries.length > 0 && query.trim()) {
                return 'No libraries match';
              }
              if (isBaseline && source === 'conda' && libraries.length > 0) {
                return 'No conda packages yet';
              }
              if (isBaseline && libraries.length === 0) {
                return 'Baseline manifest unavailable';
              }
              return 'No libraries yet';
            })()}
          </p>
          <p className={sp.emptyHint}>
            {(() => {
              if (libraries.length === 0 && isBaseline && baseline.loading) {
                return 'Fetching baseline image manifest…';
              }
              if (libraries.length > 0 && query.trim()) {
                return isBaseline
                  ? 'Try a different query.'
                  : `Try a different query or switch to the ${source === 'conda' ? 'PyPi' : 'Conda'} source.`;
              }
              if (isBaseline && source === 'conda' && libraries.length > 0) {
                return 'Conda-forge packages will appear here after your first Build.';
              }
              if (isBaseline && libraries.length === 0) {
                return 'The Hub may still be deploying. Refresh in a minute.';
              }
              return 'Run a build to populate this list.';
            })()}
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

