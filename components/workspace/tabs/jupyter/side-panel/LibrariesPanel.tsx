// components/workspace/tabs/jupyter/side-panel/LibrariesPanel.tsx
//
// Notebook side-panel: Libraries. Lists installed Python packages
// available in the active kernel. Two sources — Conda (recommended)
// and PyPi — exposed as top-level tabs. Visual scaffold for now;
// the hub-bridge phase will hydrate the list from the user server's
// environment manager and wire Manifest / Lockfile actions.

'use client';

import React, { useMemo, useState } from 'react';
import {
  Search, Package, Check, RotateCcw,
} from 'lucide-react';
import sp from './sidePanel.module.css';
import type { RailPanelBodyProps } from './panels';

type LibrarySource = 'conda' | 'pypi';

interface LibraryEntry {
  name: string;
  version: string;
  source: LibrarySource;
}

const MOCK_LIBRARIES: readonly LibraryEntry[] = [
  { name: '_libgcc_mutex',        version: '0.1',    source: 'conda' },
  { name: '_openmp_mutex',        version: '5.1',    source: 'conda' },
  { name: '_python_abi3_support', version: '1.0',    source: 'conda' },
  { name: 'aiobotocore',          version: '3.6.0',  source: 'conda' },
  { name: 'aiohappyeyeballs',     version: '2.6.1',  source: 'conda' },
  { name: 'aiohttp',              version: '3.13.5', source: 'conda' },
  { name: 'aioitertools',         version: '0.13.0', source: 'conda' },
  { name: 'aiosignal',            version: '1.4.0',  source: 'conda' },
  { name: 'arrow',                version: '1.4.0',  source: 'conda' },
];

export default function LibrariesPanel(_props: RailPanelBodyProps) {
  const [source, setSource] = useState<LibrarySource>('conda');
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MOCK_LIBRARIES.filter((l) => {
      if (l.source !== source) return false;
      if (!q) return true;
      return l.name.toLowerCase().includes(q);
    });
  }, [source, query]);

  const total = useMemo(
    () => MOCK_LIBRARIES.filter((l) => l.source === source).length,
    [source],
  );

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

      {/* Installed-libs header row */}
      <div className={sp.libHeaderRow}>
        <div className={sp.libHeaderTitle}>
          <span className={sp.libHeaderLabel}>Installed libraries</span>
          <span className={sp.libHeaderCount}>{total}</span>
        </div>
        <div className={sp.libHeaderActions}>
          <button type="button" className={sp.libHeaderBtn}>Manifest</button>
          <button type="button" className={sp.libHeaderBtn}>Lockfile</button>
          <button
            type="button"
            className={sp.libHeaderIconBtn}
            aria-label="Refresh"
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      {/* Library list */}
      {visible.length === 0 ? (
        <div className={sp.empty}>
          <span className={sp.emptyIcon}>
            <Package size={26} />
          </span>
          <p className={sp.emptyText}>No libraries match</p>
          <p className={sp.emptyHint}>
            Try a different query or switch to the {source === 'conda' ? 'PyPi' : 'Conda'} source.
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
