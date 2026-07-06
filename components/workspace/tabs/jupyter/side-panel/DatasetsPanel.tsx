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
  Table2, Check, FileText, FileCode2, ArrowLeft, FilePlus2,
} from 'lucide-react';
import { useUser } from '@clerk/nextjs';
import WarehousePickerModal, {
  type WarehousePick,
} from '@/components/workspace/shared/WarehousePickerModal';
import CreateDatasetModal from '@/components/workspace/tabs/datasets/CreateDatasetModal';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import Tooltip from '@/components/ui/Tooltip';
import {
  useOpenNotebookTabs,
  sendSnippetToTab,
  type OpenNotebookTab,
} from '@/lib/jupyter/lab-bridge';
import {
  buildDatasetReadSnippet,
  buildDatasetWriteSnippet,
  buildFilesDownloadSnippet,
  type SnippetDatasetFormat,
  type SnippetWriteKind,
} from '@/lib/sdk/snippets';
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
    contentType: string | null;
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
// ExpandedItemView — per-dataset config card.
//   • Title bar with sourceName + alias chips and a ⋯ button.
//   • "Dataset format" / "Dataset type" dropdown (context-aware
//     for the active tab).
//   • Read / Write tabs that swap the snippet body.
//   • "Collapse" footer.
// pandas + polars ship pre-installed in the Hub kernel image (see
// services/jupyterhub/requirements.txt) — no install hint needed.
// ─────────────────────────────────────────────────────────────────

// Phase 5 hardening: snippet builders moved to the canonical
// lib/sdk/snippets module. UI-side identifier sanitisation, Python
// string-literal escaping, and SDK-policy defaults all live there;
// this component just wires inputs to the typed builder API.
//
// Convenience aliases so the existing JSX keeps reading naturally.
type DatasetFormat = SnippetDatasetFormat;
type DatasetWriteType = SnippetWriteKind;

// `write_files` is a tabbed-view-only label retained for the JSX
// (the user sees "write_files" in the highlighted preview when the
// dataset is non-tabular). The executed snippet lands as
// `upload_directory(...)` per the canonical builder.

const USER_DATASET_TYPE_OPTIONS: { value: 'tabular' | 'non-tabular'; label: string; hint: string }[] = [
  { value: 'tabular',     label: 'Tabular dataset',     hint: 'Write dataframes' },
  { value: 'non-tabular', label: 'Non-tabular dataset', hint: 'Write files' },
];

function isUserCreatedDataset(svc: string | null | undefined): boolean {
  // 'upload'   → uploaded from the user's computer (content_type='file')
  // 'postgres' → created via the in-app "Write to dataset" modal
  // Everything else (polling connectors, parsed files, etc.) keeps
  // the read/write tabbed view.
  return svc === 'upload' || svc === 'postgres';
}

// Permissive — symmetric with the server whitelist in
// app/api/notebooks/[id]/datasets/upload/route.ts. Anything
// outside this set is rejected by both layers.
const UPLOAD_ALLOWED_EXTENSIONS = [
  'txt', 'md', 'csv', 'json', 'jsonl', 'pdf', 'docx', 'doc', 'rtf',
  'html', 'htm', 'log', 'xml', 'yaml', 'yml', 'tsv',
] as const;

const UPLOAD_ACCEPT_ATTR = UPLOAD_ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(',');
const UPLOAD_MAX_BYTES = 100 * 1024 * 1024;

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot < 0 || dot === filename.length - 1) return '';
  return filename.slice(dot + 1).toLowerCase();
}

function deriveAlias(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '');
  const cleaned = base
    .replace(/[^A-Za-z0-9_.\-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'dataset';
}

const READ_FORMAT_OPTIONS: { value: DatasetFormat; label: string }[] = [
  { value: 'pandas', label: 'pandas DataFrame' },
  { value: 'polars', label: 'polars DataFrame' },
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
                ? buildDatasetReadSnippet({
                    datasetName: sourceName,
                    varName,
                    format: readFormat,
                  })
                : buildDatasetWriteSnippet({
                    datasetName: sourceName,
                    varName,
                    kind: writeType,
                    source: pythonVar,
                  });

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
                  // Auto-update of the JupyterLab UI is the
                  // extension's job. When the iframe-side bridge is
                  // alive, the postMessage above inserts directly
                  // into YDoc and the cell shows up instantly. When
                  // it isn't, the file write already landed on disk
                  // and the user reloads the iframe themselves —
                  // we deliberately don't force a remount, since
                  // that would lose scroll/focus/unsaved edits.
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

// ─────────────────────────────────────────────────────────────────
// WriterOnlyExpandedView — expanded card for user-created datasets
// (uploaded from computer or created via "Write to dataset"). These
// datasets are pristine writer endpoints; the only sensible verb is
// write/upload, so we drop the Read/Write tabs and surface a single
// "Dataset type" selector that flips the snippet between
// `write_table(df)` (tabular) and `upload_directory("path")`
// (non-tabular). Default selection follows the dataset's existing
// content_type.
// ─────────────────────────────────────────────────────────────────

function WriterOnlyExpandedView({
  item,
  onCollapse,
}: {
  item: NotebookDatasetItem;
  onCollapse: () => void;
}) {
  const sourceName = item.dataset?.displayName || item.dataset?.name || item.sourceName;
  const varName = pythonSafeName(sourceName);

  const initialType: 'tabular' | 'non-tabular' =
    item.dataset?.contentType === 'file' ? 'non-tabular' : 'tabular';

  const [datasetType, setDatasetType] = useState<'tabular' | 'non-tabular'>(initialType);
  const [pythonVar, setPythonVar] = useState('');
  const [filePath, setFilePath] = useState('');
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const [cellMenuOpen, setCellMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const typeWrapRef = useRef<HTMLDivElement | null>(null);
  const runBtnRef = useRef<HTMLButtonElement | null>(null);

  const isTabular = datasetType === 'tabular';
  const activeOption =
    USER_DATASET_TYPE_OPTIONS.find((o) => o.value === datasetType) ?? USER_DATASET_TYPE_OPTIONS[0];

  const snippet = buildDatasetWriteSnippet({
    datasetName: sourceName,
    varName,
    kind: datasetType,
    // Tabular datasets emit a python variable; non-tabular ones
    // emit a path string. The canonical builder discriminates on
    // ``kind`` and routes the value accordingly.
    source: datasetType === 'tabular' ? pythonVar : filePath,
  });

  // Close the type dropdown on outside click.
  useEffect(() => {
    if (!typeMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const wrap = typeWrapRef.current;
      if (wrap && !wrap.contains(e.target as Node)) {
        setTypeMenuOpen(false);
      }
    };
    const t = setTimeout(() => document.addEventListener('mousedown', onDocClick), 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', onDocClick);
    };
  }, [typeMenuOpen]);

  const handleCopy = useCallback(() => {
    void navigator.clipboard?.writeText(snippet)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => {});
  }, [snippet]);

  const handleRunInCell = useCallback(async (tab: OpenNotebookTab) => {
    // eslint-disable-next-line no-console
    console.info('%c[drop-snippet] → START', 'color:#3b82f6;font-weight:bold', {
      notebookId: item.notebookId, tabPath: tab.path, tabName: tab.name,
      codeLen: snippet.length, codePreview: snippet.slice(0, 60),
    });
    sendSnippetToTab({ tabPath: tab.path, code: snippet });
    try {
      const res = await fetch(`/api/notebooks/${item.notebookId}/lab/insert-cell`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tabPath: tab.path, code: snippet }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        // eslint-disable-next-line no-console
        console.info('%c[insert-cell] ✓ SUCCESS', 'color:#22c55e;font-weight:bold', {
          status: res.status, ...body,
        });
      } else {
        // eslint-disable-next-line no-console
        console.error('%c[insert-cell] ✗ HTTP ERROR', 'color:#ef4444;font-weight:bold', {
          status: res.status, body,
        });
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('%c[insert-cell] ✗ EXCEPTION', 'color:#ef4444;font-weight:bold', err);
    }
  }, [item.notebookId, snippet]);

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

      {/* — Dataset type selector — */}
      <div className={sp.expSection}>
        <span className={sp.expSectionLabel}>Dataset type</span>
        <div className={sp.expDropdownWrap} ref={typeWrapRef}>
          <button
            type="button"
            className={sp.expDropdown}
            aria-haspopup="menu"
            aria-expanded={typeMenuOpen}
            onClick={() => setTypeMenuOpen((v) => !v)}
          >
            <span className={sp.expDropdownIcon}>
              {isTabular ? <Table2 size={14} /> : <FileText size={14} />}
            </span>
            <span className={sp.expDropdownLabel}>{activeOption.label}</span>
            <span className={sp.expDropdownIcon}><ChevronDown size={14} /></span>
          </button>
          {typeMenuOpen && (
            <div className={sp.expDropdownMenu} role="menu">
              {USER_DATASET_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitem"
                  className={sp.expDropdownMenuItem}
                  onClick={() => {
                    setDatasetType(opt.value);
                    setTypeMenuOpen(false);
                  }}
                >
                  <span className={sp.expDropdownMenuCheck}>
                    {datasetType === opt.value ? <Check size={12} /> : null}
                  </span>
                  <span className={sp.expDropdownMenuIcon}>
                    {opt.value === 'tabular' ? <Table2 size={14} /> : <FileText size={14} />}
                  </span>
                  <span>{opt.label} <span style={{ color: 'var(--ws-text-tertiary)', marginLeft: 6 }}>{opt.hint}</span></span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* — Per-type input — */}
      <div className={sp.expSection}>
        {isTabular ? (
          <>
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
              The pandas DataFrame, polars DataFrame or pyarrow Table to write back as a
              tabular dataset.
            </span>
          </>
        ) : (
          <>
            <input
              type="text"
              className={sp.expVarInput}
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              placeholder="local_dir_or_file_path"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
            />
            <span className={sp.expSectionDesc}>
              The Jupyter folder or file to upload to the output dataset.
            </span>
          </>
        )}
      </div>

      {/* — Code snippet block — */}
      <div className={sp.expSection}>
        <div className={sp.expCodeRow}>
          <span className={sp.expCodeRowLabel}>Write to dataset</span>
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
            <Tooltip content={copied ? 'Copied' : 'Copy snippet'}>
              <button
                type="button"
                className={sp.expCodeIconBtn}
                onClick={handleCopy}
                aria-label="Copy snippet"
              >
                {copied ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </Tooltip>
          </span>
        </div>
        {cellMenuOpen && (
          <NotebookTabsMenu
            notebookId={item.notebookId}
            anchorRef={runBtnRef}
            onClose={() => setCellMenuOpen(false)}
            onSelect={handleRunInCell}
          />
        )}
        <pre className={sp.expCodeBlock}>
          <code>
            <span className={sp.tokKeyword}>from</span>{' '}
            <span className={sp.tokIdent}>node.transforms</span>{' '}
            <span className={sp.tokKeyword}>import</span>{' '}
            <span className={sp.tokIdent}>Dataset</span>
            {'\n\n'}
            <span className={sp.tokIdent}>{varName}</span>
            <span className={sp.tokSymbol}> = </span>
            <span className={sp.tokIdent}>Dataset</span>
            <span className={sp.tokSymbol}>.</span>
            <span className={sp.tokIdent}>get</span>
            <span className={sp.tokSymbol}>(</span>
            <span className={sp.tokString}>&quot;{sourceName}&quot;</span>
            <span className={sp.tokSymbol}>)</span>
            {'\n'}
            <span className={sp.tokIdent}>{varName}</span>
            <span className={sp.tokSymbol}>.</span>
            <span className={sp.tokIdent}>{isTabular ? 'write_table' : 'upload_directory'}</span>
            <span className={sp.tokSymbol}>(</span>
            {isTabular ? (
              <span className={sp.tokIdent}>{pythonVar.trim() || 'python_variable'}</span>
            ) : (
              <span className={sp.tokString}>&quot;{filePath.trim() || 'local_dir_or_file_path'}&quot;</span>
            )}
            <span className={sp.tokSymbol}>)</span>
          </code>
        </pre>
      </div>

      {/* — Collapse — */}
      <button type="button" className={sp.expFooter} onClick={onCollapse}>
        Collapse <ChevronUp size={14} />
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// ImportDatasetView — "From computer" two-step flow.
//   • Step 1: alias input + Add-dataset button (uploads to the
//     /api/notebooks/[id]/datasets/upload endpoint).
//   • Step 2: read snippet for `s.files().download()`, with copy +
//     run-in-cell buttons (run pushes via sendSnippetToTab, same
//     plumbing as ExpandedItemView).
//   • Done dismisses the view; the new binding is already in the
//     parent's items list courtesy of onComplete.
// ─────────────────────────────────────────────────────────────────

function ImportDatasetView({
  file,
  notebookId,
  onCancel,
  onComplete,
}: {
  file: File;
  notebookId: string;
  onCancel: () => void;
  onComplete: (item: NotebookDatasetItem) => void;
}) {
  const [alias, setAlias] = useState(deriveAlias(file.name));
  const [phase, setPhase] = useState<'aliasing' | 'uploading' | 'imported'>('aliasing');
  const [error, setError] = useState<string | null>(null);
  const [importedItem, setImportedItem] = useState<NotebookDatasetItem | null>(null);
  const [cellMenuOpen, setCellMenuOpen] = useState(false);
  const runBtnRef = useRef<HTMLButtonElement | null>(null);

  // Warehouse destination for the uploaded dataset (catalog.schema → schema_id).
  // Fed by /api/dataspace/catalog; defaults to main.default.
  const [whDestinations, setWhDestinations] = useState<{ schemaId: string; label: string }[]>([]);
  const [schemaId, setSchemaId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/dataspace/catalog', { cache: 'no-store' });
        const d = await r.json();
        const cats: any[] = Array.isArray(d?.catalogs) ? d.catalogs : [];
        const flat: { schemaId: string; label: string }[] = [];
        for (const c of cats) for (const s of (c.schemas || [])) flat.push({ schemaId: s.id, label: `${c.name}.${s.name}` });
        if (cancelled) return;
        setWhDestinations(flat);
        const def = flat.find((f) => f.label === 'main.default') || flat[0] || null;
        setSchemaId((prev) => prev ?? def?.schemaId ?? null);
      } catch { if (!cancelled) setWhDestinations([]); }
    })();
    return () => { cancelled = true; };
  }, []);

  const isImported = phase === 'imported';
  const isUploading = phase === 'uploading';

  const aliasShape = /^[A-Za-z0-9_.\-]{1,80}$/.test(alias);
  const sizeOk = file.size > 0 && file.size <= UPLOAD_MAX_BYTES;
  const canSubmit = aliasShape && sizeOk && !isUploading && !isImported;

  const finalAlias = importedItem?.dataset?.name ?? importedItem?.dataset?.displayName ?? alias;
  const varName = pythonSafeName(finalAlias);
  const snippet = buildFilesDownloadSnippet({
    datasetName: finalAlias,
    varName,
  });

  async function handleAdd() {
    setPhase('uploading');
    setError(null);

    const fd = new FormData();
    fd.append('file', file);
    fd.append('alias', alias);
    if (schemaId) fd.append('schemaId', schemaId);

    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/datasets/upload`,
        { method: 'POST', body: fd },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string; message?: string } | null;
        throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      }
      const { item } = (await res.json()) as { item: NotebookDatasetItem };
      setImportedItem(item);
      setPhase('imported');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
      setPhase('aliasing');
    }
  }

  const [copied, setCopied] = useState(false);
  const handleCopy = useCallback(() => {
    void navigator.clipboard?.writeText(snippet)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => {});
  }, [snippet]);

  const handleRunInCell = useCallback(async (tab: OpenNotebookTab) => {
    // eslint-disable-next-line no-console
    console.info('%c[drop-snippet] → START', 'color:#3b82f6;font-weight:bold', {
      notebookId,
      tabPath: tab.path,
      tabName: tab.name,
      codeLen: snippet.length,
      codePreview: snippet.slice(0, 60),
    });

    // Path A — live YDoc insert via the iframe-side bridge. When the
    // extension is alive the cell appears + auto-runs without reload.
    sendSnippetToTab({ tabPath: tab.path, code: snippet });

    // Path B — server-side append to the .ipynb on disk. Safety net
    // if the bridge is missing; harmlessly overwritten by the next
    // YDoc save when the bridge IS healthy.
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/lab/insert-cell`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tabPath: tab.path, code: snippet }),
        },
      );
      const body = await res.json().catch(() => null);
      if (res.ok) {
        // eslint-disable-next-line no-console
        console.info('%c[insert-cell] ✓ SUCCESS', 'color:#22c55e;font-weight:bold', {
          status: res.status, ...body,
        });
      } else {
        // eslint-disable-next-line no-console
        console.error('%c[insert-cell] ✗ HTTP ERROR', 'color:#ef4444;font-weight:bold', {
          status: res.status, body,
        });
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('%c[insert-cell] ✗ EXCEPTION', 'color:#ef4444;font-weight:bold', err);
    }
  }, [notebookId, snippet]);

  function handleDone() {
    if (importedItem) onComplete(importedItem);
    else onCancel();
  }

  return (
    <div className={sp.importRoot}>
      <button
        type="button"
        className={sp.importBackBar}
        onClick={() => (importedItem ? onComplete(importedItem) : onCancel())}
        aria-label="Back to datasets"
      >
        <ArrowLeft size={14} /> Back
      </button>

      <div className={sp.importTitleRow}>
        <h3 className={sp.importTitle}>Import dataset</h3>
      </div>

      <div className={sp.importBody}>
        {/* — Step 1 — */}
        <section className={sp.importStep}>
          <h4 className={sp.importStepTitle}>Step 1: Add the dataset to the workspace</h4>

          <span className={sp.importLabel}>Dataset alias</span>
          <input
            className={sp.importInput}
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
            disabled={isUploading || isImported}
            spellCheck={false}
            autoFocus
          />
          <p className={sp.importHelp}>
            After running the snippet in your notebook, this is the alias
            referenced by <span className={sp.codeChip}>Dataset.get(&quot;…&quot;)</span>.
          </p>

          <span className={sp.importLabel} style={{ marginTop: 12 }}>Warehouse destination</span>
          <select
            className={sp.importInput}
            value={schemaId ?? ''}
            onChange={(e) => setSchemaId(e.target.value || null)}
            disabled={isUploading || isImported}
          >
            {whDestinations.length === 0 ? (
              <option value="">main.default</option>
            ) : whDestinations.map((d) => (
              <option key={d.schemaId} value={d.schemaId}>{d.label}</option>
            ))}
          </select>
          <p className={sp.importHelp}>
            The file lands in the Warehouse under this{' '}
            <span className={sp.codeChip}>catalog.schema</span>.
          </p>

          {!aliasShape && alias.length > 0 && (
            <p className={sp.importError}>
              Alias must be 1–80 chars: letters, digits, _ - .
            </p>
          )}
          {!sizeOk && (
            <p className={sp.importError}>
              File must be between 1 byte and 100 MB
              (got {(file.size / 1024 / 1024).toFixed(1)} MB).
            </p>
          )}
          {error && <p className={sp.importError}>{error}</p>}

          {!isImported ? (
            <button
              type="button"
              className={sp.importPrimaryBtn}
              onClick={handleAdd}
              disabled={!canSubmit}
            >
              {isUploading ? 'Uploading…' : 'Add dataset'}
            </button>
          ) : (
            <span className={sp.importAddedBtn}>
              <Check size={13} /> Added dataset
            </span>
          )}
        </section>

        {/* — Step 2 — */}
        <section className={`${sp.importStep} ${isImported ? '' : sp.importStepDisabled}`}>
          <h4 className={sp.importStepTitle}>Step 2: Copy the code snippet into Jupyter</h4>

          <div className={sp.expCodeRow}>
            <span className={sp.expCodeRowLabel}>
              <FileText size={13} /> Read dataset
            </span>
            <span className={sp.expCodeRowActions}>
              <Tooltip content="Run snippet in a cell" enabled={!cellMenuOpen}>
                <button
                  ref={runBtnRef}
                  type="button"
                  className={sp.expCodeIconBtn}
                  onClick={() => setCellMenuOpen((v) => !v)}
                  disabled={!isImported}
                  aria-label="Run snippet in a cell"
                  aria-haspopup="menu"
                  aria-expanded={cellMenuOpen}
                >
                  <Play size={13} />
                </button>
              </Tooltip>
              <Tooltip content={copied ? 'Copied' : 'Copy snippet'}>
                <button
                  type="button"
                  className={sp.expCodeIconBtn}
                  onClick={handleCopy}
                  disabled={!isImported}
                  aria-label="Copy snippet"
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                </button>
              </Tooltip>
            </span>
          </div>

          <pre className={sp.expCodeBlock}>
            <code>
              <span className={sp.tokKeyword}>from</span>{' '}
              <span className={sp.tokIdent}>node.transforms</span>{' '}
              <span className={sp.tokKeyword}>import</span>{' '}
              <span className={sp.tokIdent}>Dataset</span>
              {'\n\n'}
              <span className={sp.tokIdent}>{varName}</span>
              <span className={sp.tokSymbol}> = </span>
              <span className={sp.tokIdent}>Dataset</span>
              <span className={sp.tokSymbol}>.</span>
              <span className={sp.tokIdent}>get</span>
              <span className={sp.tokSymbol}>(</span>
              <span className={sp.tokString}>&quot;{finalAlias}&quot;</span>
              <span className={sp.tokSymbol}>)</span>
              {'\n'}
              <span className={sp.tokIdent}>{varName}_files</span>
              <span className={sp.tokSymbol}> = </span>
              <span className={sp.tokIdent}>{varName}</span>
              <span className={sp.tokSymbol}>.</span>
              <span className={sp.tokIdent}>files</span>
              <span className={sp.tokSymbol}>().</span>
              <span className={sp.tokIdent}>download</span>
              <span className={sp.tokSymbol}>()</span>
            </code>
          </pre>

          {cellMenuOpen && isImported && (
            <NotebookTabsMenu
              notebookId={notebookId}
              anchorRef={runBtnRef}
              onClose={() => setCellMenuOpen(false)}
              onSelect={handleRunInCell}
            />
          )}
        </section>
      </div>

      <div className={sp.importDoneBar}>
        <button
          type="button"
          className={sp.importDoneBtn}
          onClick={handleDone}
          disabled={isUploading}
        >
          Done
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// WriteToDatasetView — "Write to dataset" two-step flow.
//   The dataset already exists (created by CreateDatasetModal) when
//   we mount; Step 1 is "bind it to this notebook" via the existing
//   pull endpoint. Step 2 unlocks once bound and surfaces the
//   write_table snippet + python-variable input + run/done.
// ─────────────────────────────────────────────────────────────────

function WriteToDatasetView({
  notebookId,
  datasetId,
  datasetName,
  onCancel,
  onComplete,
}: {
  notebookId: string;
  datasetId: string;
  datasetName: string;
  onCancel: () => void;
  onComplete: (item: NotebookDatasetItem) => void;
}) {
  const [phase, setPhase] = useState<'idle' | 'binding' | 'bound'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [boundItem, setBoundItem] = useState<NotebookDatasetItem | null>(null);
  const [pythonVar, setPythonVar] = useState('');
  const [cellMenuOpen, setCellMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const runBtnRef = useRef<HTMLButtonElement | null>(null);

  const isBound = phase === 'bound';
  const isBinding = phase === 'binding';

  const alias = datasetName;
  const varName = pythonSafeName(alias);
  // Display-only value for the syntax-highlighted preview. The
  // canonical builder applies its own ``sanitizePythonIdentifier``
  // before emitting the executed snippet, so an invalid pythonVar
  // here just means the preview shows the placeholder.
  const snippetArg = pythonVar.trim() || 'python_variable';
  const snippet = buildDatasetWriteSnippet({
    datasetName: alias,
    varName,
    kind: 'tabular',
    source: pythonVar,
  });

  async function handleAdd() {
    setPhase('binding');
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
      setBoundItem(item);
      setPhase('bound');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bind failed');
      setPhase('idle');
    }
  }

  const handleCopy = useCallback(() => {
    void navigator.clipboard?.writeText(snippet)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => {});
  }, [snippet]);

  const handleRunInCell = useCallback(async (tab: OpenNotebookTab) => {
    // eslint-disable-next-line no-console
    console.info('%c[drop-snippet] → START', 'color:#3b82f6;font-weight:bold', {
      notebookId, tabPath: tab.path, tabName: tab.name,
      codeLen: snippet.length, codePreview: snippet.slice(0, 60),
    });

    sendSnippetToTab({ tabPath: tab.path, code: snippet });

    try {
      const res = await fetch(`/api/notebooks/${notebookId}/lab/insert-cell`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tabPath: tab.path, code: snippet }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        // eslint-disable-next-line no-console
        console.info('%c[insert-cell] ✓ SUCCESS', 'color:#22c55e;font-weight:bold', {
          status: res.status, ...body,
        });
      } else {
        // eslint-disable-next-line no-console
        console.error('%c[insert-cell] ✗ HTTP ERROR', 'color:#ef4444;font-weight:bold', {
          status: res.status, body,
        });
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('%c[insert-cell] ✗ EXCEPTION', 'color:#ef4444;font-weight:bold', err);
    }
  }, [notebookId, snippet]);

  function handleDone() {
    if (boundItem) onComplete(boundItem);
    else onCancel();
  }

  return (
    <div className={sp.importRoot}>
      <button
        type="button"
        className={sp.importBackBar}
        onClick={() => (boundItem ? onComplete(boundItem) : onCancel())}
        aria-label="Back to datasets"
      >
        <ArrowLeft size={14} /> Back
      </button>

      <div className={sp.importTitleRow}>
        <h3 className={sp.importTitle}>Write to new dataset</h3>
      </div>

      <div className={sp.importBody}>
        {/* — Step 1 — */}
        <section className={sp.importStep}>
          <h4 className={sp.importStepTitle}>Step 1: Add the dataset to the workspace</h4>

          <span className={sp.importLabel}>Dataset alias</span>
          <input
            className={sp.importInput}
            value={alias}
            disabled
            spellCheck={false}
          />
          <p className={sp.importHelp}>
            After pasting the code snippet into the workspace, this is the
            alias that will be assigned to the dataset and referenced in the
            code.
          </p>

          {error && <p className={sp.importError}>{error}</p>}

          {!isBound ? (
            <button
              type="button"
              className={sp.importPrimaryBtn}
              onClick={handleAdd}
              disabled={isBinding}
            >
              <Plus size={13} /> {isBinding ? 'Adding…' : 'Add dataset'}
            </button>
          ) : (
            <span className={sp.importAddedBtn}>
              <Check size={13} /> Added dataset
            </span>
          )}
        </section>

        {/* — Step 2 — appears once Step 1 completes — */}
        {isBound && (
          <section className={sp.importStep}>
            <h4 className={sp.importStepTitle}>Step 2: Copy the code snippet into Jupyter</h4>

            <span className={sp.importLabel}>Python variable</span>
            <input
              className={sp.importInput}
              value={pythonVar}
              onChange={(e) => setPythonVar(e.target.value)}
              placeholder="python_variable"
              spellCheck={false}
              autoFocus
            />
            <p className={sp.importHelp}>
              The pandas DataFrame, polars DataFrame or pyarrow Table to
              write back as a tabular dataset.
            </p>

            <div className={sp.expCodeRow}>
              <span className={sp.expCodeRowLabel}>
                <FileText size={13} /> Write to dataset
              </span>
              <span className={sp.expCodeRowActions}>
                <Tooltip content="Run snippet in a cell" enabled={!cellMenuOpen}>
                  <button
                    ref={runBtnRef}
                    type="button"
                    className={sp.expCodeIconBtn}
                    onClick={() => setCellMenuOpen((v) => !v)}
                    aria-label="Run snippet in a cell"
                    aria-haspopup="menu"
                    aria-expanded={cellMenuOpen}
                  >
                    <Play size={13} />
                  </button>
                </Tooltip>
                <Tooltip content={copied ? 'Copied' : 'Copy snippet'}>
                  <button
                    type="button"
                    className={sp.expCodeIconBtn}
                    onClick={handleCopy}
                    aria-label="Copy snippet"
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                </Tooltip>
              </span>
            </div>

            <pre className={sp.expCodeBlock}>
              <code>
                <span className={sp.tokKeyword}>from</span>{' '}
                <span className={sp.tokIdent}>node.transforms</span>{' '}
                <span className={sp.tokKeyword}>import</span>{' '}
                <span className={sp.tokIdent}>Dataset</span>
                {'\n\n'}
                <span className={sp.tokIdent}>{varName}</span>
                <span className={sp.tokSymbol}> = </span>
                <span className={sp.tokIdent}>Dataset</span>
                <span className={sp.tokSymbol}>.</span>
                <span className={sp.tokIdent}>get</span>
                <span className={sp.tokSymbol}>(</span>
                <span className={sp.tokString}>&quot;{alias}&quot;</span>
                <span className={sp.tokSymbol}>)</span>
                {'\n'}
                <span className={sp.tokIdent}>{varName}</span>
                <span className={sp.tokSymbol}>.</span>
                <span className={sp.tokIdent}>write_table</span>
                <span className={sp.tokSymbol}>(</span>
                <span className={sp.tokIdent}>{snippetArg}</span>
                <span className={sp.tokSymbol}>)</span>
              </code>
            </pre>

            {cellMenuOpen && (
              <NotebookTabsMenu
                notebookId={notebookId}
                anchorRef={runBtnRef}
                onClose={() => setCellMenuOpen(false)}
                onSelect={handleRunInCell}
              />
            )}
          </section>
        )}
      </div>

      <div className={sp.importDoneBar}>
        <button
          type="button"
          className={sp.importDoneBtn}
          onClick={handleDone}
          disabled={isBinding}
        >
          Done
        </button>
      </div>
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
  const [importingFile, setImportingFile] = useState<File | null>(null);
  const [creatingDataset, setCreatingDataset] = useState(false);
  const [writingToDataset, setWritingToDataset] = useState<{
    datasetId: string;
    datasetName: string;
  } | null>(null);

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
    fileInputRef.current?.click();
  }

  function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] ?? null;
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!picked) return;

    const ext = extensionOf(picked.name);
    if (!UPLOAD_ALLOWED_EXTENSIONS.includes(ext as (typeof UPLOAD_ALLOWED_EXTENSIONS)[number])) {
      setError(`Extension ".${ext}" is not supported.`);
      return;
    }
    if (picked.size > UPLOAD_MAX_BYTES) {
      setError(`File exceeds 100 MB cap (${(picked.size / 1024 / 1024).toFixed(1)} MB).`);
      return;
    }
    setError(null);
    setImportingFile(picked);
  }

  const handleImportComplete = useCallback((item: NotebookDatasetItem) => {
    setItems((prev) => {
      const without = prev.filter((p) => p.id !== item.id);
      return [...without, item];
    });
    setImportingFile(null);
  }, []);

  const handleImportCancel = useCallback(() => {
    setImportingFile(null);
  }, []);

  function handleWriteToDataset() {
    setAddMenuOpen(false);
    setCreatingDataset(true);
  }

  const handleDatasetCreated = useCallback(
    ({ id, name }: { id: string; name: string; fileId: string }) => {
      setCreatingDataset(false);
      setWritingToDataset({ datasetId: id, datasetName: name });
    },
    [],
  );

  const handleWriteComplete = useCallback((item: NotebookDatasetItem) => {
    setItems((prev) => {
      const without = prev.filter((p) => p.id !== item.id);
      return [...without, item];
    });
    setWritingToDataset(null);
  }, []);

  const handleWriteCancel = useCallback(() => {
    setWritingToDataset(null);
  }, []);

  const handleWorkspacePicked = useCallback(async (picks: WarehousePick[]) => {
    setPickerOpen(false);
    if (picks.length === 0) return;
    const datasetId = picks[0].datasetId;   // datasets.id — the facade key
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

  if (writingToDataset && notebookId) {
    return (
      <WriteToDatasetView
        notebookId={notebookId}
        datasetId={writingToDataset.datasetId}
        datasetName={writingToDataset.datasetName}
        onCancel={handleWriteCancel}
        onComplete={handleWriteComplete}
      />
    );
  }

  if (importingFile && notebookId) {
    return (
      <ImportDatasetView
        file={importingFile}
        notebookId={notebookId}
        onCancel={handleImportCancel}
        onComplete={handleImportComplete}
      />
    );
  }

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

              <button
                type="button"
                role="menuitem"
                className={sp.addMenuItem}
                onClick={handleWriteToDataset}
              >
                <span className={sp.addMenuIcon}>
                  <FilePlus2 size={16} />
                </span>
                <span className={sp.addMenuText}>
                  <span className={sp.addMenuLabel}>Write to dataset</span>
                  <span className={sp.addMenuHint}>
                    Create a new dataset to write into from this notebook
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
              const userCreated = isUserCreatedDataset(it.dataset?.service);
              return userCreated ? (
                <WriterOnlyExpandedView
                  key={it.id}
                  item={it}
                  onCollapse={() => setExpandedId(null)}
                />
              ) : (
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
        accept={UPLOAD_ACCEPT_ATTR}
        hidden
        onChange={handleFilesSelected}
      />

      {/* Workspace dataset picker — the Warehouse tree (catalog › schema › table). */}
      {pickerOpen && userId && (
        <WarehousePickerModal
          mode="single"
          title="Pull a dataset into this notebook"
          confirmLabel="Pull"
          selectableTypes={['dataset', 'unstructured_dataset']}
          onConfirm={handleWorkspacePicked}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {/* New-dataset modal — recycled from the Datasets tab. */}
      {creatingDataset && userId && (
        <CreateDatasetModal
          userId={userId}
          warehouseNative
          onCreated={handleDatasetCreated}
          onClose={() => setCreatingDataset(false)}
        />
      )}
    </div>
  );
}
