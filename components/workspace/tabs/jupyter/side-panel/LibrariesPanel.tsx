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

import React, { useCallback, useMemo, useState } from 'react';
import { Search, Package, Check, RotateCcw, AlertTriangle, History, Download } from 'lucide-react';
import sp from './sidePanel.module.css';
import type { RailPanelBodyProps } from './panels';
import { useEnvironment } from './environment/useEnvironment';
import { useBaselineLibraries } from './environment/useBaselineLibraries';
import HistoryPopover from './environment/HistoryPopover';
import { parseLock, type Library, type LibrarySource } from '@/lib/notebooks/environments/parseLock';
import { IN_FLIGHT_STATUSES } from '@/lib/notebooks/environments/types';
import { openFileInLab } from '@/lib/jupyter/lab-bridge';

// Files materialized by jupyterhub_config.py:_materialize_env_files
// at every named-server spawn. Paths are RELATIVE to the user's
// notebook_dir on the user-server (= /workspace/<ws>/<nb>/), which
// is what JupyterLab's docmanager:open expects.
const MANIFEST_PATH = 'manifest.yaml';
const LOCKFILE_PATH = 'lock.yaml';

export default function LibrariesPanel({ notebookId }: RailPanelBodyProps) {
  const { environment, error: envError, reload } = useEnvironment(notebookId);
  const baseline = useBaselineLibraries();

  // Default tab = pypi. In baseline mode that's where every library
  // lives (pip-installed at Docker build time). In post-Build mode
  // it's still meaningful (any pip: section in the manifest lands
  // here) and the user can click Conda when they want the conda-forge
  // view. Reverses the previous "Conda RECOMMENDED" default which
  // showed empty on every fresh notebook.
  const [source, setSource] = useState<LibrarySource>('pypi');
  const [query, setQuery] = useState('');
  // Phase 6 — history popover state. Open from a small icon next
  // to Refresh; the popover does its own click-out + ESC handling.
  const [historyOpen, setHistoryOpen] = useState(false);

  // Resolve the library list:
  //   · If the notebook has a per-notebook lock, parse it (the
  //     authoritative `.env/` content).
  //   · Otherwise fall back to the Hub baseline image manifest —
  //     these are the packages the kernel can actually `import`
  //     today (pre-Build), surfaced as a `pypi`-tagged list.
  // parseLock is pure; useMemo keeps it cheap on every search-box
  // keystroke. The same goes for the baseline branch.
  const isBaseline = !environment?.lockYaml;
  const libraries = useMemo<Library[]>(() => {
    if (environment?.lockYaml) {
      return parseLock(environment.lockYaml);
    }
    return baseline.libraries;
  }, [environment?.lockYaml, baseline.libraries]);

  // Source filter is always active. Baseline libraries are all
  // tagged 'pypi' (pip-installed at Docker build time), so the
  // PyPi tab shows every baseline package and the Conda tab shows
  // empty + an educational hint. Post-Build the lockfile carries
  // real conda/pypi labels and both tabs populate from the lock.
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
  // Lockfile is gated by environment.lockYaml because lock.yaml only
  // exists on disk after the first successful build (no build →
  // lock_yaml NULL in DB → pre_spawn_hook removes any stale file).
  const openManifestInLab = useCallback(() => {
    if (!notebookId) return;
    openFileInLab({ path: MANIFEST_PATH });
  }, [notebookId]);

  const openLockfileInLab = useCallback(() => {
    if (!notebookId || !environment?.lockYaml) return;
    openFileInLab({ path: LOCKFILE_PATH });
  }, [notebookId, environment?.lockYaml]);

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
          ) : isBaseline && libraries.length > 0 ? (
            <span
              className={sp.libHeaderCount}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontStyle: 'italic',
                opacity: 0.85,
              }}
              title="These libraries come from the Hub baseline image (pre-installed, available to every notebook). Run a Build to customize this notebook's environment."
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
            disabled={!environment?.lockYaml}
            title={
              environment?.lockYaml
                ? 'Open lock.yaml in JupyterLab'
                : 'No lockfile yet — run a build first'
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

      {/* Env fetch errors only — manifest-edit error path will
          come back when we wire the new flow. */}
      {envError && (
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
          {envError}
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
              // Loading (initial baseline fetch)
              if (libraries.length === 0 && isBaseline && baseline.loading) {
                return 'Loading…';
              }
              // Search miss (libraries exist, just not matching the query)
              if (libraries.length > 0 && query.trim()) {
                return 'No libraries match';
              }
              // Baseline + Conda tab — empty by design (everything is PyPi)
              if (isBaseline && source === 'conda') {
                return 'No conda packages yet';
              }
              // Baseline + PyPi but empty fetch
              if (isBaseline && libraries.length === 0) {
                return 'No baseline libraries';
              }
              // Post-build + no lock entries for this tab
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
              if (isBaseline && source === 'conda') {
                return 'Conda-forge packages will appear here after your first Build.';
              }
              if (isBaseline && libraries.length === 0) {
                return 'Could not load baseline image manifest. Hub may still be deploying.';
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

