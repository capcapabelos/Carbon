// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/linktypes/LinkTypeDetailView.tsx
// Detailed view of a single link type (Node Ontology Manager style)
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import s from './linktypes.module.css';
import { renderIconByName, renderDataTypeIcon } from '../objecttype/IconColorPicker';
import type { LinkTypeRecord } from './types';
import SwitchToDatasetModal from './SwitchToDatasetModal';
import LinkSchemaHealthBanner from './schema-resolution/LinkSchemaHealthBanner';
import BindingTimeline from '../objecttype/schema-resolution/BindingTimeline';
import { useBindingHistory } from '../objecttype/schema-resolution/useBindingHistory';

interface Props {
  linkType: LinkTypeRecord;
  userId: string;
  onBack: () => void;
  onUpdated?: () => void;
  onPendingChange?: (edits: number, warnings: number, errors: number, saveFn: (() => Promise<void>) | null, changesList?: any[]) => void;
}

type DetailTab = 'overview' | 'datasources' | 'usage' | 'history';
type JoinMethod = 'fk' | 'dataset' | 'object_type';

interface OtOption {
  id: string; name: string; color: string; icon: string;
  primary_key_column?: string;
  status?: string; description?: string;
  object_count?: number; property_count?: number;
}

interface OtPropInfo {
  column_name: string; display_name: string; data_type: string; role: string | null;
}

interface PropOption {
  column_name: string; display_name: string; data_type: string; role: string | null;
}

function cardinalityText(c: string) {
  switch (c) {
    case 'one_to_one': return 'One-to-one';
    case 'one_to_many': return 'One-to-many';
    case 'many_to_one': return 'Many-to-one';
    case 'many_to_many': return 'Many-to-many';
    default: return c;
  }
}

function cardinalityLabel(c: string) {
  switch (c) {
    case 'one_to_one': return '1 : 1';
    case 'one_to_many': return '1 : N';
    case 'many_to_one': return 'N : 1';
    case 'many_to_many': return 'N : N';
    default: return c;
  }
}

function fwdWord(c: string): string {
  return (c === 'many_to_one' || c === 'one_to_one') ? 'one' : 'many';
}

function revWord(c: string): string {
  return (c === 'one_to_many' || c === 'one_to_one') ? 'one' : 'many';
}

function detectJoinMethod(lt: LinkTypeRecord): JoinMethod {
  const meta = lt.metadata;
  if (meta?.join_method === 'backing_object') return 'object_type';
  if (meta?.join_method === 'join_table') return 'dataset';
  if (lt.foreign_key_column) return 'fk';
  return 'fk'; // default
}

// ── Object Type selector dropdown (portal-based with detail panel) ──
function OtSelector({ value, options, onChange, color, disabledFn, userId }: {
  value: string; options: OtOption[]; onChange: (id: string) => void; color: string;
  disabledFn?: (ot: OtOption) => string | null;
  userId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [tooltipInfo, setTooltipInfo] = useState<{ text: string; top: number; left: number } | null>(null);
  const [pos, setPos] = useState({ top: 0, left: 0, width: 0, flipUp: false });
  const [detailProps, setDetailProps] = useState<OtPropInfo[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fetchIdRef = useRef('');

  const selected = options.find(o => o.id === value);
  const hovered = options.find(o => o.id === hoveredId) || selected;
  const filtered = useMemo(() => {
    if (!search.trim()) return options;
    return options.filter(o => o.name.toLowerCase().includes(search.trim().toLowerCase()));
  }, [options, search]);

  // Compute position from trigger
  const updatePos = useCallback(() => {
    if (!triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    const popoverH = 380;
    const spaceBelow = window.innerHeight - r.bottom;
    const flipUp = spaceBelow < popoverH && r.top > popoverH;
    setPos({ top: flipUp ? r.top - 4 : r.bottom + 4, left: r.left, width: r.width, flipUp });
  }, []);

  useEffect(() => {
    if (open) {
      setSearch('');
      setHoveredId(null);
      setDetailProps([]);
      updatePos();
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open, updatePos]);

  // Reposition on scroll/resize
  useEffect(() => {
    if (!open) return;
    const handler = () => updatePos();
    window.addEventListener('scroll', handler, true);
    window.addEventListener('resize', handler);
    return () => { window.removeEventListener('scroll', handler, true); window.removeEventListener('resize', handler); };
  }, [open, updatePos]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || popoverRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  // Fetch properties when hovered OT changes
  useEffect(() => {
    if (!hovered?.id || !userId) { setDetailProps([]); return; }
    const otId = hovered.id;
    fetchIdRef.current = otId;
    setDetailLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/model?objectTypeId=${otId}`);
        if (!res.ok || fetchIdRef.current !== otId) return;
        const data = await res.json();
        if (fetchIdRef.current !== otId) return;
        setDetailProps((data.properties || []).map((p: any) => ({
          column_name: p.column_name, display_name: p.display_name,
          data_type: p.data_type || 'Text', role: p.role,
        })));
      } catch {} finally {
        if (fetchIdRef.current === otId) setDetailLoading(false);
      }
    })();
  }, [hovered?.id, userId]);

  return (
    <div className={s.cfgOtSelector}>
      <button ref={triggerRef} className={`${s.cfgOtBtn} ${open ? s.cfgOtBtnOpen : ''}`} onClick={() => setOpen(o => !o)}>
        {selected ? (
          <>
            {renderIconByName(selected.icon || 'cube', 14, selected.color || color)}
            <span className={s.cfgOtBtnName}>{selected.name}</span>
          </>
        ) : (
          <span className={s.cfgOtBtnPlaceholder}>Select object type</span>
        )}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <polyline points={open ? '18 15 12 9 6 15' : '6 9 12 15 18 9'} />
        </svg>
      </button>
      {open && createPortal(
        <div
          ref={popoverRef}
          className={s.cfgOtPopover}
          style={pos.flipUp
            ? { bottom: window.innerHeight - pos.top, left: pos.left, minWidth: Math.max(pos.width, 520) }
            : { top: pos.top, left: pos.left, minWidth: Math.max(pos.width, 520) }
          }
        >
          {/* Left: search + list */}
          <div className={s.cfgOtPopoverList}>
            <div className={s.cfgOtSearchRow}>
              <svg className={s.cfgOtSearchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                ref={inputRef}
                className={s.cfgOtSearchInput}
                placeholder="Search..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}
              />
            </div>
            <div className={s.cfgOtItemsScroll}>
              {filtered.length === 0 ? (
                <div className={s.cfgOtEmpty}>No results found</div>
              ) : (
                filtered.map(ot => {
                  const disabledReason = disabledFn?.(ot) || null;
                  return (
                    <div
                      key={ot.id}
                      className={`${s.cfgOtItem} ${ot.id === value ? s.cfgOtItemActive : ''} ${hoveredId === ot.id ? s.cfgOtItemHovered : ''} ${disabledReason ? s.cfgOtItemDisabled : ''}`}
                      onClick={() => { if (!disabledReason) { onChange(ot.id); setOpen(false); setSearch(''); } }}
                      onMouseEnter={(e) => {
                        setHoveredId(ot.id);
                        if (disabledReason) {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setTooltipInfo({ text: disabledReason, top: rect.bottom + 4, left: rect.left + rect.width / 2 });
                        } else {
                          setTooltipInfo(null);
                        }
                      }}
                      onMouseLeave={() => setTooltipInfo(null)}
                    >
                      {renderIconByName(ot.icon || 'cube', 16, ot.color || '#2d72d2')}
                      <span className={s.cfgOtItemName}>{ot.name}</span>
                      <span className={`${s.cfgOtItemStatus} ${
                        ot.status === 'active' ? s.cfgOtItemStatusActive
                        : ot.status === 'draft' ? s.cfgOtItemStatusDraft
                        : ''
                      }`} />
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: detail panel */}
          {hovered && (
            <div className={s.cfgOtPopoverDetail}>
              <div className={s.cfgOtDetailHeader}>
                <div className={s.cfgOtDetailIconBox} style={{ background: `${hovered.color || '#2d72d2'}18` }}>
                  {renderIconByName(hovered.icon || 'cube', 20, hovered.color || '#2d72d2')}
                </div>
                <div>
                  <div className={s.cfgOtDetailName}>{hovered.name}</div>
                  <div className={s.cfgOtDetailCount}>
                    {(hovered.object_count || 0).toLocaleString()} object{hovered.object_count !== 1 ? 's' : ''}
                  </div>
                </div>
              </div>
              {hovered.description && <div className={s.cfgOtDetailDesc}>{hovered.description}</div>}
              <div className={s.cfgOtDetailPropsTitle}>
                Properties {!detailLoading && `(${detailProps.length})`}
              </div>
              <div className={s.cfgOtDetailPropsList}>
                {detailLoading ? (
                  <div className={s.cfgOtDetailPropsLoading}>Loading...</div>
                ) : detailProps.length === 0 ? (
                  <div className={s.cfgOtDetailPropsLoading}>No properties</div>
                ) : (
                  detailProps.map(p => (
                    <div key={p.column_name} className={s.cfgOtDetailPropRow}>
                      <span className={s.cfgOtDetailPropIcon}>{renderDataTypeIcon(p.data_type, 14)}</span>
                      <span className={s.cfgOtDetailPropName}>{p.display_name || p.column_name}</span>
                      {(p.role === 'primary' || p.role === 'both') && <span className={s.cfgOtDetailPropBadge} title="Primary key">{renderIconByName('key', 12, '#2d72d2')}</span>}
                      {(p.role === 'title' || p.role === 'both') && <span className={s.cfgOtDetailPropBadge} title="Title">{renderIconByName('tag', 12, '#57606a')}</span>}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Disabled tooltip */}
          {tooltipInfo && (
            <div className={s.cfgOtTooltip} style={{ top: tooltipInfo.top, left: tooltipInfo.left }}>
              {tooltipInfo.text}
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}

// ── Property selector dropdown ──
function PropSelector({ value, options, onChange, pkType }: {
  value: string; options: PropOption[]; onChange: (col: string) => void; pkType?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [hoveredProp, setHoveredProp] = useState<PropOption | null>(null);
  const selected = options.find(o => o.column_name === value);
  const filtered = search
    ? options.filter(o => o.column_name.toLowerCase().includes(search.toLowerCase()) || o.display_name.toLowerCase().includes(search.toLowerCase()))
    : options;

  return (
    <div className={s.cfgPropSelector}>
      <button className={s.cfgPropBtn} onClick={() => setOpen(!open)}>
        {renderIconByName('citation', 14, '#8b949e')}
        <span className={s.cfgPropBtnName}>{selected?.display_name || selected?.column_name || 'Select property'}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <polyline points={open ? '18 15 12 9 6 15' : '6 9 12 15 18 9'} />
        </svg>
      </button>
      {open && (
        <div className={s.cfgPropDropdown}>
          <div className={s.cfgOtSearchRow}>
            {renderIconByName('search', 13, '#8b949e')}
            <input
              className={s.cfgOtSearchInput}
              placeholder="Select column"
              value={search}
              onChange={e => setSearch(e.target.value)}
              autoFocus
            />
          </div>
          <div className={s.cfgPropListWrap}>
            <div className={s.cfgPropList}>
              {filtered.map(p => {
                const isSelected = p.column_name === value;
                return (
                  <button
                    key={p.column_name}
                    className={`${s.cfgPropItem} ${isSelected ? s.cfgPropItemActive : ''}`}
                    onClick={() => { onChange(p.column_name); setOpen(false); setSearch(''); }}
                    onMouseEnter={() => setHoveredProp(p)}
                  >
                    {renderIconByName('th-list', 13, '#8b949e')}
                    <span>{p.display_name || p.column_name}</span>
                    {isSelected && (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>
                    )}
                  </button>
                );
              })}
            </div>
            {hoveredProp && (
              <div className={s.cfgPropPreview}>
                <div className={s.cfgPropPreviewIcon}>
                  {renderIconByName('th-list', 16, '#2d72d2')}
                </div>
                <div className={s.cfgPropPreviewName}>{hoveredProp.display_name || hoveredProp.column_name}</div>
                <div className={s.cfgPropPreviewRow}>
                  <span className={s.cfgPropPreviewLabel}>Type</span>
                  <span className={s.cfgPropPreviewType}>{hoveredProp.data_type}</span>
                </div>
                <div className={s.cfgPropPreviewRow}>
                  <span className={s.cfgPropPreviewLabel}>Column</span>
                  <span>{hoveredProp.column_name}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function LinkTypeDetailView({ linkType: lt, userId, onBack, onUpdated, onPendingChange }: Props) {
  const [tab, setTab] = useState<DetailTab>('overview');

  // Editable configuration state
  const initialMethod = detectJoinMethod(lt);
  const [joinMethod, setJoinMethod] = useState<JoinMethod>(initialMethod);
  const [sourceTypeId, setSourceTypeId] = useState(lt.source_type_id);
  const [targetTypeId, setTargetTypeId] = useState(lt.target_type_id);
  const [fkColumn, setFkColumn] = useState(lt.foreign_key_column || '');
  const [confirmDialog, setConfirmDialog] = useState<{ from: JoinMethod; to: JoinMethod } | null>(null);
  const [showDatasetModal, setShowDatasetModal] = useState(false);
  const [saving, setSaving] = useState(false);

  // Backing object type data (for object_type join method)
  const backingMeta = lt.metadata || {};
  const initialBackingOtId = (backingMeta.backing_object_type_id as string) || '';
  const [backingTypeId, setBackingTypeId] = useState(initialBackingOtId);
  const [backingOt, setBackingOt] = useState<OtOption | null>(null);
  const [backingFkLinks, setBackingFkLinks] = useState<any[]>([]);
  const [allLinkTypes, setAllLinkTypes] = useState<any[]>([]);

  // Saved baseline (to track hasChanges after save without going back)
  const [savedBaseline, setSavedBaseline] = useState({
    sourceTypeId: lt.source_type_id,
    targetTypeId: lt.target_type_id,
    fkColumn: lt.foreign_key_column || '',
    joinMethod: initialMethod,
    backingTypeId: initialBackingOtId,
  });

  // If this is a reverse link without backing_object_type_id, resolve it from the forward link
  useEffect(() => {
    if (backingTypeId || joinMethod !== 'object_type') return;
    const reverseOf = backingMeta.reverse_of as string | undefined;
    if (!reverseOf) return;
    (async () => {
      try {
        const res = await fetch(`/api/model?scope=link_type_by_id&linkTypeId=${reverseOf}`);
        if (!res.ok) return;
        const data = await res.json();
        const fwdBackingId = data.linkType?.metadata?.backing_object_type_id;
        if (fwdBackingId) {
          setBackingTypeId(fwdBackingId);
          setSavedBaseline(prev => ({ ...prev, backingTypeId: fwdBackingId }));
        }
      } catch {}
    })();
  }, [backingTypeId, joinMethod, userId, backingMeta.reverse_of]);

  // Data
  const [allTypes, setAllTypes] = useState<OtOption[]>([]);
  const [sourceProps, setSourceProps] = useState<PropOption[]>([]);
  const [targetProps, setTargetProps] = useState<PropOption[]>([]);

  // Load all object types
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/model`);
        if (!res.ok) return;
        const data = await res.json();
        setAllTypes((data.objectTypes || []).map((ot: any) => ({
          id: ot.id, name: ot.name, color: ot.color || '#2d72d2',
          icon: ot.icon || 'cube', primary_key_column: ot.primary_key_column || null,
          status: ot.status || 'active', description: ot.description || '',
          object_count: ot.object_count || 0, property_count: ot.property_count || 0,
        })));
      } catch {}
    })();
  }, [userId]);

  // Load source properties
  useEffect(() => {
    if (!sourceTypeId) return;
    (async () => {
      try {
        const res = await fetch(`/api/model?objectTypeId=${sourceTypeId}`);
        if (!res.ok) return;
        const data = await res.json();
        setSourceProps((data.properties || []).map((p: any) => ({
          column_name: p.column_name, display_name: p.display_name,
          data_type: p.data_type || 'Text', role: p.role,
        })));
      } catch {}
    })();
  }, [sourceTypeId, userId]);

  // Load target properties
  useEffect(() => {
    if (!targetTypeId) return;
    (async () => {
      try {
        const res = await fetch(`/api/model?objectTypeId=${targetTypeId}`);
        if (!res.ok) return;
        const data = await res.json();
        setTargetProps((data.properties || []).map((p: any) => ({
          column_name: p.column_name, display_name: p.display_name,
          data_type: p.data_type || 'Text', role: p.role,
        })));
      } catch {}
    })();
  }, [targetTypeId, userId]);

  // Load backing OT info and FK link references (for object_type join method)
  useEffect(() => {
    if (joinMethod !== 'object_type' || !backingTypeId) {
      setBackingOt(null);
      setBackingFkLinks([]);
      return;
    }
    // Try resolving from allTypes first (avoids extra fetch)
    const fromAll = allTypes.find(t => t.id === backingTypeId);
    if (fromAll) {
      setBackingOt(fromAll);
    } else {
      // Fetch from API if not in allTypes yet
      (async () => {
        try {
          const otRes = await fetch(`/api/model?objectTypeId=${backingTypeId}`);
          if (otRes.ok) {
            const otData = await otRes.json();
            const ot = otData.objectType;
            if (ot) setBackingOt({ id: ot.id, name: ot.name, color: ot.color || '#2d72d2', icon: ot.icon || 'cube', primary_key_column: ot.primary_key_column });
          }
        } catch {}
      })();
    }
    // Load all link types (for FK refs display and validation)
    (async () => {
      try {
        const ltRes = await fetch(`/api/model?scope=all_link_types`);
        if (ltRes.ok) {
          const ltData = await ltRes.json();
          const lts = ltData.linkTypes || [];
          setAllLinkTypes(lts);
          const fkLinks = lts.filter((l: any) =>
            l.source_type_id === backingTypeId &&
            (l.target_type_id === sourceTypeId || l.target_type_id === targetTypeId)
          );
          setBackingFkLinks(fkLinks);
        }
      } catch {}
    })();
  }, [joinMethod, backingTypeId, userId, sourceTypeId, targetTypeId, allTypes]);

  const srcOt = useMemo(() => allTypes.find(t => t.id === sourceTypeId), [allTypes, sourceTypeId]);
  const tgtOt = useMemo(() => allTypes.find(t => t.id === targetTypeId), [allTypes, targetTypeId]);

  const srcIcon = srcOt?.icon || lt.source_type_icon || 'cube';
  const tgtIcon = tgtOt?.icon || lt.target_type_icon || 'cube';
  const srcColor = srcOt?.color || lt.source_type_color || '#2d72d2';
  const tgtColor = tgtOt?.color || lt.target_type_color || '#2d72d2';
  const srcName = srcOt?.name || lt.source_type_name;
  const tgtName = tgtOt?.name || lt.target_type_name;

  // Check if otA has a many-to-one (or FK) relationship with otB (in either direction)
  const hasLinkBetween = useCallback((otAId: string, otBId: string): boolean => {
    return allLinkTypes.some(l => {
      const connects = (l.source_type_id === otAId && l.target_type_id === otBId) || (l.source_type_id === otBId && l.target_type_id === otAId);
      if (!connects) return false;
      if (l.foreign_key_column) return true;
      if (l.cardinality === 'many_to_one' || l.cardinality === 'one_to_many') return true;
      return false;
    });
  }, [allLinkTypes]);

  // Disabled function for backing OT selector — must have many-to-one links with BOTH sides
  const backingDisabledFn = useCallback((ot: OtOption): string | null => {
    if (ot.id === sourceTypeId) return 'Cannot be the same as the source object type.';
    if (ot.id === targetTypeId) return 'Cannot be the same as the target object type.';
    const hasLinkToSource = hasLinkBetween(ot.id, sourceTypeId);
    const hasLinkToTarget = hasLinkBetween(ot.id, targetTypeId);
    if (!hasLinkToSource && !hasLinkToTarget) return `Must have many-to-one link types with both "${srcName}" and "${tgtName}".`;
    if (!hasLinkToSource) return `Must have a many-to-one link type with "${srcName}".`;
    if (!hasLinkToTarget) return `Must have a many-to-one link type with "${tgtName}".`;
    return null;
  }, [sourceTypeId, targetTypeId, srcName, tgtName, hasLinkBetween]);

  // Disabled function for source OT selector — backing must have many-to-one link with the new source
  const sourceDisabledFn = useCallback((ot: OtOption): string | null => {
    if (ot.id === targetTypeId) return 'Cannot be the same as the target object type.';
    if (ot.id === backingTypeId) return 'Cannot be the same as the backing object type.';
    if (backingTypeId && !hasLinkBetween(backingTypeId, ot.id)) {
      return `Backing object type "${backingOt?.name || 'selected'}" has no many-to-one link type with "${ot.name}".`;
    }
    return null;
  }, [targetTypeId, backingTypeId, backingOt, hasLinkBetween]);

  // Disabled function for target OT selector — backing must have many-to-one link with the new target
  const targetDisabledFn = useCallback((ot: OtOption): string | null => {
    if (ot.id === sourceTypeId) return 'Cannot be the same as the source object type.';
    if (ot.id === backingTypeId) return 'Cannot be the same as the backing object type.';
    if (backingTypeId && !hasLinkBetween(backingTypeId, ot.id)) {
      return `Backing object type "${backingOt?.name || 'selected'}" has no many-to-one link type with "${ot.name}".`;
    }
    return null;
  }, [sourceTypeId, backingTypeId, backingOt, hasLinkBetween]);

  const targetPk = useMemo(() => {
    const pk = targetProps.find(p => p.role === 'pk' || p.role === 'primary' || p.role === 'both');
    return pk || null;
  }, [targetProps]);

  // Has unsaved changes?
  const hasChanges = sourceTypeId !== savedBaseline.sourceTypeId
    || targetTypeId !== savedBaseline.targetTypeId
    || fkColumn !== savedBaseline.fkColumn
    || joinMethod !== savedBaseline.joinMethod
    || backingTypeId !== savedBaseline.backingTypeId;

  // Handle join method switch
  const handleMethodSwitch = useCallback((to: JoinMethod) => {
    if (to === joinMethod) return;
    // Cannot switch to/from object_type
    if (to === 'object_type' || savedBaseline.joinMethod === 'object_type') return;
    if (to === 'dataset' as JoinMethod) {
      // Show the dataset configuration modal
      setShowDatasetModal(true);
    } else if (savedBaseline.joinMethod === 'dataset' && to !== 'dataset') {
      // Switching away from dataset — show confirmation
      setConfirmDialog({ from: joinMethod, to });
    } else {
      setJoinMethod(to);
      if (to === 'fk') setFkColumn(savedBaseline.fkColumn || '');
    }
  }, [joinMethod, savedBaseline]);

  const confirmMethodSwitch = useCallback(() => {
    if (!confirmDialog) return;
    setJoinMethod(confirmDialog.to);
    if (confirmDialog.to === 'fk') setFkColumn('');
    setConfirmDialog(null);
  }, [confirmDialog]);

  // Handle switch to dataset from modal
  const handleSwitchToDataset = useCallback(async (ds: { id: string; name: string; sourceColumn: string; targetColumn: string }) => {
    setShowDatasetModal(false);
    setSaving(true);
    try {
      const updates: Record<string, any> = {
        foreign_key_column: null,
        cardinality: 'many_to_many',
        metadata: {
          join_method: 'join_table',
          join_dataset_id: ds.id,
          join_dataset_name: ds.name,
          join_source_column: ds.sourceColumn,
          join_target_column: ds.targetColumn,
        },
      };
      const res = await fetch('/api/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id: lt.id, resource: 'link_type', updates }),
      });
      if (res.ok) {
        setJoinMethod('dataset');
        setFkColumn('');
        setSavedBaseline({ sourceTypeId, targetTypeId, fkColumn: '', joinMethod: 'dataset', backingTypeId: '' });
        onUpdated?.();
      }
    } catch (err) {
      console.error('[LinkTypeDetail] Switch to dataset error:', err);
    } finally {
      setSaving(false);
    }
  }, [lt.id, userId, sourceTypeId, targetTypeId, onUpdated]);

  // Save configuration changes
  const handleSaveConfig = useCallback(async () => {
    setSaving(true);
    try {
      const updates: Record<string, any> = {
        source_type_id: sourceTypeId,
        target_type_id: targetTypeId,
        foreign_key_column: joinMethod === 'fk' ? fkColumn : null,
      };
      if (joinMethod === 'dataset') {
        // Keep existing metadata
      } else if (joinMethod === 'object_type') {
        const selectedBacking = allTypes.find(t => t.id === backingTypeId);
        updates.metadata = {
          join_method: 'backing_object',
          backing_object_type_id: backingTypeId || null,
          backing_object_type_name: selectedBacking?.name || backingMeta.backing_object_type_name || null,
          backing_mode: backingMeta.backing_mode || 'existing',
        };
      } else {
        updates.metadata = {};
      }
      const res = await fetch('/api/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          id: lt.id,
          resource: 'link_type',
          updates,
        }),
      });
      if (res.ok) {
        // Update baseline so hasChanges resets
        setSavedBaseline({ sourceTypeId, targetTypeId, fkColumn, joinMethod, backingTypeId });
        onUpdated?.();
      }
    } catch (err) {
      console.error('[LinkTypeDetail] Save error:', err);
    } finally {
      setSaving(false);
    }
  }, [lt.id, userId, sourceTypeId, targetTypeId, fkColumn, joinMethod, backingTypeId, allTypes, backingMeta, onUpdated]);

  // Keep a ref to the latest save handler to avoid re-triggering the effect
  const saveConfigRef = useRef(handleSaveConfig);
  saveConfigRef.current = handleSaveConfig;

  const onPendingChangeRef = useRef(onPendingChange);
  onPendingChangeRef.current = onPendingChange;

  // Report pending changes to top bar
  useEffect(() => {
    const notify = onPendingChangeRef.current;
    if (!notify) return;
    const edits = hasChanges ? 1 : 0;
    const errors = hasChanges && joinMethod === 'fk' && !fkColumn ? 1 : 0;
    const warnings: string[] = [];
    const errorMsgs: string[] = [];
    if (errors > 0) errorMsgs.push('Foreign key column is required for FK-based link types.');

    const fields: { label: string; newValue: string; type?: 'badge' | 'text' }[] = [];
    if (sourceTypeId !== savedBaseline.sourceTypeId) fields.push({ label: 'Source object type', newValue: srcName, type: 'badge' });
    if (targetTypeId !== savedBaseline.targetTypeId) fields.push({ label: 'Target object type', newValue: tgtName, type: 'badge' });
    if (fkColumn !== savedBaseline.fkColumn) fields.push({ label: 'Foreign key', newValue: fkColumn || '—', type: 'badge' });
    if (joinMethod !== savedBaseline.joinMethod) fields.push({ label: 'Join method', newValue: joinMethod === 'fk' ? 'Foreign key' : joinMethod === 'dataset' ? 'Dataset' : 'Object type', type: 'badge' });
    if (backingTypeId !== savedBaseline.backingTypeId) fields.push({ label: 'Backing object type', newValue: backingOt?.name || backingTypeId || '—', type: 'badge' });

    const saveFn = hasChanges ? async () => { await saveConfigRef.current(); } : null;

    const changesList = hasChanges ? [{
      id: lt.id,
      entityType: 'link_type' as const,
      entityName: `${srcName} → ${tgtName}`,
      entityIcon: 'link',
      entityColor: '#2d72d2',
      status: 'modified' as const,
      editCount: fields.length,
      sections: [{ title: 'CONFIGURATION', fields }],
      warnings,
      errors: errorMsgs,
    }] : [];

    notify(edits, warnings.length, errors, saveFn, changesList);
  }, [hasChanges, joinMethod, fkColumn, sourceTypeId, targetTypeId, backingTypeId, backingOt, savedBaseline, srcName, tgtName, lt.id]);

  // Reset pending on unmount
  useEffect(() => {
    return () => { onPendingChangeRef.current?.(0, 0, 0, null); };
  }, []);

  const navItems: { id: DetailTab; label: string; bpIcon: string }[] = [
    { id: 'overview', label: 'Overview', bpIcon: 'application' },
    { id: 'datasources', label: 'Datasources', bpIcon: 'database' },
    { id: 'usage', label: 'Usage', bpIcon: 'chart' },
    { id: 'history', label: 'History', bpIcon: 'time' },
  ];

  return (
    <div className={s.detailLayout}>
      {/* ═══ SIDEBAR ═══ */}
      <div className={s.detailSidebar}>
        <div className={s.detailBackRow}>
          {renderIconByName('link', 20, '#2d72d2')}
          <button className={s.detailBackBtn} onClick={onBack}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
            Link Types
          </button>
        </div>

        <div className={s.detailSidebarIdentity}>
          <div className={s.detailSidebarIdentityRow}>
            {renderIconByName(srcIcon, 15, srcColor)}
            <span className={s.detailSidebarIdentityName}>{srcName}</span>
            {renderIconByName('link', 12, '#8b949e')}
            {renderIconByName(tgtIcon, 15, tgtColor)}
            <span className={s.detailSidebarIdentityName}>{tgtName}</span>
          </div>
          <div className={s.detailSidebarIdentitySub}>
            {srcName} — {tgtName}
          </div>
        </div>

        <nav className={s.detailSidebarNav}>
          {navItems.map(item => (
            <button
              key={item.id}
              className={`${s.detailNavBtn} ${tab === item.id ? s.detailNavBtnActive : ''}`}
              onClick={() => setTab(item.id)}
            >
              {renderIconByName(item.bpIcon, 15, tab === item.id ? '#2d72d2' : '#8b949e')}
              {item.label}
            </button>
          ))}
        </nav>
      </div>

      {/* ═══ CONTENT ═══ */}
      <div className={s.detailMain}>
        {tab === 'overview' && (
          <div className={s.detailOverview}>
            {/* ── Header ── */}
            <div className={s.detailHeader}>
              <div className={s.detailHeaderTitle}>
                {renderIconByName(srcIcon, 22, srcColor)}
                <span>{srcName}</span>
                {renderIconByName('link', 16, '#8b949e')}
                {renderIconByName(tgtIcon, 22, tgtColor)}
                <span>{tgtName}</span>
              </div>
              <div className={s.detailHeaderSub}>{cardinalityText(lt.cardinality)} link type</div>
            </div>

            {/* Phase E — schema-health banner. Renders nothing while
                healthy; surfaces a tone-coded resolution affordance
                (rebind FK / open backing OT / open junction dataset)
                + acknowledge when the link's dependency is degraded
                or broken. Auto-dispatches by join_method.
                onLinkUpdated bubbles back so the surrounding info
                card re-fetches the link_type row after a rebind —
                without it, foreign_key_column shown elsewhere stays
                stale until the user navigates away. */}
            <LinkSchemaHealthBanner
              linkTypeId={lt.id}
              onLinkUpdated={() => onUpdated?.()}
            />


            {/* ── Two-column: main + side ── */}
            <div className={s.detailColumns}>
              {/* Main column */}
              <div className={s.detailMainCol}>

                {/* Info card */}
                <div className={s.card}>
                  <div className={s.cardBody}>
                    <div className={s.infoRow}>
                      <span className={s.infoLabel}>Description</span>
                      <span className={s.infoValue} style={!lt.description ? { fontStyle: 'italic', color: 'var(--ws-text-quaternary)' } : undefined}>
                        {lt.description || 'No description'}
                      </span>
                    </div>
                    <div className={s.infoRow}>
                      <span className={s.infoLabel}>Cardinality</span>
                      <span className={s.infoValue}>{cardinalityText(lt.cardinality)}</span>
                    </div>
                    <div className={s.infoRow}>
                      <span className={s.infoLabel}>Foreign key</span>
                      <span className={s.infoValue}>{lt.foreign_key_column || '—'}</span>
                    </div>
                  </div>
                </div>

                {/* ═══ Configuration ═══ */}
                <div className={s.card}>
                  <div className={s.cardHeader}>Configuration</div>
                  <div className={s.cardBody}>
                    <div className={s.configLabel}>Join method</div>
                    <div className={s.joinCards}>
                      <button
                        className={`${s.joinCard} ${joinMethod === 'fk' ? s.joinCardActive : ''} ${savedBaseline.joinMethod === 'object_type' ? s.joinCardDisabled : ''}`}
                        onClick={() => handleMethodSwitch('fk')}
                        disabled={savedBaseline.joinMethod === 'object_type'}
                        title={savedBaseline.joinMethod === 'object_type' ? 'It is not possible to change the join method from object type to foreign key. If you wish to change this, delete this link type and create a new one.' : undefined}
                      >
                        {renderIconByName('search', 18, joinMethod === 'fk' ? '#2d72d2' : '#8b949e')}
                        <span>Foreign key</span>
                      </button>
                      <button
                        className={`${s.joinCard} ${joinMethod === 'dataset' ? s.joinCardActive : ''} ${savedBaseline.joinMethod === 'object_type' ? s.joinCardDisabled : ''}`}
                        onClick={() => handleMethodSwitch('dataset')}
                        disabled={savedBaseline.joinMethod === 'object_type'}
                        title={savedBaseline.joinMethod === 'object_type' ? 'It is not possible to change the join method from object type to dataset. If you wish to change this, delete this link type and create a new one.' : undefined}
                      >
                        {renderIconByName('th', 18, joinMethod === 'dataset' ? '#2d72d2' : '#8b949e')}
                        <span>Dataset</span>
                      </button>
                      <button
                        className={`${s.joinCard} ${joinMethod === 'object_type' ? s.joinCardActive : ''} ${savedBaseline.joinMethod !== 'object_type' ? s.joinCardDisabled : ''}`}
                        onClick={() => handleMethodSwitch('object_type')}
                        disabled={savedBaseline.joinMethod !== 'object_type'}
                        title={savedBaseline.joinMethod !== 'object_type' ? 'It is not possible to change the join method to object type. If you wish to change this, delete this link type and create a new one.' : undefined}
                      >
                        {renderIconByName('cube', 18, joinMethod === 'object_type' ? '#2d72d2' : '#8b949e')}
                        <span>Object type</span>
                      </button>
                    </div>

                    {/* FK Configuration details */}
                    {joinMethod === 'fk' && (
                      <div className={s.cfgFkSection}>
                        <p className={s.cfgDesc}>
                          Choose the object types you wish to link and the property to use as a foreign key.
                        </p>

                        {/* FK Diagram */}
                        <div className={s.cfgDiagram}>
                          {[0, 1, 2].map(i => (
                            <div key={i} className={s.cfgDiagramRow}>
                              <div className={s.cfgDiagramNode} style={{ borderColor: srcColor }}>
                                {renderIconByName(srcIcon, 14, srcColor)}
                              </div>
                              <div className={s.cfgDiagramLine}>
                                {i === 0 && (
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8b949e" strokeWidth="1.8" strokeLinecap="round">
                                    <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                                  </svg>
                                )}
                              </div>
                              {i < 2 ? (
                                <div className={s.cfgDiagramNode} style={{ borderColor: tgtColor }}>
                                  {renderIconByName(tgtIcon, 14, tgtColor)}
                                </div>
                              ) : (
                                <div style={{ width: 28 }} />
                              )}
                            </div>
                          ))}
                        </div>

                        {/* Selectors row */}
                        <div className={s.cfgSelectorsGrid}>
                          {/* Source OT */}
                          <OtSelector
                            value={sourceTypeId}
                            options={allTypes}
                            onChange={id => { setSourceTypeId(id); setFkColumn(''); }}
                            color={srcColor}
                            userId={userId}
                          />
                          {/* Target OT */}
                          <OtSelector
                            value={targetTypeId}
                            options={allTypes}
                            onChange={id => setTargetTypeId(id)}
                            color={tgtColor}
                            userId={userId}
                          />

                          {/* FK property selector */}
                          <PropSelector
                            value={fkColumn}
                            options={sourceProps}
                            onChange={setFkColumn}
                          />

                          {/* Target PK (read-only) */}
                          <div className={s.cfgPkRow}>
                            {renderIconByName('citation', 14, '#8b949e')}
                            <span className={s.cfgPkName}>{targetPk?.display_name || targetPk?.column_name || 'Primary Key'}</span>
                            <div className={s.cfgPkIcon} title="Primary key">
                              {renderIconByName('key', 13, '#2d72d2')}
                            </div>
                          </div>
                        </div>

                        {/* Save button */}
                        {hasChanges && (
                          <div className={s.cfgSaveRow}>
                            <button
                              className={s.cfgSaveBtn}
                              onClick={handleSaveConfig}
                              disabled={saving || !fkColumn || !sourceTypeId || !targetTypeId}
                            >
                              {saving ? 'Saving...' : 'Save configuration'}
                            </button>
                            <button
                              className={s.cfgCancelBtn}
                              onClick={() => {
                                setJoinMethod(savedBaseline.joinMethod);
                                setSourceTypeId(savedBaseline.sourceTypeId);
                                setTargetTypeId(savedBaseline.targetTypeId);
                                setFkColumn(savedBaseline.fkColumn);
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Dataset configuration (full view like wizard step 2) */}
                    {joinMethod === 'dataset' && (
                      <div className={s.cfgFkSection}>
                        <p className={s.cfgDesc}>
                          Choose the object types you wish to link.
                        </p>

                        {/* Join table diagram */}
                        <div className={s.cfgDiagram}>
                          <div className={s.jtDiagram}>
                            <div className={s.jtDiagramCol}>
                              {[0, 1].map(i => (
                                <div key={i} className={s.jtDiagramNode} style={{ borderColor: srcColor }}>
                                  {renderIconByName(srcIcon, 14, srcColor)}
                                </div>
                              ))}
                            </div>
                            <div className={s.jtDiagramLines}>
                              <div className={s.jtLine} />
                              <div className={s.jtLine} />
                            </div>
                            <div className={s.jtTable}>
                              {[0, 1, 2].map(r => (
                                <div key={r} className={s.jtTableRow}>
                                  <span className={s.jtTableCell}>
                                    {renderIconByName('search', 10, '#8b949e')}
                                    <span className={s.jtTableBar} />
                                  </span>
                                  <span className={s.jtTableCell}>
                                    {renderIconByName('search', 10, '#8b949e')}
                                    <span className={s.jtTableBar} />
                                  </span>
                                </div>
                              ))}
                            </div>
                            <div className={s.jtDiagramLines}>
                              <div className={s.jtLine} />
                              <div className={s.jtLine} />
                            </div>
                            <div className={s.jtDiagramCol}>
                              {[0, 1].map(i => (
                                <div key={i} className={s.jtDiagramNode} style={{ borderColor: tgtColor }}>
                                  {renderIconByName(tgtIcon, 14, tgtColor)}
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>

                        {/* OT selectors + PKs */}
                        <div className={s.cfgSelectorsGrid}>
                          <OtSelector value={sourceTypeId} options={allTypes} onChange={id => setSourceTypeId(id)} color={srcColor} userId={userId} />
                          <OtSelector value={targetTypeId} options={allTypes} onChange={id => setTargetTypeId(id)} color={tgtColor} userId={userId} />

                          {/* Source PK (read-only) */}
                          <div className={s.cfgPkRow}>
                            {renderIconByName('citation', 14, '#8b949e')}
                            <span className={s.cfgPkName}>
                              {sourceProps.find(p => p.role === 'pk' || p.role === 'primary' || p.role === 'both')?.display_name
                                || sourceProps.find(p => p.role === 'pk' || p.role === 'primary' || p.role === 'both')?.column_name
                                || 'Id'}
                            </span>
                            <div className={s.cfgPkIcon} title="Primary key">
                              {renderIconByName('key', 13, '#2d72d2')}
                            </div>
                          </div>

                          {/* Target PK (read-only) */}
                          <div className={s.cfgPkRow}>
                            {renderIconByName('citation', 14, '#8b949e')}
                            <span className={s.cfgPkName}>{targetPk?.display_name || targetPk?.column_name || 'Id'}</span>
                            <div className={s.cfgPkIcon} title="Primary key">
                              {renderIconByName('key', 13, '#2d72d2')}
                            </div>
                          </div>
                        </div>

                        {/* Columns section — mapping from join table */}
                        {lt.metadata?.join_dataset_name && (
                          <>
                            <div className={s.cfgColumnsLabel}>Columns</div>
                            <div className={s.cfgColumnGrid}>
                              <div className={s.cfgColumnField}>
                                <span className={s.cfgColumnFieldLabel}>
                                  Column matching {srcName}
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 4 }}>
                                    <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
                                  </svg>
                                </span>
                                <div className={s.cfgColumnFieldValue}>
                                  {lt.metadata.join_source_column}
                                </div>
                              </div>
                              <div className={s.cfgColumnField}>
                                <span className={s.cfgColumnFieldLabel}>
                                  Column matching {tgtName}
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 4 }}>
                                    <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
                                  </svg>
                                </span>
                                <div className={s.cfgColumnFieldValue}>
                                  {lt.metadata.join_target_column}
                                </div>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {/* Object type configuration */}
                    {joinMethod === 'object_type' && (
                      <div className={s.cfgFkSection}>
                        <p className={s.cfgDesc}>
                          Choose the object types you wish to link. Properties may be defined by the middle backing object type.
                        </p>

                        {/* Backing object diagram */}
                        <div className={s.cfgDiagram}>
                          <div className={s.cfgBackingDiagram}>
                            {[0, 1].map(row => (
                              <div key={row} className={s.cfgBackingRow}>
                                <div className={s.cfgDiagramNode} style={{ borderColor: srcColor }}>
                                  {renderIconByName(srcIcon, 14, srcColor)}
                                </div>
                                <div className={s.cfgBackingLine} />
                                <div className={s.cfgDiagramNode} style={{ borderColor: backingOt?.color || '#8b949e' }}>
                                  {renderIconByName(backingOt?.icon || 'cube-add', 14, backingOt?.color || '#8b949e')}
                                </div>
                                <div className={s.cfgBackingLine} />
                                <div className={s.cfgDiagramNode} style={{ borderColor: tgtColor }}>
                                  {renderIconByName(tgtIcon, 14, tgtColor)}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* 3 OT selectors: source | backing | target */}
                        <div className={s.cfgBackingSelectors}>
                          <div className={s.cfgBackingSelectorField}>
                            <OtSelector
                              value={sourceTypeId}
                              options={allTypes}
                              onChange={id => { setSourceTypeId(id); }}
                              color={srcColor}
                              disabledFn={sourceDisabledFn}
                              userId={userId}
                            />
                          </div>
                          <div className={s.cfgBackingSelectorField}>
                            <OtSelector
                              value={backingTypeId}
                              options={allTypes}
                              onChange={id => { setBackingTypeId(id); }}
                              color={backingOt?.color || '#8b949e'}
                              disabledFn={backingDisabledFn}
                              userId={userId}
                            />
                          </div>
                          <div className={s.cfgBackingSelectorField}>
                            <OtSelector
                              value={targetTypeId}
                              options={allTypes}
                              onChange={id => { setTargetTypeId(id); }}
                              color={tgtColor}
                              disabledFn={targetDisabledFn}
                              userId={userId}
                            />
                          </div>
                        </div>

                        {/* FK link references */}
                        {backingFkLinks.length > 0 && (
                          <div className={s.cfgBackingFkRefs}>
                            {backingFkLinks.map((fkl: any) => {
                              const isToSource = fkl.target_type_id === lt.source_type_id;
                              const tgtOtRef = allTypes.find((t: OtOption) => t.id === fkl.target_type_id);
                              return (
                                <div key={fkl.id} className={s.cfgBackingFkRef}>
                                  <div className={s.cfgBackingFkRefLabel}>
                                    Link type from {renderIconByName(backingOt?.icon || 'cube', 12, backingOt?.color || '#8b949e')} {backingOt?.name || 'backing'} to {renderIconByName(tgtOtRef?.icon || 'cube', 12, tgtOtRef?.color || '#8b949e')} {isToSource ? srcName : tgtName}
                                  </div>
                                  <div className={s.cfgBackingFkRefValue}>
                                    {renderIconByName(backingOt?.icon || 'cube', 14, backingOt?.color || '#8b949e')}
                                    <span className={s.cfgBackingFkRefIcon}>
                                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8b949e" strokeWidth="1.8" strokeLinecap="round">
                                        <path d="M7 16V4m0 0L3 8m4-4l4 4" /><path d="M17 8v12m0 0l4-4m-4 4l-4-4" />
                                      </svg>
                                    </span>
                                    {renderIconByName(tgtOtRef?.icon || 'cube', 14, tgtOtRef?.color || '#8b949e')}
                                    <span className={s.cfgBackingFkRefName}>{tgtOtRef?.name}</span>
                                    {fkl.status !== 'active' && <span className={s.cfgBackingFkRefBadge}>Experimental</span>}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Link type names */}
                <div className={s.card}>
                  <div className={s.cardHeader}>Link type names</div>

                  {/* ── Forward ── */}
                  <div className={s.dirHeader}>
                    {renderIconByName(srcIcon, 14, srcColor)}
                    <span className={s.dirHeaderName}>{srcName}</span>
                    <span className={s.dirHeaderArrow}>&rarr;</span>
                    {renderIconByName(tgtIcon, 14, tgtColor)}
                    <span className={s.dirHeaderName}>{tgtName}</span>
                  </div>

                  <div className={s.dirBody}>
                    <div className={s.sentence}>
                      <span className={s.sentenceText}>Each</span>
                      <span className={s.chip} style={{ borderColor: srcColor }}>
                        {renderIconByName(srcIcon, 14, srcColor)}
                        {srcName}
                      </span>
                      <span className={s.sentenceText}>has</span>
                      <span className={s.cardinalityChip}>{fwdWord(lt.cardinality)}</span>
                      <span className={s.chip} style={{ borderColor: tgtColor }}>
                        {renderIconByName(tgtIcon, 14, tgtColor)}
                        {tgtName}
                      </span>
                    </div>

                    <div className={s.fieldRow}>
                      <span className={s.fieldLabel}>Name</span>
                      <span className={s.fieldInput}>{lt.display_name || lt.name}</span>
                    </div>
                    <div className={s.fieldRow}>
                      <span className={s.fieldLabel}>API Name</span>
                      <span className={s.fieldMono}>
                        <span className={s.fieldMonoPrefix}>
                          {srcName?.toLowerCase().replace(/[\s\[\]]+/g, '')}.
                        </span>
                        <span>{lt.name?.split('.')?.pop() || lt.name}</span>
                        <span className={s.fieldMonoSuffix}>.{fwdWord(lt.cardinality) === 'one' ? 'get' : 'all'}()</span>
                      </span>
                    </div>
                  </div>

                  {/* ── Reverse ── */}
                  <div className={s.dirHeader}>
                    {renderIconByName(tgtIcon, 14, tgtColor)}
                    <span className={s.dirHeaderName}>{tgtName}</span>
                    <span className={s.dirHeaderArrow}>&rarr;</span>
                    {renderIconByName(srcIcon, 14, srcColor)}
                    <span className={s.dirHeaderName}>{srcName}</span>
                  </div>

                  <div className={s.dirBody}>
                    <div className={s.sentence}>
                      <span className={s.sentenceText}>Each</span>
                      <span className={s.chip} style={{ borderColor: tgtColor }}>
                        {renderIconByName(tgtIcon, 14, tgtColor)}
                        {tgtName}
                      </span>
                      <span className={s.sentenceText}>has</span>
                      <span className={s.cardinalityChip}>{revWord(lt.cardinality)}</span>
                      <span className={s.chip} style={{ borderColor: srcColor }}>
                        {renderIconByName(srcIcon, 14, srcColor)}
                        {srcName}
                      </span>
                    </div>

                    <div className={s.fieldRow}>
                      <span className={s.fieldLabel}>Name</span>
                      <span className={s.fieldInput}>{srcName}</span>
                    </div>
                    <div className={s.fieldRow}>
                      <span className={s.fieldLabel}>API Name</span>
                      <span className={s.fieldMono}>
                        <span className={s.fieldMonoPrefix}>
                          {tgtName?.toLowerCase().replace(/[\s\[\]]+/g, '')}.
                        </span>
                        <span>{srcName?.toLowerCase().replace(/[\s\[\]]+/g, '')}</span>
                        <span className={s.fieldMonoSuffix}>.{revWord(lt.cardinality) === 'one' ? 'get' : 'all'}()</span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Properties */}
                <div className={s.card}>
                  <div className={s.cardHeader}>Properties <span className={s.cardHeaderCount}>0</span></div>
                  <div className={s.propsEmpty}>
                    {renderIconByName('tags', 28, 'var(--ws-text-quaternary, #d0d7de)')}
                    <strong>No properties</strong>
                    <span>Only link types with the object-type join method have properties.</span>
                  </div>
                </div>
              </div>

              {/* Side column */}
              <div className={s.detailSideCol}>
                <div className={s.sideCard}>
                  <div className={s.sideCardRow}>
                    <span className={s.sideCardLabel}>Status</span>
                    <span className={s.listStatusBadge}>
                      {renderIconByName('book', 11, '#D4760A')}
                      <span>{lt.status === 'active' ? 'Active' : lt.status || 'Active'}</span>
                    </span>
                  </div>
                </div>
                <div className={s.sideCard}>
                  <div className={s.sideCardRow}>
                    <span className={s.sideCardLabel}>Links</span>
                    <span className={s.sideCardValue}>{lt.link_count || 0}</span>
                  </div>
                  <div className={s.sideCardRow}>
                    <span className={s.sideCardLabel}>Cardinality</span>
                    <span className={s.sideCardValue}>{cardinalityLabel(lt.cardinality)}</span>
                  </div>
                  {lt.auto_detected && (
                    <div className={s.sideCardRow}>
                      <span className={s.sideCardLabel}>Source</span>
                      <span className={s.sideCardValue}>Auto-detected</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'history' && (
          <div style={{ padding: '20px 24px', maxWidth: 760 }}>
            <LinkHistoryTab linkTypeId={lt.id} />
          </div>
        )}

        {(tab === 'datasources' || tab === 'usage') && (
          <div className={s.listEmpty} style={{ height: '100%' }}>
            <div style={{ opacity: 0.3 }}>{renderIconByName(navItems.find(n => n.id === tab)?.bpIcon || 'time', 36, 'var(--ws-text-quaternary)')}</div>
            <span style={{ fontSize: 14, color: 'var(--ws-text-tertiary)' }}>
              {navItems.find(n => n.id === tab)?.label} coming soon.
            </span>
          </div>
        )}
      </div>

      {/* ═══ CONFIRMATION DIALOG ═══ */}
      {confirmDialog && (
        <div className={s.cfgOverlay}>
          <div className={s.cfgDialog}>
            <div className={s.cfgDialogHeader}>
              <strong>Update link type to foreign-key-based</strong>
              <button className={s.cfgDialogClose} onClick={() => setConfirmDialog(null)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <p className={s.cfgDialogBody}>
              This will remove the backing dataset from this link type. You will have to reselect the backing dataset, if you wish to make this a dataset-backed link type again.
            </p>
            <div className={s.cfgDialogActions}>
              <button className={s.cfgCancelBtn} onClick={() => setConfirmDialog(null)}>Cancel</button>
              <button className={s.cfgConfirmBtn} onClick={confirmMethodSwitch}>Confirm</button>
            </div>
          </div>
        </div>
      )}

      {/* ═══ SWITCH TO DATASET MODAL ═══ */}
      {showDatasetModal && (
        <SwitchToDatasetModal
          userId={userId}
          sourceName={srcName}
          targetName={tgtName}
          sourcePkType={sourceProps.find(p => p.role === 'pk' || p.role === 'primary' || p.role === 'both')?.data_type}
          targetPkType={targetProps.find(p => p.role === 'pk' || p.role === 'primary' || p.role === 'both')?.data_type}
          onCancel={() => setShowDatasetModal(false)}
          onConfirm={handleSwitchToDataset}
        />
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// History tab — shared BindingTimeline rendering link events.
// The /api/link-types/{id}/history endpoint returns the same
// envelope shape as /api/object-type-properties/{id}/history with
// link payloads pre-normalized; the timeline component is reused
// as-is. Compare-with-source isn't wired here because the modal's
// diff is property-shaped — link-specific compare is a follow-up.
// ──────────────────────────────────────────────────────────────────
function LinkHistoryTab({ linkTypeId }: { linkTypeId: string }) {
  const { data, loading, error } = useBindingHistory({
    kind: 'link',
    id: linkTypeId,
  });

  if (loading && !data) {
    return (
      <div style={{ padding: '24px 8px', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'center' }}>
        Loading history…
      </div>
    );
  }
  if (error && !data) {
    return (
      <div
        style={{
          padding: '10px 12px',
          fontSize: 12,
          color: '#cf222e',
          background: 'rgba(207,34,46,0.05)',
          border: '1px solid rgba(207,34,46,0.18)',
          borderRadius: 6,
        }}
      >
        Failed to load activity: {error}
      </div>
    );
  }
  if (!data) return null;

  return (
    <BindingTimeline
      history={data}
      emptyHint={
        <>
          No recorded events yet for this link. Future schema changes,
          deprecations, and FK re-bindings will appear here.
        </>
      }
    />
  );
}
