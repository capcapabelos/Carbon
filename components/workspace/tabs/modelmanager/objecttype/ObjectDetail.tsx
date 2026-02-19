// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objecttype/ObjectDetail.tsx
// v2 — Adds Pending Links section with resolve/reject actions
//
// CHANGES from v1:
//   1. pendingLinks state loaded from same API endpoint
//   2. NEW: "Pending Links" section after Relationships
//   3. Resolve modal: search & pick target object to resolve
//   4. Reject button: marks pending link as rejected
//   5. Pending count badge in Relationships header
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import styles from './objecttype.module.css';
import type { PropertyData, ObjectData } from './ObjectTypeView';

// ═══════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════

interface LinkItem {
  id: string;
  direction: 'out' | 'in';
  linkTypeName: string;
  relatedName: string;
  relatedId: string;
  confidence: number;
}

interface PendingLink {
  id: string;
  direction: 'outgoing' | 'incoming';
  sourceObjectId: string;
  targetTypeName: string;
  targetObjectName: string;
  targetTypeId: string | null;
  targetObjectId: string | null;
  relationship: string;
  confidence: number;
  sourceContext: string | null;
  status: string;
  createdAt: string;
  typeExists: boolean;
  objectExists: boolean;
}

interface ResolveCandidate {
  id: string;
  name: string;
  primary_key: string;
}

interface Props {
  object: ObjectData;
  objectTypeName: string;
  objectTypeColor: string;
  properties: PropertyData[];
  userId: string;
  onClose: () => void;
  onDelete?: (id: string) => void;
}

// ═══════════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════════

export default function ObjectDetail({
  object,
  objectTypeName,
  objectTypeColor,
  properties,
  userId,
  onClose,
  onDelete,
}: Props) {
  const [links, setLinks] = useState<LinkItem[]>([]);
  const [pendingLinks, setPendingLinks] = useState<PendingLink[]>([]);
  const [linksLoading, setLinksLoading] = useState(true);

  // ── Resolve modal state ──
  const [resolvingLink, setResolvingLink] = useState<PendingLink | null>(null);
  const [resolveSearch, setResolveSearch] = useState('');
  const [resolveCandidates, setResolveCandidates] = useState<ResolveCandidate[]>([]);
  const [resolveLoading, setResolveLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  // ── Load links + pending ──
  const loadLinks = useCallback(async () => {
    setLinksLoading(true);
    try {
      const res = await fetch(`/api/model/objects/links?objectId=${object.id}&userId=${userId}`);
      if (!res.ok) return;
      const data = await res.json();

      // Real links
      const mapped: LinkItem[] = (data.links || []).map((l: any) => {
        const isSource = l.source_object_id === object.id || l.sourceObjectId === object.id;
        return {
          id: l.id,
          direction: isSource ? 'out' as const : 'in' as const,
          linkTypeName: l.link_type?.display_name || l.link_type?.name || l.linkTypeName || '—',
          relatedName: isSource
            ? (l.target_object?.name || l.otherObjectName || '—')
            : (l.source_object?.name || l.otherObjectName || '—'),
          relatedId: isSource
            ? (l.target_object?.id || l.otherObjectId || '')
            : (l.source_object?.id || l.otherObjectId || ''),
          confidence: l.confidence || 0,
        };
      });
      setLinks(mapped);

      // Pending links
      setPendingLinks(data.pendingLinks || []);
    } catch (err) {
      console.error('[ObjectDetail] Failed to load links:', err);
    } finally {
      setLinksLoading(false);
    }
  }, [object.id, userId]);

  useEffect(() => { loadLinks(); }, [loadLinks]);

  // ── Search candidates for resolve ──
  const searchCandidates = useCallback(async (query: string, typeId: string | null) => {
    if (!typeId) return;
    setResolveLoading(true);
    try {
      const params = new URLSearchParams({
        userId,
        objectTypeId: typeId,
        search: query,
        limit: '20',
      });
      const res = await fetch(`/api/model/objects?${params}`);
      if (res.ok) {
        const data = await res.json();
        setResolveCandidates(data.objects || []);
      }
    } catch (err) {
      console.error('[ObjectDetail] Search candidates error:', err);
    } finally {
      setResolveLoading(false);
    }
  }, [userId]);

  // ── Resolve a pending link ──
  const handleResolve = async (pendingLinkId: string, targetObjectId: string) => {
    setActionLoading(pendingLinkId);
    try {
      const res = await fetch('/api/model/objects/links', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          pendingLinkId,
          action: 'resolve',
          targetObjectId,
        }),
      });

      if (res.ok) {
        setPendingLinks(prev => prev.filter(pl => pl.id !== pendingLinkId));
        setResolvingLink(null);
        setResolveSearch('');
        setResolveCandidates([]);
        // Reload to show the now-resolved real link
        loadLinks();
      }
    } catch (err) {
      console.error('[ObjectDetail] Resolve error:', err);
    } finally {
      setActionLoading(null);
    }
  };

  // ── Reject a pending link ──
  const handleReject = async (pendingLinkId: string) => {
    setActionLoading(pendingLinkId);
    try {
      const res = await fetch('/api/model/objects/links', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          pendingLinkId,
          action: 'reject',
        }),
      });

      if (res.ok) {
        setPendingLinks(prev => prev.filter(pl => pl.id !== pendingLinkId));
      }
    } catch (err) {
      console.error('[ObjectDetail] Reject error:', err);
    } finally {
      setActionLoading(null);
    }
  };

  // ── Helpers ──
  const displayProperties = properties.filter(p => p.role !== 'primary');

  const getValue = (columnName: string) => {
    const val = object.properties?.[columnName];
    if (val == null || val === '') return null;
    if (Array.isArray(val)) return val.join(', ');
    if (typeof val === 'object') return JSON.stringify(val, null, 2);
    return String(val);
  };

  const handleDelete = () => {
    if (!onDelete) return;
    const confirmed = window.confirm(`Delete "${object.name}"? This will archive the object.`);
    if (confirmed) onDelete(object.id);
  };

  const pendingCount = pendingLinks.length;

  return (
    <div className={styles.detailBackdrop} onClick={onClose}>
      <div className={styles.detailPanel} onClick={e => e.stopPropagation()}>
        {/* ── Header ── */}
        <div className={styles.detailHeader}>
          <div className={styles.detailHeaderLeft}>
            <div className={styles.detailIcon} style={{ background: objectTypeColor }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              </svg>
            </div>
            <div>
              <div className={styles.detailName}>{object.name}</div>
              <div style={{ fontSize: 11, color: '#8b949e', marginTop: 1 }}>
                {objectTypeName} · {object.primary_key}
              </div>
            </div>
          </div>
          <button className={styles.detailCloseBtn} onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* ── Body ── */}
        <div className={styles.detailBody}>
          {/* Properties */}
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>Properties</span>
            </div>
            <div className={styles.sectionBody}>
              <div className={styles.detailPropGrid}>
                {displayProperties.map(p => {
                  const val = getValue(p.column_name);
                  return (
                    <div key={p.id} className={styles.detailPropRow}>
                      <span className={styles.detailPropLabel}>{p.display_name}</span>
                      <span className={styles.detailPropValue}>
                        {val || <span className={styles.detailPropEmpty}>—</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Resolved Links */}
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>
                Relationships
                <span className={styles.sectionCount}>{links.length}</span>
                {pendingCount > 0 && (
                  <span style={{
                    marginLeft: 8,
                    padding: '1px 7px',
                    borderRadius: 10,
                    fontSize: 10,
                    fontWeight: 700,
                    background: 'rgba(227, 146, 39, 0.12)',
                    color: '#e39227',
                    border: '1px solid rgba(227, 146, 39, 0.2)',
                  }}>
                    {pendingCount} pending
                  </span>
                )}
              </span>
            </div>
            <div className={styles.sectionBody}>
              {linksLoading ? (
                <div className={styles.sectionEmpty}>
                  <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
                </div>
              ) : links.length === 0 ? (
                <div className={styles.detailLinksEmpty}>
                  No resolved relationships
                </div>
              ) : (
                links.map(l => (
                  <div key={l.id} className={styles.detailLinkItem}>
                    <span className={styles.detailLinkDir}>
                      {l.direction === 'out' ? '→' : '←'}
                    </span>
                    <span className={styles.detailLinkName}>
                      {l.relatedName}
                    </span>
                    <span className={styles.detailLinkType}>
                      {l.linkTypeName}
                    </span>
                    {l.confidence > 0 && (
                      <span style={{
                        fontSize: 10, color: '#8b949e', marginLeft: 'auto',
                        fontVariantNumeric: 'tabular-nums',
                      }}>
                        {Math.round(l.confidence * 100)}%
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* ═══════ v2 NEW: Pending Links ═══════ */}
          {pendingCount > 0 && (
            <div className={styles.section}>
              <div className={styles.sectionHeader}>
                <span className={styles.sectionTitle}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#e39227" strokeWidth="2" strokeLinecap="round" style={{ marginRight: 6, verticalAlign: -2 }}>
                    <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                  Pending Links
                  <span className={styles.sectionCount}>{pendingCount}</span>
                </span>
              </div>
              <div className={styles.sectionBody}>
                <div style={{ fontSize: 11, color: '#8b949e', padding: '4px 0 10px', lineHeight: 1.5 }}>
                  These relationships were detected by AI but couldn&apos;t be automatically resolved.
                  You can match them to existing objects or dismiss them.
                </div>

                {pendingLinks.map(pl => (
                  <div key={pl.id} style={{
                    display: 'flex', alignItems: 'flex-start', gap: 10,
                    padding: '10px 12px', marginBottom: 6,
                    borderRadius: 6,
                    border: '1px solid rgba(227, 146, 39, 0.18)',
                    background: 'rgba(227, 146, 39, 0.03)',
                    transition: 'background 0.1s',
                  }}>
                    {/* Info */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
                          {pl.targetObjectName}
                        </span>
                        <span style={{
                          fontSize: 10, fontWeight: 500, padding: '1px 6px', borderRadius: 3,
                          background: 'rgba(45, 114, 210, 0.08)', color: '#2d72d2',
                        }}>
                          {pl.targetTypeName}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: '#8b949e' }}>
                        via <span style={{
                          fontStyle: 'italic', color: 'var(--ws-text-secondary, #57606a)',
                        }}>{pl.relationship}</span>
                        {pl.confidence > 0 && (
                          <span style={{ marginLeft: 8, fontVariantNumeric: 'tabular-nums' }}>
                            {Math.round(pl.confidence * 100)}% confidence
                          </span>
                        )}
                      </div>
                      {pl.sourceContext && (
                        <div style={{
                          fontSize: 10, color: '#8b949e', marginTop: 4,
                          fontFamily: "'SF Mono', monospace",
                          padding: '3px 6px', borderRadius: 3,
                          background: 'var(--ws-bg-subtle, #f6f8fa)',
                          maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>
                          {pl.sourceContext}
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div style={{ display: 'flex', gap: 4, flexShrink: 0, alignItems: 'center' }}>
                      {pl.typeExists ? (
                        pl.objectExists && pl.targetObjectId ? (
                          // Target object already exists — resolve directly
                          <button
                            onClick={() => handleResolve(pl.id, pl.targetObjectId!)}
                            disabled={!!actionLoading}
                            style={{
                              padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 600,
                              border: '1px solid rgba(35, 133, 81, 0.25)', background: 'rgba(35, 133, 81, 0.06)',
                              color: '#238551', cursor: 'pointer', fontFamily: 'inherit',
                              opacity: actionLoading === pl.id ? 0.5 : 1,
                            }}
                          >
                            {actionLoading === pl.id ? '…' : 'Link now'}
                          </button>
                        ) : (
                          // Target type exists but object doesn't — search & pick
                          <button
                            onClick={() => {
                              setResolvingLink(pl);
                              setResolveSearch(pl.targetObjectName || '');
                              if (pl.targetTypeId) searchCandidates(pl.targetObjectName || '', pl.targetTypeId);
                            }}
                            disabled={!!actionLoading}
                            style={{
                              padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 600,
                              border: '1px solid rgba(35, 133, 81, 0.25)', background: 'rgba(35, 133, 81, 0.06)',
                              color: '#238551', cursor: 'pointer', fontFamily: 'inherit',
                              opacity: actionLoading === pl.id ? 0.5 : 1,
                            }}
                          >
                            Resolve
                          </button>
                        )
                      ) : (
                        <span style={{
                          fontSize: 10, color: '#8b949e', padding: '4px 8px',
                          background: 'var(--ws-bg-subtle, #f6f8fa)', borderRadius: 3,
                        }}>
                          Type not found
                        </span>
                      )}
                      <button
                        onClick={() => handleReject(pl.id)}
                        disabled={!!actionLoading}
                        style={{
                          padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 600,
                          border: '1px solid rgba(194, 48, 48, 0.2)', background: 'rgba(194, 48, 48, 0.04)',
                          color: '#c23030', cursor: 'pointer', fontFamily: 'inherit',
                          opacity: actionLoading === pl.id ? 0.5 : 1,
                        }}
                      >
                        {actionLoading === pl.id ? '…' : 'Dismiss'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ── Footer ── */}
        <div className={styles.detailFooter}>
          <div className={styles.detailFooterMeta}>
            <span>Created: {new Date(object.created_at).toLocaleDateString()}</span>
            <span>Source: {object.created_by} · Confidence: {Math.round(object.confidence * 100)}%</span>
          </div>
          <div className={styles.detailActions}>
            {onDelete && (
              <button className={styles.detailDeleteBtn} onClick={handleDelete}>
                Archive
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ═══════ Resolve Modal ═══════ */}
      {resolvingLink && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 1100,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0, 0, 0, 0.4)',
        }} onClick={() => { setResolvingLink(null); setResolveCandidates([]); setResolveSearch(''); }}>
          <div style={{
            width: 440, maxWidth: '92vw', maxHeight: '70vh',
            background: 'var(--ws-bg-elevated, #fff)',
            border: '1px solid var(--ws-border-strong, #d0d7de)',
            borderRadius: 8,
            boxShadow: '0 16px 48px rgba(0,0,0,0.18)',
            display: 'flex', flexDirection: 'column',
            overflow: 'hidden',
          }} onClick={e => e.stopPropagation()}>
            {/* Modal header */}
            <div style={{
              padding: '14px 18px', borderBottom: '1px solid var(--ws-border, #e1e4e8)',
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
                  Resolve pending link
                </div>
                <div style={{ fontSize: 11, color: '#8b949e', marginTop: 2 }}>
                  Match &ldquo;{resolvingLink.targetObjectName}&rdquo; ({resolvingLink.targetTypeName}) to an existing object
                </div>
              </div>
              <button
                onClick={() => { setResolvingLink(null); setResolveCandidates([]); setResolveSearch(''); }}
                style={{
                  border: 'none', background: 'none', cursor: 'pointer', padding: 4,
                  color: 'var(--ws-text-tertiary, #8b949e)', borderRadius: 4,
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            {/* Search */}
            <div style={{ padding: '10px 18px', borderBottom: '1px solid var(--ws-border-subtle, #f0f1f3)' }}>
              <input
                type="text"
                value={resolveSearch}
                onChange={e => {
                  setResolveSearch(e.target.value);
                  searchCandidates(e.target.value, resolvingLink.targetTypeId);
                }}
                placeholder="Search objects…"
                autoFocus
                style={{
                  width: '100%', padding: '7px 10px', borderRadius: 4,
                  border: '1px solid var(--ws-border, #d0d7de)',
                  background: 'var(--ws-input-bg, #fff)',
                  fontSize: 13, fontFamily: 'inherit',
                  color: 'var(--ws-text, #24292f)',
                  outline: 'none',
                }}
              />
            </div>

            {/* Candidates list */}
            <div style={{ flex: 1, overflowY: 'auto', minHeight: 120, maxHeight: 300 }}>
              {resolveLoading ? (
                <div style={{ padding: 24, textAlign: 'center', color: '#8b949e', fontSize: 12 }}>
                  Searching…
                </div>
              ) : resolveCandidates.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', color: '#8b949e', fontSize: 12 }}>
                  {resolveSearch ? 'No matches found' : 'Type to search…'}
                </div>
              ) : (
                resolveCandidates.map(c => (
                  <button
                    key={c.id}
                    onClick={() => handleResolve(resolvingLink.id, c.id)}
                    disabled={!!actionLoading}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      width: '100%', padding: '9px 18px',
                      border: 'none', background: 'none',
                      cursor: 'pointer', textAlign: 'left',
                      borderBottom: '1px solid var(--ws-border-subtle, #f0f1f3)',
                      transition: 'background 0.08s',
                      fontFamily: 'inherit',
                      opacity: actionLoading ? 0.5 : 1,
                    }}
                    onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, #f6f8fa)')}
                    onMouseLeave={e => (e.currentTarget.style.background = 'none')}
                  >
                    <div style={{
                      width: 28, height: 28, borderRadius: 6,
                      background: `${objectTypeColor}15`,
                      border: `1px solid ${objectTypeColor}25`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      flexShrink: 0,
                    }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={objectTypeColor} strokeWidth="1.6" strokeLinecap="round">
                        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                      </svg>
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)' }}>
                        {c.name}
                      </div>
                      <div style={{ fontSize: 10, color: '#8b949e' }}>{c.primary_key}</div>
                    </div>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0 }}>
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}