'use client';

import React, { useEffect, useState } from 'react';
import {
  Edit3,
  Search as SearchIcon,
  Code2,
  RefreshCw,
  Plus,
  Trash2,
  Lightbulb,
  ChevronsDown,
  X,
  Minus,
  Sparkles,
  Copy,
  Settings2,
  FileText,
  Check,
  Loader2,
} from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import PipelineTransformWidget from './PipelineTransformWidget';
import {
  defaultParams,
  getTransformSpec,
  type WidgetState,
} from '@/lib/pipelines/transformSpecs';
import type { RuntimeCapabilities } from '@/lib/pipelines/capabilities';
import TransformPickerBody from './TransformPickerBody';
import styles from './pipelineTransformView.module.css';

interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

interface DatasetRecord {
  id: string;
  name: string;
  display_name: string | null;
  schema: SchemaColumn[] | null;
  column_count: number | null;
}

interface Props {
  datasetId: string;
  /** Persisted widget stack for this dataset. Hydrates the widget
   *  view when it opens; live edits flow back through `onStackChange`. */
  stack: WidgetState[];
  onStackChange: (widgets: WidgetState[]) => void;
  /** Commit the explicit widgets stack as the transform_path artifact.
   *  Called by per-widget Apply (after preview success) with the stack
   *  including the just-applied widget, AND by the toolbar "Apply all"
   *  button with the full widgets array. The canvas creates/updates
   *  the TP and refreshes its node — success or failure. */
  onCommitStack: (widgets: WidgetState[]) => Promise<void>;
  /** Phase H.1 — initial value for the editable Output name chip. */
  defaultOutputName: string;
  /** Phase G — read-only preview of an arbitrary widget slice. The
   *  Widget's Apply button calls this with `widgets.slice(0, i+1)`
   *  to feedback the rows produced by the chain up through itself. */
  onPreviewStack: (widgetsSlice: WidgetState[]) => Promise<{
    rows: Record<string, unknown>[];
    schema: any[];
    rowCount: number;
  }>;
  /** Phase H.3 — Claude Haiku params generator. Receives transform
   *  type + schema + free-text prompt, returns a partial params map. */
  onGenerateParams: (
    transformType: string,
    schema: { name: string; type: string }[],
    prompt: string,
  ) => Promise<Record<string, unknown>>;
  onClose: () => void;
  /** Transform_paths row id this editor is bound to. Null in the
   *  fresh-session window before first Apply lazily creates it.
   *  Passed through to the widget so the title chip knows whether
   *  it can offer inline rename. */
  transformPathId: string | null;
  /** Persisted artifact name. Drives the editable title chip. */
  artifactName: string;
  /** Fires after the server confirms a rename; the parent re-fetches
   *  the row + upserts onto the canvas to refresh dependent surfaces. */
  onRenameCommit: () => void;
  /** Fallback columns when the source dataset isn't a materialised row
   *  yet — a model's predictions output, whose schema is design-time
   *  known (seeded into the canvas cache) but whose datasets row is only
   *  minted on first downstream commit. Preferred only when the network
   *  fetch finds no schema, so a real dataset still wins. */
  seedColumns?: SchemaColumn[];
}


export default function PipelineTransformView({
  datasetId, stack, onStackChange, onCommitStack, defaultOutputName,
  onPreviewStack, onGenerateParams, onClose,
  transformPathId, artifactName, onRenameCommit, seedColumns,
}: Props) {
  const [dataset, setDataset] = useState<DatasetRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('All');
  // Phase 5 — fetch runtime DB capabilities once on mount and pass
  // to the picker so transforms with missing dependencies are dimmed.
  // The endpoint is server-side cached (5 min TTL) so this is cheap.
  const [capabilities, setCapabilities] = useState<RuntimeCapabilities | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/pipelines/capabilities', { cache: 'no-store' })
      .then((r) => r.ok ? r.json() : null)
      .then((j: RuntimeCapabilities | null) => {
        if (!cancelled && j) setCapabilities(j);
      })
      .catch(() => { /* swallow — picker just stays ungated */ });
    return () => { cancelled = true; };
  }, []);
  // The widget overlay shows whenever the persisted `stack` has any
  // widgets — Phase B persists across reloads. Clicking a transform in
  // the catalog appends a fresh widget to the stack, which causes the
  // overlay to mount automatically.
  const showWidgetView = stack.length > 0;

  const handlePickTransform = (name: string) => {
    const spec = getTransformSpec(name);
    if (!spec) return;
    const fresh: WidgetState = {
      id: `w_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      type: name,
      params: defaultParams(spec),
      applied: false,
    };
    onStackChange([...stack, fresh]);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDataset(null);
    (async () => {
      try {
        const r = await fetch(`/api/datasets?datasetId=${datasetId}`, { cache: 'no-store' });
        if (!r.ok) {
          const text = await r.text().catch(() => '');
          throw new Error(text || `HTTP ${r.status}`);
        }
        const d = await r.json();
        if (cancelled) return;
        setDataset(d?.dataset ?? null);
      } catch (e: any) {
        if (!cancelled) setError(e?.message ?? 'Failed to load dataset');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [datasetId]);

  const display = dataset?.display_name || dataset?.name || '';
  const columns: SchemaColumn[] = dataset?.schema ?? seedColumns ?? [];
  const columnCount = columns.length || dataset?.column_count || 0;

  return (
    <div className={styles.root}>
      <header className={styles.topBar}>
        <div className={styles.topBarLeft}>
          <span className={styles.titleChip}>
            <span className={styles.titleChipIcon}>
              {renderIconByName('function', 13, '#3b82f6')}
            </span>
            <span>Transform path</span>
          </span>
          <button type="button" className={styles.iconBtn} title="Edit"><Edit3 size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Find"><SearchIcon size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Code"><Code2 size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Refresh"><RefreshCw size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Add"><Plus size={14} /></button>
          <span className={styles.topBarSep} />
          <button type="button" className={styles.iconBtn} title="Delete"><Trash2 size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Hint"><Lightbulb size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Expand"><ChevronsDown size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Remove"><X size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Collapse"><Minus size={14} /></button>
        </div>
        <div className={styles.topBarRight}>
          <button type="button" className={styles.btnExpandAll}>
            <ChevronsDown size={12} />
            <span>Expand all</span>
          </button>
          <button type="button" className={styles.btnApplied} disabled>
            <Check size={12} />
            <span>Applied</span>
          </button>
          <button type="button" className={styles.btnClose} onClick={onClose}>
            <X size={14} />
            <span>Close</span>
          </button>
        </div>
      </header>

      {loading ? (
        <div className={styles.fullState}>
          <Loader2 size={16} className={styles.spinner} />
          <span>Loading dataset…</span>
        </div>
      ) : error ? (
        <div className={styles.fullState}>
          <span>Couldn’t load dataset.</span>
          <span style={{ fontSize: 11, color: '#b91c1c' }}>{error}</span>
        </div>
      ) : (
        <main className={styles.body}>
          <section className={styles.card}>
            <header className={styles.cardHeader}>
              <span className={styles.datasetChip}>
                <span className={styles.datasetChipIcon}>{renderDatasetIcon(13)}</span>
                <span>{display}</span>
              </span>
              <span className={styles.columnCount}>{columnCount} columns</span>
            </header>

            <div className={styles.cardBody}>
              {/* Search + Generate */}
              <div className={styles.searchRow}>
                <div className={styles.searchWrap}>
                  <SearchIcon size={13} className={styles.searchIcon} />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search transforms and columns…"
                    className={styles.searchInput}
                  />
                  {search && (
                    <button type="button" className={styles.searchClear} onClick={() => setSearch('')}>
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.searchX}
                    onClick={() => setSearch('')}
                    aria-label="Close search"
                  >
                    <X size={12} />
                  </button>
                </div>
                <button type="button" className={styles.btnGenerate}>
                  <Sparkles size={12} />
                  <span>Generate</span>
                </button>
                <button type="button" className={styles.iconBtnSquare} title="Save as reusable">
                  <FileText size={13} />
                </button>
                <button type="button" className={styles.iconBtnSquare} title="Copy">
                  <Copy size={13} />
                </button>
                <button type="button" className={styles.iconBtnSquare} title="Settings">
                  <Settings2 size={13} />
                </button>
              </div>

              <TransformPickerBody
                query={search}
                activeCategory={activeCategory}
                onCategoryChange={setActiveCategory}
                onPick={handlePickTransform}
                capabilities={capabilities}
              />
            </div>
          </section>
        </main>
      )}

      {showWidgetView && (
        <PipelineTransformWidget
          datasetId={datasetId}
          widgets={stack}
          onWidgetsChange={onStackChange}
          onCommitStack={onCommitStack}
          defaultOutputName={defaultOutputName}
          onPreviewStack={onPreviewStack}
          onGenerateParams={onGenerateParams}
          onClose={onClose}
          capabilities={capabilities}
          transformPathId={transformPathId}
          artifactName={artifactName}
          onRenameCommit={onRenameCommit}
        />
      )}
    </div>
  );
}
