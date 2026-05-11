// components/workspace/tabs/jupyter/side-panel/SdkPanel.tsx
//
// Notebook side-panel: Model SDK. Displays workspace object types
// (fetched from /api/model) in a searchable, expandable list. Each
// expanded card offers three snippet variants (Read / Upsert / Link)
// with one-click auto-paste to the active notebook tab.
//
// State machine:
//   idle       → empty state with "Generate SDK" CTA
//   generating → spinner for 3s (stand-in for real codegen)
//   generated  → live OT list from the model manager API
//
// Colours pull from the workspace token set (--ws-*) so the panel
// flips light/dark with the rest of the shell.

'use client';

import React, { useCallback, useMemo, useState } from 'react';
import {
  Search, Check,
  ChevronUp, FileText,
  Send,
} from 'lucide-react';
import { useOntologyOTs } from '@/lib/hooks/useOntologyOTs';
import {
  useOpenNotebookTabs,
  sendSnippetToTab,
  type OpenNotebookTab,
} from '@/lib/jupyter/lab-bridge';
import {
  buildObjectTypeRead,
  buildObjectTypeUpsert,
  buildLinkCreate,
} from '@/lib/sdk/snippets';
import sp from './sidePanel.module.css';
import type { RailPanelBodyProps } from './panels';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';

const C_TEXT     = 'var(--ws-text)';
const C_TEXT_2   = 'var(--ws-text-secondary)';
const C_PRIMARY  = 'var(--ws-accent-primary)';
const C_AMBER    = 'var(--ws-icon-object-type)';

type Phase = 'idle' | 'generating' | 'generated';

interface ObjectTypeItem {
  id: string;
  name: string;
  displayName: string | null;
  recordCount: number | null;
  icon: string | null;
  color: string | null;
}

function formatRows(rows: number | null | undefined): string | null {
  if (rows == null || rows <= 0) return null;
  if (rows >= 1_000_000) return `${(rows / 1_000_000).toFixed(rows >= 10_000_000 ? 0 : 1)}M records`;
  if (rows >= 1_000)     return `${(rows / 1_000).toFixed(rows >= 10_000 ? 0 : 1)}k records`;
  return `${rows} records`;
}

function metaLine(item: ObjectTypeItem): string {
  const r = formatRows(item.recordCount);
  return r ?? 'Object type';
}

function pythonSafeName(s: string): string {
  let out = (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!out) return 'object_type';
  if (/^[0-9]/.test(out)) out = `ot_${out}`;
  return out;
}

export default function SdkPanel({ notebookId }: RailPanelBodyProps) {
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const { items, loading, error } = useOntologyOTs(notebookId, showArchived);

  const toggleExpand = useCallback((id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  }, []);

  const filtered = items.filter((it) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    const name = it.name.toLowerCase();
    const dsName = (it.displayName || '').toLowerCase();
    return name.includes(q) || dsName.includes(q);
  });

  return (
    <div className={sp.tabRoot}>
      {/* ── Toolbar ──────────────────────────────────────── */}
      <div className={sp.toolbar}>
        <div className={sp.searchWrap}>
          <span className={sp.searchIcon}><Search size={14} /></span>
          <input
            className={sp.searchInput}
            placeholder="Search object types…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search object types"
          />
        </div>
        <label
          className={sp.toggleLabel}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 11,
            fontWeight: 500,
            color: C_TEXT_2,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            userSelect: 'none',
          }}
        >
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            style={{ accentColor: C_PRIMARY }}
          />
          Archived
        </label>
      </div>

      {/* ── Error ────────────────────────────────────────── */}
      {error && <div className={sp.statusRowError}>{error}</div>}

      {/* ── Content ──────────────────────────────────────── */}
      {loading && items.length === 0 ? (
        <div className={sp.statusRow}>Loading…</div>
      ) : filtered.length === 0 ? (
        <div className={sp.empty}>
          <span className={sp.emptyIcon}>
            {renderIconByName('cube', 26, C_TEXT_2)}
          </span>
          <p className={sp.emptyText}>
            {items.length === 0 ? 'No object types available' : 'No matches'}
          </p>
          {items.length === 0 && (
            <p className={sp.emptyHint}>
              Generate an SDK to see your model&apos;s object types here.
            </p>
          )}
        </div>
      ) : (
        <div className={sp.list}>
          {filtered.map((it) => {
            const isExpanded = expandedId === it.id;
            return isExpanded ? (
              <ExpandedItemView
                key={it.id}
                item={it}
                notebookId={notebookId}
                onCollapse={() => setExpandedId(null)}
              />
            ) : (
              <div key={it.id} className={sp.item}>
                <button
                  type="button"
                  className={sp.itemRow}
                  onClick={() => toggleExpand(it.id)}
                  aria-expanded={false}
                >
                  <span className={sp.itemIcon}>
                    {renderIconByName(it.icon || 'cube', 16, it.color || C_AMBER)}
                  </span>
                  <div className={sp.itemMain}>
                    <span className={sp.itemLabel} title={it.name}>
                      {it.displayName || it.name}
                    </span>
                    <span className={sp.itemMeta}>{metaLine(it)}</span>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// ExpandedItemView — expanded card with snippet tabs + auto-send
// ─────────────────────────────────────────────────────────────────

type SnippetTab = 'read' | 'upsert' | 'link';

function ExpandedItemView({
  item,
  notebookId,
  onCollapse,
}: {
  item: ObjectTypeItem;
  notebookId: string;
  onCollapse: () => void;
}) {
  const [tab, setTab] = useState<SnippetTab>('read');
  const [sendingTab, setSendingTab] = useState<OpenNotebookTab | null>(null);
  const [sendStatus, setSendStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const { tabs: openTabs } = useOpenNotebookTabs(notebookId);

  const sourceName = item.displayName || item.name;
  const varName = pythonSafeName(sourceName);

  const snippet = tab === 'read'
    ? buildObjectTypeRead({ objectTypeName: sourceName, varName })
    : tab === 'upsert'
    ? buildObjectTypeUpsert({ objectTypeName: sourceName, varName })
    : buildLinkCreate({ objectTypeName: sourceName, varName });

  const firstTab = useMemo(() => openTabs[0] ?? null, [openTabs]);

  const handleSendToNotebook = useCallback(async () => {
    const activeTab = firstTab;
    if (!activeTab) {
      setSendStatus('error');
      setTimeout(() => setSendStatus('idle'), 2000);
      return;
    }

    setSendingTab({ sessionId: activeTab.sessionId, path: activeTab.path, name: activeTab.name, kernelStatus: activeTab.kernelStatus });
    setSendStatus('sending');

    // Path A — live YDoc insert via the iframe-side bridge.
    sendSnippetToTab({ tabPath: activeTab.path, code: snippet });
    setSendStatus('sent');

    setTimeout(() => setSendStatus('idle'), 2000);
  }, [snippet, firstTab]);

  return (
    <div className={sp.expRoot}>
      {/* ── Title ── */}
      <div className={sp.expTitleRow}>
        <span className={sp.expTitleIcon}>
          {renderIconByName(item.icon || 'cube', 16, item.color || C_AMBER)}
        </span>
        <span className={sp.expTitle} title={sourceName}>{sourceName}</span>
      </div>

      {/* ── Tabs ── */}
      <div className={sp.expTabRow}>
        <ExpTabBtn label="Read" active={tab === 'read'} onClick={() => setTab('read')} />
        <ExpTabBtn label="Upsert" active={tab === 'upsert'} onClick={() => setTab('upsert')} />
        <ExpTabBtn label="Link" active={tab === 'link'} onClick={() => setTab('link')} />
      </div>

      {/* ── Snippet block ── */}
      <div className={sp.expSection}>
        <div className={sp.expCodeRow}>
          <span className={sp.expCodeRowLabel}>
            <FileText size={13} /> {tab === 'read' ? 'Read' : tab === 'upsert' ? 'Upsert' : 'Link'}
          </span>
          <span className={sp.expCodeRowActions}>
            <button
              type="button"
              className={sp.expCodeIconBtn}
              onClick={handleSendToNotebook}
              disabled={sendStatus === 'sending'}
              aria-label="Send snippet to notebook"
              title="Insert snippet into active notebook cell"
            >
              {sendStatus === 'sending' ? (
                <span className={sp.spinnerAmber} style={{ width: 12, height: 12 }} />
              ) : sendStatus === 'sent' ? (
                <Check size={12} />
              ) : (
                <Send size={12} />
              )}
            </button>
          </span>
        </div>

        {sendStatus === 'sent' && sendingTab && (
          <div className={sp.cellPickerNotice}>
            ✓ Sent to {sendingTab.name}
          </div>
        )}
        {sendStatus === 'error' && (
          <div className={sp.cellPickerNotice} style={{ color: 'var(--ws-accent-error, #ef4444)' }}>
            No open notebook found. Open one first.
          </div>
        )}

        <pre className={sp.expCodeBlock}>
          <code>{snippet}</code>
        </pre>
      </div>

      <button type="button" className={sp.expFooter} onClick={onCollapse}>
        Collapse <ChevronUp size={14} />
      </button>
    </div>
  );
}

function ExpTabBtn({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={active ? sp.expTabActive : sp.expTab}
    >
      {label}
    </button>
  );
}

