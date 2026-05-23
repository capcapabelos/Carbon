// components/workspace/tabs/pipelines/rightRail/PipelineOutputsPanel.tsx
// First subcomponent of the right-rail panel family. Reads outputs
// from `usePipelineOutputs` and renders one card per output node on
// the canvas. No internal data fetching — the panel only knows how
// to present what the canvas context already exposes.

import { useState } from 'react';
import { Search, Plus, Settings, Columns3, Check, AlertCircle } from 'lucide-react';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import {
  usePipelineOutputs,
  useSelectedOutput,
  type PipelineOutputSummary,
} from '../pipelineCanvasContext';
import type { PipelineOutputKind } from '../PipelineOutputNode';
import type { RailPanelProps } from './panels';
import { PipelineOutputDatasetDetail } from './PipelineOutputDatasetDetail';
import { PipelineOutputObjectTypeDetail } from './PipelineOutputObjectTypeDetail';
import styles from './pipelineOutputsPanel.module.css';

interface KindGlyph {
  icon: string;
  color: string;
  tint: string;
}

// Mirrors PipelineOutputNode KIND_META so cards visually echo the
// canvas nodes (same icon, same hue, same tint).
const KIND_GLYPH: Record<PipelineOutputKind, KindGlyph> = {
  dataset:     { icon: 'th-add',   color: '#2D8659', tint: 'rgba(45, 134, 89, 0.10)' },
  object_type: { icon: 'cube-add', color: '#E07B39', tint: 'rgba(224, 123, 57, 0.10)' },
};

export function PipelineOutputsPanel(_props: RailPanelProps) {
  const outputs = usePipelineOutputs();
  const { selected, setSelectedId } = useSelectedOutput();
  const [query, setQuery] = useState('');

  // Detail view — per-kind subcomponent. Both output kinds have a
  // rail-panel builder; the legacy in-canvas object_type modal
  // stays available via its own action but isn't the default
  // entry point anymore.
  if (selected) {
    const back = () => setSelectedId(null);
    if (selected.kind === 'dataset')     return <PipelineOutputDatasetDetail    output={selected} onBack={back} />;
    if (selected.kind === 'object_type') return <PipelineOutputObjectTypeDetail output={selected} onBack={back} />;
  }

  const filtered = (() => {
    const q = query.trim().toLowerCase();
    if (!q) return outputs;
    return outputs.filter((o) => o.name.toLowerCase().includes(q));
  })();

  return (
    <aside className={styles.panel} aria-label="Pipeline outputs">
      <header className={styles.header}>
        <h2 className={styles.title}>Pipeline outputs</h2>
        <div className={styles.headerActions}>
          <button type="button" className={styles.iconBtn} aria-label="Settings">
            <Settings size={14} />
          </button>
          <button type="button" className={styles.iconBtn} aria-label="View options">
            <Columns3 size={14} />
          </button>
          <button type="button" className={styles.addBtn} aria-label="Add output">
            <Plus size={13} />
            <span>Add</span>
          </button>
        </div>
      </header>

      <div className={styles.searchRow}>
        <Search size={13} className={styles.searchIcon} />
        <input
          type="text"
          className={styles.searchInput}
          placeholder="Search outputs…"
          aria-label="Search outputs"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className={styles.list}>
        {filtered.length === 0 ? (
          <EmptyState hasOutputs={outputs.length > 0} clearQuery={() => setQuery('')} />
        ) : (
          filtered.map((o) => (
            <OutputCard
              key={o.nodeId}
              output={o}
              onOpen={() => setSelectedId(o.outputId)}
            />
          ))
        )}
      </div>
    </aside>
  );
}

function OutputCard({ output, onOpen }: { output: PipelineOutputSummary; onOpen: () => void }) {
  const glyph = KIND_GLYPH[output.kind];
  // Object-type outputs let the user pick a custom icon + colour
  // through the detail view's IconColorPicker. When set, those wins
  // over the kind's default glyph here, on the canvas node, and on
  // every other surface that renders the output.
  const customIcon  = output.kind === 'object_type' ? output.iconName  : null;
  const customColor = output.kind === 'object_type' ? output.iconColor : null;
  const effectiveIcon  = customIcon  ?? glyph.icon;
  const effectiveColor = customColor ?? glyph.color;
  const effectiveTint  = customColor ? `${customColor}1A` : glyph.tint;
  const deployed = output.status === 'deployed';
  // Every output kind has a rail-panel detail view.
  const clickable = true;
  return (
    <article
      className={styles.card}
      onClick={clickable ? onOpen : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
    >
      <div className={styles.cardTop}>
        <span className={styles.iconBox} style={{ background: effectiveTint }}>
          {renderIconByName(effectiveIcon, 16, effectiveColor)}
        </span>
        <span className={styles.nameField} title={output.name}>
          {output.name}
        </span>
      </div>
      <div className={styles.cardMeta}>
        {deployed ? (
          <>
            <Check size={12} className={styles.metaIconOk} />
            <span>Deployed</span>
          </>
        ) : (
          <>
            <AlertCircle size={12} className={styles.metaIconWarn} />
            <span>Output will be created after first build</span>
          </>
        )}
      </div>
    </article>
  );
}

function EmptyState({ hasOutputs, clearQuery }: { hasOutputs: boolean; clearQuery: () => void }) {
  if (hasOutputs) {
    return (
      <div className={styles.emptyState}>
        <p className={styles.emptyTitle}>No matches</p>
        <button type="button" className={styles.emptyAction} onClick={clearQuery}>
          Clear search
        </button>
      </div>
    );
  }
  return (
    <div className={styles.emptyState}>
      {renderIconByName('output', 28, 'var(--ws-text-quaternary)')}
      <p className={styles.emptyTitle}>No outputs yet</p>
      <p className={styles.emptyHint}>
        Drop a Dataset, Object type, or Time series output onto the canvas — they'll list here.
      </p>
    </div>
  );
}
