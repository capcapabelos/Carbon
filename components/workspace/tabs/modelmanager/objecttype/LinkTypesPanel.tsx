// components/workspace/tabs/modelmanager/objecttype/LinkTypesPanel.tsx
'use client';

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import styles from './objecttype.module.css';
import type { LinkTypeData, ObjectTypeData } from './ObjectTypeView';
import { renderIconByName, resolveColor } from './IconColorPicker';
import CreateLinkTypeWizard from './CreateLinkTypeWizard';

interface Props {
  objectType: ObjectTypeData;
  linkTypes: LinkTypeData[];
  userId: string;
  onCreated?: () => void;
  onNavigateToObjectType?: (objectTypeId: string) => void;
  onNavigateToLinkType?: (linkType: any) => void;
}

const CARD_W = 190;
const CARD_H = 44;
const GAP_X = 180;
const GAP_Y = 90;
const PAD = 60;

interface NodePos { id: string; name: string; color: string; icon: string; x: number; y: number; isSelf: boolean; }

// ── Popover on click ──
interface PopoverData {
  nodeId: string;
  nodeName: string;
  nodeIcon: string;
  nodeColor: string;
  linkTypes: Array<{ id: string; name: string; displayName: string; cardinality: string; direction: 'out' | 'in' }>;
  x: number;
  y: number;
}

type ViewMode = 'graph' | 'list';

function cardinalityLabel(c: string) {
  return c.replace(/_/g, ' : ').replace('one', '1').replace('many', 'N');
}

// Clip a line going from card center (cx, cy) toward (tx, ty) so it ends
// exactly on the card's perimeter (with a small padding) instead of cutting
// through the box. Using axis-aligned rectangle intersection.
function clipToCard(cx: number, cy: number, tx: number, ty: number, halfW: number, halfH: number, pad = 2) {
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const tX = dx === 0 ? Infinity : Math.abs((halfW + pad) / dx);
  const tY = dy === 0 ? Infinity : Math.abs((halfH + pad) / dy);
  const t = Math.min(tX, tY);
  return { x: cx + dx * t, y: cy + dy * t };
}

export default function LinkTypesPanel({ objectType, linkTypes, userId, onCreated, onNavigateToObjectType, onNavigateToLinkType }: Props) {
  const [popover, setPopover] = useState<PopoverData | null>(null);
  const [showWizard, setShowWizard] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('graph');
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [zoom, setZoom] = useState(1);
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Close popover on outside click
  useEffect(() => {
    if (!popover) return;
    const handler = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) setPopover(null);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [popover]);

  // Focus search input when opened
  useEffect(() => {
    if (showSearch) setTimeout(() => searchRef.current?.focus(), 50);
  }, [showSearch]);

  // Zoom controls
  const zoomIn = useCallback(() => setZoom(z => Math.min(z + 0.15, 2)), []);
  const zoomOut = useCallback(() => setZoom(z => Math.max(z - 0.15, 0.4)), []);
  const zoomFit = useCallback(() => setZoom(1), []);

  // ── Build graph nodes ──
  const { nodes, edges, svgW, svgH } = useMemo(() => {
    const relatedMap = new Map<string, { id: string; name: string; color: string; icon: string }>();
    for (const lt of linkTypes) {
      const otherId = lt.source_type_id === objectType.id ? lt.target_type_id : lt.source_type_id;
      const otherName = lt.source_type_id === objectType.id ? lt.target_type_name : lt.source_type_name;
      const otherColor = lt.source_type_id === objectType.id ? lt.target_type_color : lt.source_type_color;
      const otherIcon = lt.source_type_id === objectType.id ? lt.target_type_icon : lt.source_type_icon;
      if (otherId && otherId !== objectType.id && !relatedMap.has(otherId)) {
        relatedMap.set(otherId, { id: otherId, name: otherName || '', color: otherColor || '#2d72d2', icon: otherIcon || 'cube' });
      }
    }

    const related = Array.from(relatedMap.values());
    const totalNodes = related.length + 1;

    const cols = Math.max(2, Math.ceil(Math.sqrt(totalNodes + 1)));
    const rows = Math.ceil((totalNodes + 1) / cols);

    const selfCol = Math.floor(cols / 2);
    const selfRow = Math.floor(rows / 2);

    const nodePositions: NodePos[] = [];

    nodePositions.push({
      id: objectType.id,
      name: objectType.name,
      color: objectType.color,
      icon: objectType.icon || 'cube',
      x: PAD + selfCol * (CARD_W + GAP_X),
      y: PAD + selfRow * (CARD_H + GAP_Y),
      isSelf: true,
    });

    let idx = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (r === selfRow && c === selfCol) continue;
        if (idx >= related.length) break;
        const rel = related[idx];
        nodePositions.push({
          id: rel.id,
          name: rel.name,
          color: rel.color,
          icon: rel.icon,
          x: PAD + c * (CARD_W + GAP_X),
          y: PAD + r * (CARD_H + GAP_Y),
          isSelf: false,
        });
        idx++;
      }
    }

    const edgeList = linkTypes.map(lt => ({
      id: lt.id, srcId: lt.source_type_id, tgtId: lt.target_type_id, name: lt.name,
    }));

    const maxX = Math.max(...nodePositions.map(n => n.x)) + CARD_W + PAD;
    const maxY = Math.max(...nodePositions.map(n => n.y)) + CARD_H + PAD + 60;

    return { nodes: nodePositions, edges: edgeList, svgW: maxX, svgH: maxY };
  }, [objectType, linkTypes]);

  const nodeById = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);

  // "Create new link type" button position — bottom-right of graph
  const createBtnPos = useMemo(() => {
    const maxX = Math.max(...nodes.map(n => n.x));
    const maxY = Math.max(...nodes.map(n => n.y));
    return { x: maxX + CARD_W + GAP_X - 40, y: maxY };
  }, [nodes]);

  const handleNodeClick = (node: NodePos, e: React.MouseEvent) => {
    if (node.isSelf) return;

    const relatedLinkTypes = linkTypes
      .filter(lt => lt.source_type_id === node.id || lt.target_type_id === node.id)
      .map(lt => ({
        id: lt.id,
        name: lt.name,
        displayName: lt.display_name || lt.name,
        cardinality: lt.cardinality,
        direction: (lt.source_type_id === objectType.id ? 'out' : 'in') as 'out' | 'in',
      }));

    setPopover({
      nodeId: node.id,
      nodeName: node.name,
      nodeIcon: node.icon,
      nodeColor: node.color,
      linkTypes: relatedLinkTypes,
      x: node.x + CARD_W / 2,
      y: node.y + CARD_H + 8,
    });
  };

  // Filtered link types for list view
  const filteredLinkTypes = useMemo(() => {
    if (!searchQuery.trim()) return linkTypes;
    const q = searchQuery.toLowerCase();
    return linkTypes.filter(lt =>
      (lt.display_name || lt.name).toLowerCase().includes(q) ||
      (lt.source_type_name || '').toLowerCase().includes(q) ||
      (lt.target_type_name || '').toLowerCase().includes(q)
    );
  }, [linkTypes, searchQuery]);

  return (
    <div className={styles.section}>
      {/* ── Toolbar ── */}
      <div className={styles.sectionHeader}>
        <span className={styles.sectionTitle}>
          Link types
          <span className={styles.sectionCount}>{linkTypes.length}</span>
        </span>
        <div className={styles.sectionActions}>
          {/* Search */}
          {showSearch ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', borderRadius: 4, padding: '2px 6px', background: 'var(--ws-bg-elevated, #fff)' }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                ref={searchRef}
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Filter…"
                style={{ border: 'none', background: 'none', outline: 'none', fontSize: 12, width: 100, fontFamily: 'inherit', color: 'var(--ws-text, #24292f)' }}
                onKeyDown={e => { if (e.key === 'Escape') { setShowSearch(false); setSearchQuery(''); } }}
              />
            </div>
          ) : (
            <button className={styles.sectionBtn} onClick={() => setShowSearch(true)} title="Search link types" style={{ padding: '5px 7px' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </button>
          )}

          {/* New button */}
          <button className={styles.sectionBtn} onClick={() => setShowWizard(true)}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <circle cx="12" cy="12" r="10" /><path d="M12 8v8M8 12h8" />
            </svg>
            New
          </button>

          {/* Filter icon */}
          <button className={styles.sectionBtn} title="Filter" style={{ padding: '5px 7px' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
            </svg>
          </button>

          {/* View toggle: graph / list */}
          <div style={{ display: 'flex', border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', borderRadius: 4, overflow: 'hidden' }}>
            <button
              onClick={() => setViewMode('graph')}
              title="Graph view"
              style={{
                padding: '4px 6px', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center',
                background: viewMode === 'graph' ? 'var(--ws-bg-hover, rgba(0,0,0,0.06))' : 'transparent',
                color: viewMode === 'graph' ? 'var(--ws-text, #24292f)' : 'var(--ws-text-tertiary, #8b949e)',
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="6" cy="6" r="3" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="18" r="3" />
                <path d="M9 6h6M6 9v6M18 9v6" />
              </svg>
            </button>
            <button
              onClick={() => setViewMode('list')}
              title="List view"
              style={{
                padding: '4px 6px', border: 'none', borderLeft: '1px solid var(--ws-border, rgba(0,0,0,0.08))', cursor: 'pointer', display: 'flex', alignItems: 'center',
                background: viewMode === 'list' ? 'var(--ws-bg-hover, rgba(0,0,0,0.06))' : 'transparent',
                color: viewMode === 'list' ? 'var(--ws-text, #24292f)' : 'var(--ws-text-tertiary, #8b949e)',
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* ── Body ── */}
      <div className={styles.sectionBody} style={{ position: 'relative' }}>
        {linkTypes.length === 0 ? (
          <div className={styles.sectionEmpty} style={{ minHeight: 320, gap: 14 }}>
            <div className={styles.sectionEmptyIconOutlined}>
              {renderIconByName('link', 84, '#8b8b96')}
            </div>
            <div style={{ whiteSpace: 'nowrap' }}>
              No link types defined yet.
            </div>
          </div>
        ) : viewMode === 'graph' ? (
          /* ── Graph view ── */
          <div style={{ position: 'relative' }}>
            {/* Zoom controls */}
            <div style={{
              position: 'absolute', top: 12, left: 12, zIndex: 5,
              display: 'flex', flexDirection: 'column', gap: 2,
              background: 'var(--ws-bg-elevated, #fff)',
              border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
              borderRadius: 6, overflow: 'hidden',
              boxShadow: '0 1px 4px var(--ws-shadow, rgba(0,0,0,0.06))',
            }}>
              <button onClick={zoomIn} title="Zoom in" style={{ padding: '6px 8px', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-secondary, #57606a)', display: 'flex' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="11" y1="8" x2="11" y2="14" /><line x1="8" y1="11" x2="14" y2="11" />
                </svg>
              </button>
              <div style={{ height: 1, background: 'var(--ws-border, rgba(0,0,0,0.06))' }} />
              <button onClick={zoomOut} title="Zoom out" style={{ padding: '6px 8px', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-secondary, #57606a)', display: 'flex' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="8" y1="11" x2="14" y2="11" />
                </svg>
              </button>
              <div style={{ height: 1, background: 'var(--ws-border, rgba(0,0,0,0.06))' }} />
              <button onClick={zoomFit} title="Fit to view" style={{ padding: '6px 8px', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-secondary, #57606a)', display: 'flex' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                </svg>
              </button>
            </div>

            <div ref={containerRef} style={{ overflow: 'auto', position: 'relative', minHeight: 280 }}>
              <div style={{ transform: `scale(${zoom})`, transformOrigin: 'top left', transition: 'transform 0.15s ease' }}>
                <svg width={svgW} height={svgH} style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none' }}>
                  {edges.map(edge => {
                    const src = nodeById.get(edge.srcId);
                    const tgt = nodeById.get(edge.tgtId);
                    if (!src || !tgt) return null;
                    const sx = src.x + CARD_W / 2;
                    const sy = src.y + CARD_H / 2;
                    const tx = tgt.x + CARD_W / 2;
                    const ty = tgt.y + CARD_H / 2;
                    const start = clipToCard(sx, sy, tx, ty, CARD_W / 2, CARD_H / 2, 2);
                    const end = clipToCard(tx, ty, sx, sy, CARD_W / 2, CARD_H / 2, 2);
                    return (
                      <line key={edge.id} x1={start.x} y1={start.y} x2={end.x} y2={end.y}
                        stroke="var(--ws-border-strong, rgba(0,0,0,0.18))" strokeWidth={1.25} strokeLinecap="round" />
                    );
                  })}
                </svg>

                <div style={{ position: 'relative', width: svgW, height: svgH }}>
                  {nodes.map(node => (
                    <div
                      key={node.id}
                      onClick={(e) => handleNodeClick(node, e)}
                      style={{
                        position: 'absolute',
                        left: node.x,
                        top: node.y,
                        width: CARD_W,
                        height: CARD_H,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '0 14px',
                        borderRadius: 6,
                        border: `1px solid ${node.isSelf ? resolveColor(node.color) + '40' : 'var(--ws-border, rgba(0,0,0,0.08))'}`,
                        background: node.isSelf ? resolveColor(node.color) + '08' : 'var(--ws-bg-elevated, #fff)',
                        cursor: node.isSelf ? 'default' : 'pointer',
                        transition: 'box-shadow 0.12s, border-color 0.12s',
                        boxShadow: popover?.nodeId === node.id ? `0 0 0 2px ${resolveColor(node.color)}40` : '0 1px 3px var(--ws-shadow, rgba(0,0,0,0.04))',
                        zIndex: 1,
                      }}
                      onMouseEnter={e => { if (!node.isSelf) e.currentTarget.style.borderColor = resolveColor(node.color) + '60'; }}
                      onMouseLeave={e => { if (!node.isSelf) e.currentTarget.style.borderColor = 'var(--ws-border, rgba(0,0,0,0.08))'; }}
                    >
                      {renderIconByName(node.icon, 16, node.color)}
                      <span style={{
                        fontSize: 13, fontWeight: 500,
                        color: 'var(--ws-text, #24292f)',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        flex: 1,
                      }}>
                        {node.name}
                      </span>
                    </div>
                  ))}

                  {/* Create new link type button — bottom right of graph */}
                  <button
                    onClick={() => setShowWizard(true)}
                    style={{
                      position: 'absolute',
                      left: createBtnPos.x,
                      top: createBtnPos.y,
                      width: CARD_W + 20,
                      height: CARD_H,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      padding: '0 14px',
                      borderRadius: 6,
                      border: '1.5px dashed var(--ws-border-strong, rgba(0,0,0,0.15))',
                      background: 'var(--ws-bg-subtle, #fafbfc)',
                      cursor: 'pointer',
                      fontSize: 13,
                      fontWeight: 500,
                      fontFamily: 'inherit',
                      color: 'var(--ws-text-secondary, #57606a)',
                      transition: 'border-color 0.12s, background 0.12s',
                      zIndex: 1,
                    }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = '#2d72d2'; e.currentTarget.style.color = '#2d72d2'; }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--ws-border-strong, rgba(0,0,0,0.15))'; e.currentTarget.style.color = 'var(--ws-text-secondary, #57606a)'; }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <circle cx="12" cy="12" r="10" /><path d="M12 8v8M8 12h8" />
                    </svg>
                    Create new link type
                  </button>
                </div>

                {/* Popover */}
                {popover && (
                  <div
                    ref={popoverRef}
                    style={{
                      position: 'absolute',
                      left: popover.x,
                      top: popover.y,
                      transform: 'translateX(-50%)',
                      width: 280,
                      background: 'var(--ws-bg-elevated, #fff)',
                      border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
                      borderRadius: 8,
                      boxShadow: '0 8px 24px var(--ws-shadow-heavy, rgba(0,0,0,0.12))',
                      zIndex: 10,
                      overflow: 'hidden',
                    }}
                  >
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 8,
                      padding: '10px 14px',
                      borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
                      cursor: 'pointer',
                    }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.03))')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                      onClick={() => {
                        if (onNavigateToObjectType && popover.nodeId !== objectType.id) {
                          onNavigateToObjectType(popover.nodeId);
                          setPopover(null);
                        }
                      }}
                    >
                      {renderIconByName(popover.nodeIcon, 16, popover.nodeColor)}
                      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #24292f)', flex: 1 }}>
                        {popover.nodeName}
                      </span>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-quaternary, #b1bac4)" strokeWidth="2" strokeLinecap="round">
                        <path d="M5 12h14M12 5l7 7-7 7" />
                      </svg>
                    </div>

                    {popover.linkTypes.length > 0 && (
                      <>
                        <div style={{
                          padding: '6px 14px 4px', fontSize: 10, fontWeight: 600,
                          color: 'var(--ws-text-tertiary, #8b949e)',
                          textTransform: 'uppercase', letterSpacing: '0.04em',
                        }}>
                          Link types
                        </div>
                        {popover.linkTypes.map(lt => (
                          <div key={lt.id} style={{
                            display: 'flex', alignItems: 'center', gap: 8,
                            padding: '8px 14px', cursor: 'pointer',
                            transition: 'background 0.08s',
                          }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.03))')}
                            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                            onClick={() => {
                              if (onNavigateToLinkType) {
                                const fullLt = linkTypes.find(l => l.id === lt.id);
                                if (fullLt) {
                                  onNavigateToLinkType({
                                    ...fullLt,
                                    source_type_name: fullLt.source_type_name || '',
                                    target_type_name: fullLt.target_type_name || '',
                                    source_type_color: fullLt.source_type_color || '#2d72d2',
                                    target_type_color: fullLt.target_type_color || '#2d72d2',
                                    link_count: 0,
                                    status: 'active',
                                    created_at: '',
                                  });
                                  setPopover(null);
                                }
                              }
                            }}
                          >
                            {renderIconByName('link', 14, 'var(--ws-text-tertiary, #8b949e)')}
                            <span style={{ fontSize: 12, color: 'var(--ws-text, #24292f)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {lt.displayName}
                            </span>
                            <span style={{
                              fontSize: 10, fontWeight: 500, padding: '1px 5px', borderRadius: 3,
                              background: 'var(--ws-bg-hover, rgba(0,0,0,0.04))',
                              color: 'var(--ws-text-tertiary, #8b949e)',
                            }}>
                              {lt.cardinality.replace(/_/g, ':')}
                            </span>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* ── List view ── */
          <div style={{ padding: 0 }}>
            {filteredLinkTypes.length === 0 ? (
              <div style={{ padding: '20px 16px', textAlign: 'center', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                No link types match your search.
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))' }}>
                    <th style={{ textAlign: 'left', padding: '8px 16px', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Name</th>
                    <th style={{ textAlign: 'left', padding: '8px 16px', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Source</th>
                    <th style={{ textAlign: 'left', padding: '8px 16px', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Target</th>
                    <th style={{ textAlign: 'right', padding: '8px 16px', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Cardinality</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLinkTypes.map(lt => (
                    <tr key={lt.id} style={{ borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.03))', cursor: 'pointer', transition: 'background 0.08s' }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.02))')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <td style={{ padding: '10px 16px', fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {renderIconByName('link', 14, '#2d72d2')}
                          {lt.display_name || lt.name}
                        </div>
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: 12, color: 'var(--ws-text-secondary, #57606a)' }}>
                        {lt.source_type_name || '—'}
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: 12, color: 'var(--ws-text-secondary, #57606a)' }}>
                        {lt.target_type_name || '—'}
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'right', fontWeight: 500 }}>
                        {cardinalityLabel(lt.cardinality)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {showWizard && (
        <CreateLinkTypeWizard
          sourceObjectType={{ id: objectType.id, name: objectType.name, color: objectType.color, icon: objectType.icon }}
          userId={userId}
          onClose={() => setShowWizard(false)}
          onCreated={() => { setShowWizard(false); onCreated?.(); }}
        />
      )}
    </div>
  );
}
