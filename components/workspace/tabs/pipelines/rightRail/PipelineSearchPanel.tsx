// components/workspace/tabs/pipelines/rightRail/PipelineSearchPanel.tsx
// Right-rail "Search pipeline" tool. Matches a free-text query against
// the live node graph (via usePipelineSearchNodes) and lets the user
// step through hits — each step selects + centres the canvas on the
// node through useGoToNode. No data fetching: the canvas context
// already exposes everything this panel renders.

import { useEffect, useMemo, useState } from 'react';
import { Search, SlidersHorizontal, ChevronUp, ChevronDown } from 'lucide-react';
import {
  usePipelineSearchNodes,
  useGoToNode,
  useSetSearchMatches,
  type PipelineSearchNode,
} from '../pipelineCanvasContext';
import type { RailPanelProps } from './panels';
import { VARIANT_LABEL, renderArtifactGlyph } from './artifactGlyph';
import styles from './pipelineSearchPanel.module.css';

export function PipelineSearchPanel(_props: RailPanelProps) {
  const nodes = usePipelineSearchNodes();
  const goToNode = useGoToNode();
  const setSearchMatches = useSetSearchMatches();

  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  // Which hit the ▲/▼ nav (and last click) is parked on.
  const [activeIndex, setActiveIndex] = useState(0);

  const trimmed = query.trim();

  const results = useMemo<PipelineSearchNode[]>(() => {
    if (!trimmed) return [];
    const needle = caseSensitive ? trimmed : trimmed.toLowerCase();
    return nodes.filter((n) => {
      const hay = caseSensitive ? n.label : n.label.toLowerCase();
      return hay.includes(needle);
    });
  }, [nodes, trimmed, caseSensitive]);

  // Keep the cursor in range as the result set shrinks/grows under it.
  useEffect(() => {
    setActiveIndex((i) => (results.length === 0 ? 0 : Math.min(i, results.length - 1)));
  }, [results.length]);

  // Mirror the live match set onto the canvas so hits get painted amber
  // and everything else dims. `results` re-derives whenever the live graph
  // changes (not only on keystrokes), so this can re-fire on unrelated
  // canvas churn — `setSearchMatches` de-dupes by membership to keep those
  // republishes free.
  useEffect(() => {
    setSearchMatches(results.map((r) => r.id));
  }, [results, setSearchMatches]);

  // Clear the canvas highlight when the panel unmounts (rail closed or
  // swapped to another tool) so a stale search doesn't keep the graph
  // dimmed behind the next panel.
  useEffect(() => () => setSearchMatches(null), [setSearchMatches]);

  const jumpTo = (index: number) => {
    if (results.length === 0) return;
    const wrapped = (index + results.length) % results.length;
    setActiveIndex(wrapped);
    goToNode(results[wrapped].id);
  };

  const hasQuery = trimmed.length > 0;

  return (
    <aside className={styles.panel} aria-label="Search pipeline">
      <header className={styles.header}>
        <h2 className={styles.title}>Search pipeline</h2>
      </header>

      <div className={styles.controls}>
        <div className={styles.searchRow}>
          <span className={styles.searchField}>
            <Search size={13} className={styles.searchIcon} />
            <input
              type="text"
              className={styles.searchInput}
              placeholder="Search term"
              aria-label="Search term"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus
            />
          </span>
          <button
            type="button"
            className={`${styles.optionsBtn} ${caseSensitive ? styles.optionsBtnActive : ''}`}
            aria-label="Case-sensitive search"
            aria-pressed={caseSensitive}
            title={caseSensitive ? 'Case-sensitive: on' : 'Case-sensitive: off'}
            onClick={() => setCaseSensitive((v) => !v)}
          >
            <SlidersHorizontal size={14} />
          </button>
        </div>

        <div className={styles.resultsBar}>
          <span className={styles.resultsCount}>
            {results.length} result{results.length === 1 ? '' : 's'}
          </span>
          <div className={styles.navGroup}>
            <button
              type="button"
              className={styles.navBtn}
              aria-label="Previous result"
              disabled={results.length === 0}
              onClick={() => jumpTo(activeIndex - 1)}
            >
              <ChevronUp size={14} />
            </button>
            <button
              type="button"
              className={styles.navBtn}
              aria-label="Next result"
              disabled={results.length === 0}
              onClick={() => jumpTo(activeIndex + 1)}
            >
              <ChevronDown size={14} />
            </button>
          </div>
        </div>
      </div>

      <div className={styles.list}>
        {!hasQuery ? (
          <EmptyState
            kind="idle"
            title="Enter a query above to search"
          />
        ) : results.length === 0 ? (
          <EmptyState
            kind="empty"
            title="No matching nodes"
            hint="Nothing on the canvas matches this term."
          />
        ) : (
          results.map((n, i) => (
            <ResultRow
              key={n.id}
              node={n}
              active={i === activeIndex}
              onClick={() => {
                setActiveIndex(i);
                goToNode(n.id);
              }}
            />
          ))
        )}
      </div>
    </aside>
  );
}

function ResultRow({
  node,
  active,
  onClick,
}: {
  node: PipelineSearchNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`${styles.row} ${active ? styles.rowActive : ''}`}
      onClick={onClick}
    >
      <span className={styles.rowIcon} style={{ background: `${node.color}1A` }}>
        {renderArtifactGlyph(node, 14)}
      </span>
      <span className={styles.rowName} title={node.label}>{node.label}</span>
      <span className={styles.rowKind}>{VARIANT_LABEL[node.variant]}</span>
    </button>
  );
}

function EmptyState({
  kind,
  title,
  hint,
}: {
  kind: 'idle' | 'empty';
  title: string;
  hint?: string;
}) {
  return (
    <div className={styles.emptyState}>
      <Search size={30} className={styles.emptyIcon} aria-hidden />
      <p className={styles.emptyTitle}>{title}</p>
      {hint && <p className={styles.emptyHint}>{hint}</p>}
      {kind === 'idle' && (
        <p className={styles.emptyHint}>
          Search across datasets, transforms, joins, models and outputs.
        </p>
      )}
    </div>
  );
}
