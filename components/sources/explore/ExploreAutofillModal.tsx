// components/sources/explore/ExploreAutofillModal.tsx
// "Explore source" picker for the export view's destination config.
//
// Loads the source's table tree (same /tables discovery the Explore tab uses)
// and lets the user pick a table as the export TARGET. Picking autofills the
// destination schema + table and hands the (schema, table) pair back so the
// caller can load the table's columns for column mapping.

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';

interface SourceTable {
  name: string;
  schema: string;
  columnsCount?: number;
}

interface ExploreAutofillModalProps {
  serviceId: string;
  rootLabel: string;
  credentialId: string | null;
  userId: string;
  onClose: () => void;
  onPick: (schema: string, table: string) => void;
}

function RefreshButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 12px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)', color: 'var(--ws-text-secondary)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer' }}
    >
      {renderIconByName('refresh', 13, 'currentColor')}
      Refresh
    </button>
  );
}

export default function ExploreAutofillModal({ serviceId, rootLabel, credentialId, userId, onClose, onPick }: ExploreAutofillModalProps) {
  const [tables, setTables] = useState<SourceTable[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [rootOpen, setRootOpen] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    if (!credentialId) { setLoading(false); return; }
    setLoading(true);
    try {
      const r = await fetch(`/api/integrations/${serviceId}/tables?userId=${userId}&credentialId=${credentialId}&refresh=true`);
      const d = await r.json();
      setTables((d.tables || []).map((t: any) => ({
        name: t.name,
        schema: t.schema || 'public',
        columnsCount: t.columnsCount ?? t.columns_count,
      })));
    } catch {
      setTables([]);
    } finally {
      setLoading(false);
    }
  }, [serviceId, credentialId, userId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const q = filter.trim().toLowerCase();
  const grouped: Record<string, SourceTable[]> = {};
  for (const t of tables) {
    if (q && !t.name.toLowerCase().includes(q) && !t.schema.toLowerCase().includes(q)) continue;
    (grouped[t.schema] ||= []).push(t);
  }
  const schemas = Object.keys(grouped).sort();

  const toggleSchema = (s: string) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(s)) next.delete(s); else next.add(s);
    return next;
  });

  const caret = (open: boolean) => (
    <span style={{ display: 'inline-flex', flexShrink: 0, color: 'var(--ws-text-secondary)' }}>
      {renderIconByName(open ? 'caret-down' : 'caret-right', 12, 'currentColor')}
    </span>
  );

  return createPortal(
    <div
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(16,22,26,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100 }}
    >
      <div style={{ width: 580, maxWidth: '92vw', maxHeight: '80vh', display: 'flex', flexDirection: 'column', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 6, overflow: 'hidden' }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid var(--ws-border)' }}>
          <span style={{ fontSize: 16, fontWeight: 600, color: 'var(--ws-text)' }}>Explore source</span>
          <button onClick={onClose} aria-label="Close" style={{ display: 'flex', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-secondary)' }}>
            {renderIconByName('cross', 15, 'currentColor')}
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 18, background: 'var(--ws-bg-subtle)' }}>
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 4, overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px 6px' }}>
              <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>Previewing source</span>
              <RefreshButton onClick={load} />
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--ws-text-tertiary)', margin: '0 16px 10px', lineHeight: 1.5 }}>
              These resources are a preview of what can be exported to. Pick a table to use as the export destination.
            </p>

            {/* Filter */}
            <div style={{ margin: '0 16px 8px', display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', border: '1px solid var(--ws-border)', borderRadius: 3 }}>
              <span style={{ display: 'inline-flex', color: 'var(--ws-text-tertiary)' }}>{renderIconByName('search', 13, 'currentColor')}</span>
              <input
                value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filter by name…"
                style={{ border: 'none', background: 'transparent', flex: 1, fontSize: 13, fontFamily: 'inherit', color: 'var(--ws-text)', outline: 'none' }}
              />
            </div>

            {/* Tree */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '4px 8px 12px', minHeight: 160 }}>
              {loading ? (
                <div style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--ws-text-tertiary)' }}>Connecting to source…</div>
              ) : !credentialId ? (
                <div style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--ws-text-tertiary)' }}>Source connection not available.</div>
              ) : schemas.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--ws-text-tertiary)' }}>
                  {filter ? 'No matching tables.' : 'No tables found in this source.'}
                </div>
              ) : (
                <>
                  {/* db root */}
                  <div
                    onClick={() => setRootOpen(v => !v)} role="button" tabIndex={0}
                    style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: 'var(--ws-text)', borderRadius: 3 }}
                  >
                    {caret(rootOpen)}
                    <span style={{ display: 'inline-flex' }}>{renderIconByName('data-cloud', 15, '#8b949e')}</span>
                    <span>{rootLabel}</span>
                  </div>

                  {rootOpen && schemas.map(schema => {
                    const open = expanded.has(schema);
                    return (
                      <div key={schema}>
                        <div
                          onClick={() => toggleSchema(schema)} role="button" tabIndex={0}
                          style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px 6px 26px', cursor: 'pointer', fontSize: 13, color: 'var(--ws-text)', borderRadius: 3 }}
                        >
                          {caret(open)}
                          <span style={{ display: 'inline-flex' }}>{renderIconByName(open ? 'folder-open' : 'folder-close', 15, '#e8a838')}</span>
                          <span>{schema}</span>
                        </div>
                        {open && grouped[schema].map(t => (
                          <div
                            key={`${schema}.${t.name}`}
                            onClick={() => onPick(schema, t.name)} role="button" tabIndex={0}
                            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px 6px 50px', cursor: 'pointer', fontSize: 13, color: 'var(--ws-text)', borderRadius: 3 }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-subtle)')}
                            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                          >
                            <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderDatasetIcon(14)}</span>
                            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</span>
                            {typeof t.columnsCount === 'number' && (
                              <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', flexShrink: 0 }}>{t.columnsCount} cols</span>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, padding: '12px 18px', borderTop: '1px solid var(--ws-border)' }}>
          <RefreshButton onClick={load} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
