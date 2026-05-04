// components/workspace/tabs/jupyter/side-panel/DatasetsPanel.tsx
//
// Notebook side-panel: Datasets. Toolbar (search + add menu), list
// of pulled datasets, empty state. The list is hydrated from
// /api/notebooks/:id/datasets on mount; pulling a dataset POSTs to
// the same endpoint (idempotent — same dataset can't be pulled
// twice into one notebook). The "From computer" entry is still a
// placeholder; uploads ship in a later iteration.

'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus, Search, Database, FolderOpen, Upload, X as XIcon,
  ChevronDown, ChevronUp, MoreHorizontal, Play, Copy,
  Table2, Check, FileText, FileCode2,
} from 'lucide-react';
import { useUser } from '@clerk/nextjs';
import FileBrowserModal, {
  type BrowsedItem,
} from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import Tooltip from '@/components/ui/Tooltip';
import {
  useOpenNotebookTabs,
  openTerminalAndRun,
  sendSnippetToTab,
  isSnippetBridgeReady,
  requestJupyterIframeReload,
  type OpenNotebookTab,
} from '@/lib/jupyter/lab-bridge';
import sp from './sidePanel.module.css';
import type { RailPanelBodyProps } from './panels';

interface NotebookDatasetItem {
  id: string;
  notebookId: string;
  datasetId: string;
  sourceName: string;
  state: 'pending' | 'ready' | 'error';
  dataset: {
    id: string;
    name: string;
    displayName: string | null;
    service: string;
    rowCount: number | null;
    sizeBytes: number | null;
    status: string | null;
  } | null;
}

function formatBytes(bytes: number | null | undefined): string | null {
  if (bytes == null || bytes <= 0) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
  const rounded = n >= 10 || i === 0 ? Math.round(n) : Math.round(n * 10) / 10;
  return `${rounded} ${units[i]}`;
}

function formatRows(rows: number | null | undefined): string | null {
  if (rows == null || rows <= 0) return null;
  if (rows >= 1_000_000) return `${(rows / 1_000_000).toFixed(rows >= 10_000_000 ? 0 : 1)}M rows`;
  if (rows >= 1_000)     return `${(rows / 1_000).toFixed(rows >= 10_000 ? 0 : 1)}k rows`;
  return `${rows} rows`;
}

function metaLine(item: NotebookDatasetItem): string {
  const parts: string[] = [];
  const r = formatRows(item.dataset?.rowCount);
  const b = formatBytes(item.dataset?.sizeBytes);
  if (r) parts.push(r);
  if (b) parts.push(b);
  if (parts.length === 0) parts.push('Dataset');
  return parts.join(' · ');
}

// Convert a dataset name into a Python-safe identifier suitable for
// use as a local variable in generated snippets. Mirrors the shape
// Foundry / similar code-workbench tools produce ("public.customers"
// → "publiccustomers") while staying conservative (lowercase, ASCII).
function pythonSafeName(s: string): string {
  let out = (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!out) return 'dataset';
  if (/^[0-9]/.test(out)) out = `ds_${out}`;
  return out;
}

// ─────────────────────────────────────────────────────────────────
// NotebookTabsMenu — popover anchored under the snippet "Run" button.
// Lists notebooks currently open in JupyterLab (with active kernels).
// Source: GET /api/notebooks/:id/lab/tabs, which proxies the user
// server's /api/sessions and filters to type='notebook'. Terminals,
// consoles and raw-file widgets are excluded — they can't host a
// Python snippet. Renders via portal so the card's overflow doesn't
// clip the menu.
// ─────────────────────────────────────────────────────────────────

function NotebookTabsMenu({
  notebookId,
  anchorRef,
  onClose,
  onSelect,
}: {
  notebookId: string;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onSelect: (tab: OpenNotebookTab) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const { tabs, loading, error } = useOpenNotebookTabs(notebookId);

  // Anchor the menu under the trigger, right-aligned. Compute once
  // on mount — menu hides on scroll/resize so we don't reposition.
  useLayoutEffect(() => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const MENU_WIDTH = 280;
    const GAP = 6;
    let left = rect.right - MENU_WIDTH;
    if (left < 8) left = 8;
    const top = rect.bottom + GAP;
    setPos({ left, top });
  }, [anchorRef]);

  // Close on outside click + Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onClick = (e: MouseEvent) => {
      const m = menuRef.current;
      const a = anchorRef.current;
      if (m && m.contains(e.target as Node)) return;
      if (a && a.contains(e.target as Node)) return; // anchor click is the toggle
      onClose();
    };
    document.addEventListener('keydown', onKey);
    const t = setTimeout(() => document.addEventListener('mousedown', onClick), 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [onClose, anchorRef]);

  // Coords are viewport-absolute — they drift on scroll. Cheaper to
  // hide than to recompute on every scroll event.
  useEffect(() => {
    if (!pos) return;
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [pos, onClose]);

  if (!pos || typeof document === 'undefined') return null;

  return createPortal(
    <div ref={menuRef} className={sp.cellPickerMenu} style={{ left: pos.left, top: pos.top }} role="menu">
      <div className={sp.cellPickerHeading}>Open notebooks</div>

      {loading ? (
        <div className={sp.cellPickerEmpty}>Loading…</div>
      ) : tabs.length === 0 ? (
        <div className={sp.cellPickerEmpty}>
          No notebooks open in JupyterLab. Open one to push the snippet there.
        </div>
      ) : (
        tabs.map((t) => (
          <button
            key={t.sessionId}
            type="button"
            role="menuitem"
            className={sp.cellPickerItem}
            onClick={() => { onSelect(t); onClose(); }}
          >
            <span className={sp.cellPickerIcon}><FileCode2 size={14} /></span>
            <span className={sp.cellPickerPreview}>{t.name}</span>
            {t.kernelStatus === 'busy' && (
              <span className={sp.cellPickerActiveBadge}>busy</span>
            )}
          </button>
        ))
      )}

      {error && (
        <div className={sp.cellPickerNotice}>
          Couldn&apos;t reach JupyterLab: {error}
        </div>
      )}
    </div>,
    document.body,
  );
}


// ─────────────────────────────────────────────────────────────────
// ExpandedItemView — visual scaffold for the per-dataset config card.
//   • Title bar with sourceName + alias chips and a ⋯ button.
//   • "Dataset format" section with a (decorative) dropdown.
//   • "Install <pkg>" section with action icons + shell command.
//   • Read / Write tabs that swap a Python snippet.
//   • "Collapse" footer.
// All interactive controls except the tab switch and the collapse
// footer are intentionally inert — the hub-bridge phase wires them.
// ─────────────────────────────────────────────────────────────────

type DatasetFormat = 'pandas' | 'polars';
type DatasetWriteType = 'tabular' | 'non-tabular';

// Plain-text snippet builders. Kept separate from the JSX render
// (which decorates each token with a span for syntax coloring) so
// the version sent to the iframe is the canonical one. If the JSX
// drifts, only its preview is wrong — the executed code stays right.

function buildReadSnippet(opts: {
  sourceName: string;
  varName: string;
  format: DatasetFormat;
}): string {
  return [
    'from node.transforms import Dataset',
    '',
    `${opts.varName} = Dataset.get("${opts.sourceName}").read_table(format="${opts.format}")`,
  ].join('\n');
}

function buildWriteSnippet(opts: {
  sourceName: string;
  varName: string;
  type: DatasetWriteType;
  pythonVar: string;
}): string {
  const method = opts.type === 'tabular' ? 'write_table' : 'write_files';
  const arg = opts.pythonVar || 'python_variable';
  return [
    'from node.transforms import Dataset',
    '',
    `${opts.varName} = Dataset.get("${opts.sourceName}")`,
    `${opts.varName}.${method}(${arg})`,
  ].join('\n');
}

const READ_FORMAT_OPTIONS: { value: DatasetFormat; label: string; pkg: string }[] = [
  { value: 'pandas', label: 'pandas DataFrame', pkg: 'pandas' },
  { value: 'polars', label: 'polars DataFrame', pkg: 'polars' },
];

const WRITE_TYPE_OPTIONS: { value: DatasetWriteType; label: string }[] = [
  { value: 'tabular',     label: 'Tabular dataset' },
  { value: 'non-tabular', label: 'Non-tabular dataset' },
];

function ExpandedItemView({
  item,
  onCollapse,
}: {
  item: NotebookDatasetItem;
  onCollapse: () => void;
}) {
  const [tab, setTab] = useState<'read' | 'write'>('read');
  const [readFormat, setReadFormat] = useState<DatasetFormat>('pandas');
  const [writeType, setWriteType] = useState<DatasetWriteType>('tabular');
  const [pythonVar, setPythonVar] = useState('');
  const [formatMenuOpen, setFormatMenuOpen] = useState(false);
  const [cellMenuOpen, setCellMenuOpen] = useState(false);
  const [installState, setInstallState] = useState<'idle' | 'done'>('idle');
  const formatWrapRef = useRef<HTMLDivElement | null>(null);
  const runBtnRef = useRef<HTMLButtonElement | null>(null);

  const sourceName = item.dataset?.displayName || item.dataset?.name || item.sourceName;
  const varName = pythonSafeName(sourceName);
  const isRead = tab === 'read';

  const activeReadOption = READ_FORMAT_OPTIONS.find((o) => o.value === readFormat) ?? READ_FORMAT_OPTIONS[0];
  const activeWriteOption = WRITE_TYPE_OPTIONS.find((o) => o.value === writeType) ?? WRITE_TYPE_OPTIONS[0];

  // Close the format menu on outside click.
  useEffect(() => {
    if (!formatMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const wrap = formatWrapRef.current;
      if (wrap && !wrap.contains(e.target as Node)) {
        setFormatMenuOpen(false);
      }
    };
    const t = setTimeout(() => document.addEventListener('mousedown', onDocClick), 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', onDocClick);
    };
  }, [formatMenuOpen]);

  // Switching tabs always closes the dropdown — its options change
  // meaning, so leaving it open across the swap would be confusing.
  useEffect(() => {
    setFormatMenuOpen(false);
  }, [tab]);

  // Picking a different read format means a different package — the
  // previous tick on the install button no longer applies.
  useEffect(() => {
    setInstallState('idle');
  }, [readFormat]);

  return (
    <div className={sp.itemExpanded}>
      {/* — Title bar — */}
      <div className={sp.expandedHeader}>
        <span className={sp.expandedTitle}>
          <span className={sp.codeChip}>{sourceName}</span>
          <span className={sp.expandedAs}>as</span>
          <span className={sp.codeChipAccent}>{varName}</span>
        </span>
        <Tooltip content="More actions" placement="bottom">
          <button
            type="button"
            className={sp.dotsBtn}
            aria-label="More actions"
            disabled
          >
            <MoreHorizontal size={14} />
          </button>
        </Tooltip>
      </div>

      {/* — Dataset format / Dataset type (contextual to the active tab) — */}
      <div className={sp.expSection}>
        <span className={sp.expSectionLabel}>{isRead ? 'Dataset format' : 'Dataset type'}</span>
        <span className={sp.expSectionDesc}>
          {isRead ? (
            <>The format to use for the output of <span className={sp.codeChip}>read_table</span>.</>
          ) : (
            <>How this dataset will be stored when written back.</>
          )}
        </span>
        <div className={sp.expDropdownWrap} ref={formatWrapRef}>
          <button
            type="button"
            className={sp.expDropdown}
            aria-haspopup="menu"
            aria-expanded={formatMenuOpen}
            onClick={() => setFormatMenuOpen((v) => !v)}
          >
            <span className={sp.expDropdownIcon}>
              {isRead || writeType === 'tabular' ? <Table2 size={14} /> : <FileText size={14} />}
            </span>
            <span className={sp.expDropdownLabel}>
              {isRead ? activeReadOption.label : activeWriteOption.label}
            </span>
            <span className={sp.expDropdownIcon}><ChevronDown size={14} /></span>
          </button>
          {formatMenuOpen && (
            <div className={sp.expDropdownMenu} role="menu">
              {isRead
                ? READ_FORMAT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="menuitem"
                      className={sp.expDropdownMenuItem}
                      onClick={() => {
                        setReadFormat(opt.value);
                        setFormatMenuOpen(false);
                      }}
                    >
                      <span className={sp.expDropdownMenuCheck}>
                        {readFormat === opt.value ? <Check size={12} /> : null}
                      </span>
                      <span className={sp.expDropdownMenuIcon}><Table2 size={14} /></span>
                      <span>{opt.label}</span>
                    </button>
                  ))
                : WRITE_TYPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="menuitem"
                      className={sp.expDropdownMenuItem}
                      onClick={() => {
                        setWriteType(opt.value);
                        setFormatMenuOpen(false);
                      }}
                    >
                      <span className={sp.expDropdownMenuCheck}>
                        {writeType === opt.value ? <Check size={12} /> : null}
                      </span>
                      <span className={sp.expDropdownMenuIcon}>
                        {opt.value === 'tabular' ? <Table2 size={14} /> : <FileText size={14} />}
                      </span>
                      <span>{opt.label}</span>
                    </button>
                  ))}
            </div>
          )}
        </div>
      </div>

      {/* — Install (read-only — install applies to the chosen read format) — */}
      {isRead && (
        <div className={sp.expSection}>
          <div className={sp.expCodeRow}>
            <span className={sp.expCodeRowLabel}>
              Install <span className={sp.codeChip}>{activeReadOption.pkg}</span>
            </span>
            <span className={sp.expCodeRowActions}>
              <Tooltip
                content={installState === 'done' ? 'Installed' : 'Run in a new terminal'}
              >
                <button
                  type="button"
                  className={sp.expCodeIconBtn}
                  aria-label={installState === 'done' ? 'Installed' : 'Run in a new terminal'}
                  onClick={() => {
                    const result = openTerminalAndRun({
                      command: `pip install ${activeReadOption.pkg}`,
                    });
                    if (result.delivered) setInstallState('done');
                  }}
                >
                  {installState === 'done'
                    ? <Check size={12} />
                    : <Play size={12} />}
                </button>
              </Tooltip>
              <Tooltip content="Copy">
                <button type="button" className={sp.expCodeIconBtn} disabled aria-label="Copy">
                  <Copy size={12} />
                </button>
              </Tooltip>
            </span>
          </div>
          <pre className={sp.expCodeBlock}><code>pip install {activeReadOption.pkg}</code></pre>
          <span className={sp.expSectionDesc}>
            Installing <span className={sp.codeChip}>{activeReadOption.pkg}</span> is required
            to read this dataset into a {activeReadOption.label}.
          </span>
        </div>
      )}

      {/* — Tabs — */}
      <div className={sp.expTabs}>
        <button
          type="button"
          className={tab === 'read' ? sp.expTabActive : sp.expTab}
          onClick={() => setTab('read')}
        >
          Read dataset
        </button>
        <button
          type="button"
          className={tab === 'write' ? sp.expTabActive : sp.expTab}
          onClick={() => setTab('write')}
        >
          Write to dataset
        </button>
      </div>

      {/* — Write-only: Python variable input + contextual description — */}
      {!isRead && (
        <div className={sp.expSection}>
          <span className={sp.expSectionLabel}>Python variable</span>
          <input
            type="text"
            className={sp.expVarInput}
            value={pythonVar}
            onChange={(e) => setPythonVar(e.target.value)}
            placeholder="python_variable"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
          />
          <span className={sp.expSectionDesc}>
            {writeType === 'tabular' ? (
              <>
                The pandas DataFrame, polars DataFrame or pyarrow Table to write back as a
                tabular dataset.
              </>
            ) : (
              <>
                The file path, bytes, or file-like object to write back as a non-tabular
                dataset.
              </>
            )}
          </span>
        </div>
      )}

      {/* — Tab body (snippet) — */}
      <div className={sp.expSection}>
        <div className={sp.expCodeRow}>
          <span className={sp.expCodeRowLabel}>
            {isRead ? 'Read dataset' : 'Write to dataset'}
          </span>
          <span className={sp.expCodeRowActions}>
            <Tooltip content="Run snippet in a cell" enabled={!cellMenuOpen}>
              <button
                ref={runBtnRef}
                type="button"
                className={sp.expCodeIconBtn}
                aria-label="Run snippet in a cell"
                aria-haspopup="menu"
                aria-expanded={cellMenuOpen}
                onClick={() => setCellMenuOpen((v) => !v)}
              >
                <Play size={12} />
              </button>
            </Tooltip>
            <Tooltip content="Copy">
              <button
                type="button"
                className={sp.expCodeIconBtn}
                disabled
                aria-label="Copy"
              >
                <Copy size={12} />
              </button>
            </Tooltip>
          </span>
        </div>
        {cellMenuOpen && (
          <NotebookTabsMenu
            notebookId={item.notebookId}
            anchorRef={runBtnRef}
            onClose={() => setCellMenuOpen(false)}
            onSelect={async (tab) => {
              const code = isRead
                ? buildReadSnippet({ sourceName, varName, format: readFormat })
                : buildWriteSnippet({ sourceName, varName, type: writeType, pythonVar });

              // eslint-disable-next-line no-console
              console.info('%c[drop-snippet] → START', 'color:#3b82f6;font-weight:bold', {
                notebookId: item.notebookId,
                tabPath: tab.path,
                tabName: tab.name,
                codeLen: code.length,
                codePreview: code.slice(0, 60),
              });

              // Path A — extension-driven live insert + run. Goes
              // straight into JupyterLab's YDoc model so the cell
              // appears in the UI and runs without any reload. This
              // is the happy path when the iframe-side extension is
              // alive; replies with `:reply ✓ ok` if so.
              sendSnippetToTab({ tabPath: tab.path, code });

              // Path B — server-side append to the .ipynb file. Safety
              // net: if the extension is missing or buggy, the cell
              // still lands on disk and the user can refresh the
              // iframe to see it. When the extension does work, this
              // file write is harmlessly overwritten by the next save
              // (YDoc is the source of truth on save), so the user
              // never sees duplicate cells.
              try {
                const res = await fetch(
                  `/api/notebooks/${item.notebookId}/lab/insert-cell`,
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ tabPath: tab.path, code }),
                  },
                );
                const body = await res.json().catch(() => null);
                if (res.ok) {
                  // eslint-disable-next-line no-console
                  console.info('%c[insert-cell] ✓ SUCCESS', 'color:#22c55e;font-weight:bold', {
                    status: res.status,
                    ...body,
                  });
                  // YDoc-aware reload: if the iframe-side extension
                  // is alive, the postMessage above already inserted
                  // the cell into YDoc and the user sees it without
                  // a reload. If not, JupyterLab's in-memory model
                  // won't pick up the disk write — the only honest
                  // way to surface the new cell is to remount the
                  // iframe (kernels persist, the user just loses
                  // unsaved local edits and scroll position).
                  if (!isSnippetBridgeReady()) {
                    // eslint-disable-next-line no-console
                    console.info(
                      '%c[drop-snippet] extension not ready — remounting iframe to surface new cell',
                      'color:#f59e0b',
                    );
                    requestJupyterIframeReload();
                  }
                } else {
                  // eslint-disable-next-line no-console
                  console.error('%c[insert-cell] ✗ HTTP ERROR', 'color:#ef4444;font-weight:bold', {
                    status: res.status,
                    body,
                  });
                }
              } catch (err) {
                // eslint-disable-next-line no-console
                console.error('%c[insert-cell] ✗ EXCEPTION', 'color:#ef4444;font-weight:bold', err);
              }
            }}
          />
        )}
        <pre className={sp.expCodeBlock}>
          {isRead ? (
            <code>
              <span className={sp.tokKeyword}>from</span>{' '}
              <span className={sp.tokIdent}>node.transforms</span>{' '}
              <span className={sp.tokKeyword}>import</span>{' '}
              <span className={sp.tokIdent}>Dataset</span>
              {'\n\n'}
              <span className={sp.tokIdent}>{varName}</span>
              <span className={sp.tokSymbol}>{' = '}</span>
              <span className={sp.tokIdent}>Dataset</span>
              <span className={sp.tokSymbol}>.</span>
              <span className={sp.tokIdent}>get</span>
              <span className={sp.tokSymbol}>(</span>
              <span className={sp.tokString}>&quot;{sourceName}&quot;</span>
              <span className={sp.tokSymbol}>)</span>
              <span className={sp.tokSymbol}>.</span>
              <span className={sp.tokIdent}>read_table</span>
              <span className={sp.tokSymbol}>(</span>
              <span className={sp.tokIdent}>format</span>
              <span className={sp.tokSymbol}>=</span>
              <span className={sp.tokString}>&quot;{readFormat}&quot;</span>
              <span className={sp.tokSymbol}>)</span>
            </code>
          ) : (
            <code>
              <span className={sp.tokKeyword}>from</span>{' '}
              <span className={sp.tokIdent}>node.transforms</span>{' '}
              <span className={sp.tokKeyword}>import</span>{' '}
              <span className={sp.tokIdent}>Dataset</span>
              {'\n\n'}
              <span className={sp.tokIdent}>{varName}</span>
              <span className={sp.tokSymbol}>{' = '}</span>
              <span className={sp.tokIdent}>Dataset</span>
              <span className={sp.tokSymbol}>.</span>
              <span className={sp.tokIdent}>get</span>
              <span className={sp.tokSymbol}>(</span>
              <span className={sp.tokString}>&quot;{sourceName}&quot;</span>
              <span className={sp.tokSymbol}>)</span>
              {'\n'}
              <span className={sp.tokIdent}>{varName}</span>
              <span className={sp.tokSymbol}>.</span>
              <span className={sp.tokIdent}>{writeType === 'tabular' ? 'write_table' : 'write_files'}</span>
              <span className={sp.tokSymbol}>(</span>
              <span className={sp.tokIdent}>{pythonVar || 'python_variable'}</span>
              <span className={sp.tokSymbol}>)</span>
            </code>
          )}
        </pre>
      </div>

      {/* — Collapse — */}
      <button type="button" className={sp.expFooter} onClick={onCollapse}>
        Collapse <ChevronUp size={14} />
      </button>
    </div>
  );
}

export default function DatasetsPanel({ notebookId }: RailPanelBodyProps) {
  const { user } = useUser();
  const userId = user?.id ?? '';

  const [search, setSearch] = useState('');
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [items, setItems] = useState<NotebookDatasetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const addMenuWrapRef = useRef<HTMLDivElement | null>(null);

  // Load list on mount + whenever the notebook changes.
  useEffect(() => {
    if (!notebookId) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/notebooks/${notebookId}/datasets`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ items: NotebookDatasetItem[] }>;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        setItems(Array.isArray(data.items) ? data.items : []);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'failed to load');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [notebookId]);

  // Close the add-menu when the user clicks anywhere outside it.
  useEffect(() => {
    if (!addMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const wrap = addMenuWrapRef.current;
      if (wrap && !wrap.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    // Defer so the click that opened the menu doesn't immediately close it.
    const t = setTimeout(() => document.addEventListener('mousedown', onDocClick), 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', onDocClick);
    };
  }, [addMenuOpen]);

  function handleFromWorkspace() {
    setAddMenuOpen(false);
    setPickerOpen(true);
  }

  function handleFromComputer() {
    setAddMenuOpen(false);
    // Native file picker. The actual upload pipeline lands in the
    // next iteration; we just open the dialog so the flow shape is
    // visible.
    fileInputRef.current?.click();
  }

  function handleFilesSelected(_e: React.ChangeEvent<HTMLInputElement>) {
    // Placeholder — next iteration: stage files for upload to the
    // notebook's filesystem (or to the dataset ingest pipeline).
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  const handleWorkspacePicked = useCallback(async (picked: BrowsedItem[]) => {
    setPickerOpen(false);
    if (picked.length === 0) return;
    const dsItem = picked[0];
    const datasetId = dsItem.sourceId || dsItem.id;
    if (!datasetId || !notebookId) return;

    setError(null);
    try {
      const res = await fetch(`/api/notebooks/${notebookId}/datasets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ datasetId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string; message?: string } | null;
        throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      }
      const { item } = (await res.json()) as { item: NotebookDatasetItem };
      // Idempotent insert: if the dataset was already pulled, the API
      // returns the existing row — dedupe on id when merging.
      setItems((prev) => {
        const without = prev.filter((p) => p.id !== item.id);
        return [...without, item];
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to pull');
    }
  }, [notebookId]);

  const handleRemove = useCallback(async (bindingId: string) => {
    if (!notebookId) return;
    setPendingId(bindingId);
    setError(null);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/datasets/${bindingId}`,
        { method: 'DELETE' },
      );
      if (!res.ok && res.status !== 204) {
        throw new Error(`HTTP ${res.status}`);
      }
      setItems((prev) => prev.filter((p) => p.id !== bindingId));
      setExpandedId((prev) => (prev === bindingId ? null : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to remove');
    } finally {
      setPendingId(null);
    }
  }, [notebookId]);

  const toggleExpand = useCallback((bindingId: string) => {
    setExpandedId((prev) => (prev === bindingId ? null : bindingId));
  }, []);

  const filtered = items.filter((it) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    const name = it.sourceName.toLowerCase();
    const dsName = (it.dataset?.displayName || it.dataset?.name || '').toLowerCase();
    return name.includes(q) || dsName.includes(q);
  });

  return (
    <div className={sp.tabRoot}>
      {/* ── Toolbar: search + add ──────────────────────────── */}
      <div className={sp.toolbar}>
        <div className={sp.searchWrap}>
          <span className={sp.searchIcon}>
            <Search size={14} />
          </span>
          <input
            className={sp.searchInput}
            placeholder="Search datasets…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search datasets"
          />
        </div>

        <div className={sp.addMenuWrap} ref={addMenuWrapRef}>
          <button
            type="button"
            className={addMenuOpen ? sp.addBtnActive : sp.addBtn}
            aria-label="Add dataset"
            aria-haspopup="menu"
            aria-expanded={addMenuOpen}
            onClick={() => setAddMenuOpen((v) => !v)}
          >
            <Plus size={16} />
          </button>

          {addMenuOpen && (
            <div className={sp.addMenu} role="menu">
              <button
                type="button"
                role="menuitem"
                className={sp.addMenuItem}
                onClick={handleFromWorkspace}
              >
                <span className={sp.addMenuIcon}>
                  <FolderOpen size={16} />
                </span>
                <span className={sp.addMenuText}>
                  <span className={sp.addMenuLabel}>From workspace</span>
                  <span className={sp.addMenuHint}>
                    Pull a dataset from Project &amp; Files
                  </span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                className={sp.addMenuItem}
                onClick={handleFromComputer}
              >
                <span className={sp.addMenuIcon}>
                  <Upload size={16} />
                </span>
                <span className={sp.addMenuText}>
                  <span className={sp.addMenuLabel}>From computer</span>
                  <span className={sp.addMenuHint}>
                    Upload a file from your machine
                  </span>
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {error && <div className={sp.statusRowError}>{error}</div>}

      {/* ── Pulled items list (or empty state) ──────────────── */}
      {loading && items.length === 0 ? (
        <div className={sp.statusRow}>Loading…</div>
      ) : filtered.length === 0 ? (
        <div className={sp.empty}>
          <span className={sp.emptyIcon}>
            <Database size={26} />
          </span>
          <p className={sp.emptyText}>
            {items.length === 0 ? 'No datasets pulled yet' : 'No matches'}
          </p>
          {items.length === 0 && (
            <p className={sp.emptyHint}>
              Click <span className={sp.kbd}>+</span> to bring a workspace
              dataset or upload a file into this notebook.
            </p>
          )}
        </div>
      ) : (
        <div className={sp.list}>
          {filtered.map((it) => {
            const isExpanded = expandedId === it.id;
            if (isExpanded) {
              return (
                <ExpandedItemView
                  key={it.id}
                  item={it}
                  onCollapse={() => setExpandedId(null)}
                />
              );
            }
            return (
              <div key={it.id} className={sp.item}>
                <button
                  type="button"
                  className={sp.itemRow}
                  onClick={() => toggleExpand(it.id)}
                  aria-expanded={false}
                >
                  <span className={sp.itemIcon}>{renderDatasetIcon(16)}</span>
                  <div className={sp.itemMain}>
                    <span className={sp.itemLabel} title={it.sourceName}>
                      {it.dataset?.displayName || it.dataset?.name || it.sourceName}
                    </span>
                    <span className={sp.itemMeta}>{metaLine(it)}</span>
                  </div>
                </button>
                <Tooltip content="Remove from notebook" placement="left">
                  <button
                    type="button"
                    className={sp.itemRemove}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemove(it.id);
                    }}
                    disabled={pendingId === it.id}
                    aria-label={`Remove ${it.sourceName}`}
                  >
                    <XIcon size={14} />
                  </button>
                </Tooltip>
              </div>
            );
          })}
        </div>
      )}

      {/* Hidden native file input — driven by "From computer". */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={handleFilesSelected}
      />

      {/* Workspace file picker — reuses Model Manager's modal. */}
      {pickerOpen && userId && (
        <FileBrowserModal
          userId={userId}
          mode="single"
          title="Pull a dataset into this notebook"
          confirmLabel="Pull"
          selectableTypes={['dataset']}
          onConfirm={handleWorkspacePicked}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}
