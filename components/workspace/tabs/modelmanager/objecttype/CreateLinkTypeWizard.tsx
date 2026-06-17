// components/workspace/tabs/modelmanager/objecttype/CreateLinkTypeWizard.tsx
'use client';

import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import wiz from '../modelmanager.module.css';
import lk from './CreateLinkTypeWizard.module.css';
import IconColorPicker, { renderIconByName, renderDataTypeIcon } from './IconColorPicker';
import { ObjectTypeStatusIcon } from './objectTypeStatus';
import { PkBadge, RoleTooltip, formatTypeLabel } from './PropertyRoleBadges';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { useFavoriteLocation } from '@/components/workspace/tabs/projects/useFavoriteLocation';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import FileBrowserModal, { type BrowsedItem } from '../FileBrowserModal';

// ── Types ──

interface ObjectTypeOption {
  id: string;
  name: string;
  color: string;
  icon: string;
  status: string;
  description: string;
  object_count: number;
  property_count: number;
  primary_key_column?: string;
}

interface PropertyOption {
  column_name: string;
  display_name: string;
  data_type: string;
  role: string | null;
}

interface Props {
  sourceObjectType: { id: string; name: string; color: string; icon?: string };
  userId: string;
  onClose: () => void;
  onCreated: () => void;
  /** Pre-populated save location (the +New deep-create seed). When present it
   *  wins over the workspace favorite-location default; absence = favorite. */
  initialLocation?: { projectId: string; projectName: string; folderId: string | null; folderPath: string } | null;
}

type RelType = 'fk' | 'join_table' | 'backing_object';
type Step = 'relationship' | 'resources' | 'object_type' | 'names' | 'location' | 'summary' | 'saving';

// ── Helpers ──

const RESERVED_KEYWORDS = new Set(['get', 'set', 'delete', 'update', 'create', 'list', 'all', 'new', 'null', 'undefined', 'true', 'false', 'class', 'return', 'function', 'import', 'export', 'default', 'type', 'interface']);

interface ApiNameRule { label: string; pass: boolean; }

function looksPlural(s: string): boolean {
  const l = s.toLowerCase();
  if (l.endsWith('ies') || l.endsWith('ses') || l.endsWith('zes') || l.endsWith('xes') || l.endsWith('ches') || l.endsWith('shes')) return true;
  if (l.endsWith('s') && !l.endsWith('ss') && !l.endsWith('us') && !l.endsWith('is')) return true;
  return false;
}

function validateApiName(value: string, cardinality: 'one' | 'many', otherApiName: string, existingNames?: Set<string>): ApiNameRule[] {
  const v = value.trim();
  const plural = looksPlural(v);
  const vLower = v.toLowerCase();
  const duplicateOther = !!otherApiName && vLower === otherApiName.toLowerCase();
  const duplicateExisting = !!(existingNames && existingNames.has(vLower));
  return [
    { label: 'Contains only allowed characters', pass: v.length === 0 || /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(v) },
    { label: 'Starts with a valid start character', pass: v.length === 0 || /^[a-zA-Z_]/.test(v) },
    { label: 'Not a reserved keyword', pass: !RESERVED_KEYWORDS.has(vLower) },
    { label: 'No longer than 100 characters', pass: v.length <= 100 },
    { label: 'Is NFKC normalized', pass: v === v.normalize('NFKC') },
    { label: 'Not empty', pass: v.length > 0 },
    { label: 'Unique', pass: v.length === 0 || (!duplicateOther && !duplicateExisting) },
    ...(v.length > 0 ? [
      cardinality === 'many'
        ? { label: 'Must be plural for .all()', pass: plural }
        : { label: 'Must be singular for .get()', pass: !plural },
    ] : []),
  ];
}

function apiNameHasError(value: string, cardinality: 'one' | 'many', otherApiName: string, existingNames?: Set<string>): boolean {
  return validateApiName(value, cardinality, otherApiName, existingNames).some(r => !r.pass);
}

// Inline API name input with validation popover
function ApiNameValidatedInput({ value, onChange, prefix, suffix, otherApiName, cardinality, existingNames }: {
  value: string;
  onChange: (v: string) => void;
  prefix: string;
  suffix: string;
  otherApiName: string;
  cardinality: 'one' | 'many';
  existingNames?: Set<string>;
}) {
  const [focused, setFocused] = useState(false);
  const rules = validateApiName(value, cardinality, otherApiName, existingNames);
  const hasError = rules.some(r => !r.pass);
  const showPopover = focused && value.length > 0;

  return (
    <div style={{ position: 'relative' }}>
      <div className={`${lk.linkApiRow} ${hasError && value.length > 0 ? lk.linkApiRowError : ''}`}>
        <span className={lk.linkApiPrefix}>{prefix}</span>
        <input
          className={`${lk.linkFieldInput} ${lk.linkFieldInputMono}`}
          value={value}
          onChange={e => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          spellCheck={false}
        />
        <span className={lk.linkApiSuffix}>{suffix}</span>
      </div>
      {showPopover && (
        <div className={lk.apiValidationPopover}>
          {rules.map((r, i) => (
            <div key={i} className={`${lk.apiValidationRule} ${r.pass ? lk.apiValidationPass : lk.apiValidationFail}`}>
              {r.pass ? (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>
              ) : (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#d32f2f" strokeWidth="3" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              )}
              <span>{r.label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════
// SearchableSelect — generic searchable dropdown with detail
// ═══════════════════════════════════════════════════════════

interface SearchableSelectProps<T> {
  items: T[];
  value: string;
  onChange: (id: string) => void;
  getKey: (item: T) => string;
  placeholder: string;
  searchPlaceholder: string;
  renderTriggerValue: (item: T) => React.ReactNode;
  renderItem: (item: T, isSelected: boolean) => React.ReactNode;
  renderDetail?: (item: T) => React.ReactNode;
  filterFn: (item: T, query: string) => boolean;
  disabledFn?: (item: T) => string | null; // returns tooltip text if disabled, null if enabled
  className?: string;
  popoverClassName?: string;
}

function SearchableSelect<T>({
  items, value, onChange, getKey, placeholder, searchPlaceholder,
  renderTriggerValue, renderItem, renderDetail, filterFn, disabledFn, className, popoverClassName,
}: SearchableSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [tooltipInfo, setTooltipInfo] = useState<{ text: string; top: number; left: number } | null>(null);
  const [pos, setPos] = useState({ top: 0, left: 0, width: 0, flipUp: false });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = items.find(i => getKey(i) === value);
  const hovered = items.find(i => getKey(i) === hoveredKey) || selected;

  const filtered = useMemo(() => {
    if (!query.trim()) return items;
    return items.filter(i => filterFn(i, query.trim().toLowerCase()));
  }, [items, query, filterFn]);

  // Compute position from trigger rect — flip upward if near bottom
  const updatePos = useCallback(() => {
    if (!triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    const popoverH = 340; // approximate max popover height
    const spaceBelow = window.innerHeight - r.bottom;
    const flipUp = spaceBelow < popoverH && r.top > popoverH;
    setPos({
      top: flipUp ? r.top - 4 : r.bottom + 4,
      left: r.left,
      width: r.width,
      flipUp,
    });
  }, []);

  useEffect(() => {
    if (open) {
      setQuery('');
      setHoveredKey(null);
      updatePos();
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open, updatePos]);

  // Reposition on scroll/resize while open
  useEffect(() => {
    if (!open) return;
    const handler = () => updatePos();
    window.addEventListener('scroll', handler, true);
    window.addEventListener('resize', handler);
    return () => {
      window.removeEventListener('scroll', handler, true);
      window.removeEventListener('resize', handler);
    };
  }, [open, updatePos]);

  // Close on click outside
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (popoverRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div className={`${lk.ddWrap} ${className || ''}`}>
      {/* Trigger */}
      <button
        ref={triggerRef}
        type="button"
        className={`${lk.ddTrigger} ${open ? lk.ddTriggerOpen : ''}`}
        onClick={() => setOpen(o => !o)}
      >
        {selected ? (
          <span className={lk.ddTriggerValue}>{renderTriggerValue(selected)}</span>
        ) : (
          <span className={lk.ddTriggerPlaceholder}>{placeholder}</span>
        )}
        <svg className={`${lk.ddChevron} ${open ? lk.ddChevronOpen : ''}`} width="10" height="6" viewBox="0 0 10 6" fill="none">
          <path d="M1 1L5 5L9 1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {/* Popover — rendered in portal so it never gets clipped */}
      {open && createPortal(
        <div
          ref={popoverRef}
          className={`${lk.ddPopoverFixed} ${popoverClassName || ''}`}
          style={{
            ...(pos.flipUp
              ? { bottom: window.innerHeight - pos.top, left: pos.left, minWidth: pos.width }
              : { top: pos.top, left: pos.left, minWidth: pos.width }),
          }}
        >
          <div className={lk.ddList}>
            {/* Search */}
            <div className={lk.ddSearch}>
              <svg className={lk.ddSearchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                ref={inputRef}
                className={lk.ddSearchInput}
                placeholder={searchPlaceholder}
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}
              />
            </div>

            {/* Items */}
            <div className={lk.ddItems}>
              {filtered.length === 0 ? (
                <div className={lk.ddEmpty}>No results found</div>
              ) : (
                filtered.map(item => {
                  const key = getKey(item);
                  const disabledReason = disabledFn?.(item) || null;
                  return (
                    <div
                      key={key}
                      className={`${lk.ddItem} ${key === value ? lk.ddItemSelected : ''} ${disabledReason ? lk.ddItemDisabled : ''}`}
                      onClick={() => { if (!disabledReason) { onChange(key); setOpen(false); } }}
                      onMouseEnter={(e) => {
                        setHoveredKey(key);
                        if (disabledReason) {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setTooltipInfo({ text: disabledReason, top: rect.bottom + 4, left: rect.left + rect.width / 2 });
                        } else {
                          setTooltipInfo(null);
                        }
                      }}
                      onMouseLeave={() => setTooltipInfo(null)}
                    >
                      {renderItem(item, key === value)}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Detail panel */}
          {renderDetail && hovered && (
            <div className={lk.ddDetail}>
              {renderDetail(hovered)}
            </div>
          )}

        </div>,
        document.body
      )}

      {/* Disabled item tooltip — separate portal for z-index */}
      {open && tooltipInfo && createPortal(
        <div className={lk.ddDisabledTooltip} style={{ top: tooltipInfo.top, left: tooltipInfo.left }}>
          <div className={lk.ddDisabledTooltipArrow} />
          {tooltipInfo.text}
        </div>,
        document.body
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════
// MAIN WIZARD
// ═══════════════════════════════════════════════════════════

export default function CreateLinkTypeWizard({ sourceObjectType: sourceProp, userId, onClose, onCreated, initialLocation = null }: Props) {
  // Source is fixed when a caller passes a known parent OT; user-selectable when invoked from the main entry (empty prop).
  const sourceFixed = !!sourceProp.id;
  const [pickedSourceId, setPickedSourceId] = useState('');
  const [step, setStep] = useState<Step>('relationship');
  const [relType, setRelType] = useState<RelType>('fk');

  // Step 2 — FK mode
  const [targetTypeId, setTargetTypeId] = useState('');
  const [fkColumn, setFkColumn] = useState('');

  // Step 2 — Backing object mode
  const [backingTypeId, setBackingTypeId] = useState('');
  const [backingMode, setBackingMode] = useState<'existing' | 'new'>('existing');
  const [allLinkTypes, setAllLinkTypes] = useState<any[]>([]);

  // Step 3 — New backing object type configuration
  const [newOtName, setNewOtName] = useState('');
  const [newOtIcon, setNewOtIcon] = useState('cube');
  const [newOtColor, setNewOtColor] = useState('#2d72d2');
  const [newOtProperties, setNewOtProperties] = useState<{ id: string; name: string; dataType: string; source: string }[]>([]);
  const [newOtPkProp, setNewOtPkProp] = useState('');
  const [newOtTitleProp, setNewOtTitleProp] = useState('');
  const [newOtFkLeftProp, setNewOtFkLeftProp] = useState('');
  const [newOtFkRightProp, setNewOtFkRightProp] = useState('');
  const [newOtNextPropId, setNewOtNextPropId] = useState(1);

  // Step 2 — Join table mode
  const [joinDataset, setJoinDataset] = useState<BrowsedItem | null>(null);
  const [joinSourceColumn, setJoinSourceColumn] = useState('');
  const [joinTargetColumn, setJoinTargetColumn] = useState('');
  const [joinColumns, setJoinColumns] = useState<PropertyOption[]>([]);
  const [showJoinBrowser, setShowJoinBrowser] = useState(false);
  const [loadingJoinCols, setLoadingJoinCols] = useState(false);

  // Step 3 — forward link (source → target)
  const [fwdName, setFwdName] = useState('');
  const [fwdCardinality, setFwdCardinality] = useState<'one' | 'many'>('one');
  const [fwdApiName, setFwdApiName] = useState('');
  // Step 3 — reverse link (target → source)
  const [revName, setRevName] = useState('');
  const [revCardinality, setRevCardinality] = useState<'one' | 'many'>('many');
  const [revApiName, setRevApiName] = useState('');
  // FK analysis
  const [fkAnalysis, setFkAnalysis] = useState<{ totalRows: number; distinctValues: number; isUnique: boolean | null; suggested: string } | null>(null);

  // Step 4 — save location (seeded from the +New deep-create destination when
  // present; otherwise the workspace favorite-location default below).
  const [saveProjectId, setSaveProjectId] = useState(initialLocation?.projectId ?? '');
  const [saveProjectName, setSaveProjectName] = useState(initialLocation?.projectName ?? '');
  const [saveFolderId, setSaveFolderId] = useState<string | null>(initialLocation?.folderId ?? null);
  const [saveFolderPath, setSaveFolderPath] = useState(initialLocation?.folderPath ?? '');
  const [showLocationPicker, setShowLocationPicker] = useState(false);

  const { favorite } = useFavoriteLocation(userId);
  useEffect(() => {
    // Seeded +New flow already set the location; don't override with the
    // favorite default. Manual Browse still overrides either source.
    if (favorite && !saveProjectId && !initialLocation) {
      setSaveProjectId(favorite.projectId);
      setSaveProjectName(favorite.projectName);
      setSaveFolderId(favorite.folderId);
      setSaveFolderPath(favorite.folderPath);
    }
  }, [favorite, saveProjectId, initialLocation]);

  const { markDone } = useCreateAutosave({
    enabled: fwdName.trim().length > 0 && !!saveProjectId,
    type: 'link_type',
    name: fwdName,
    projectId: saveProjectId || null,
    folderId: saveFolderId ?? null,
  });

  // Data
  const [allTypes, setAllTypes] = useState<ObjectTypeOption[]>([]);
  const [sourceProps, setSourceProps] = useState<PropertyOption[]>([]);
  const [targetProps, setTargetProps] = useState<PropertyOption[]>([]);
  const [saving, setSaving] = useState(false);

  // Existing API names for uniqueness check (from existing link types + properties of source/target)
  const [existingApiNames, setExistingApiNames] = useState<Set<string>>(new Set());
  const [existingTargetApiNames, setExistingTargetApiNames] = useState<Set<string>>(new Set());

  const sourceObjectType = sourceFixed
    ? sourceProp
    : (allTypes.find(t => t.id === pickedSourceId) || { id: '', name: '', color: '#2d72d2', icon: 'cube' });

  // Load all object types
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/model`);
        if (!res.ok) return;
        const data = await res.json();
        setAllTypes((data.objectTypes || []).map((ot: any) => ({
          id: ot.id,
          name: ot.name,
          color: ot.color || '#2d72d2',
          icon: ot.icon || 'cube',
          status: ot.status || 'active',
          description: ot.description || '',
          object_count: ot.object_count || 0,
          property_count: ot.property_count || 0,
          primary_key_column: ot.primary_key_column || null,
        })));
      } catch {}
    })();
  }, [userId]);

  // Load source properties
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/model?objectTypeId=${sourceObjectType.id}`);
        if (!res.ok) return;
        const data = await res.json();
        setSourceProps((data.properties || []).map((p: any) => ({
          column_name: p.column_name,
          display_name: p.display_name,
          data_type: p.data_type || 'Text',
          role: p.role,
        })));
      } catch {}
    })();
  }, [sourceObjectType.id, userId]);

  // Load existing API names (from link types + properties of source object type) for uniqueness
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/model?scope=all_link_types`);
        if (!res.ok) return;
        const data = await res.json();
        const names = new Set<string>();
        // Collect API names (the `name` field) from existing link types related to source
        for (const lt of (data.linkTypes || [])) {
          if (lt.source_type_id === sourceObjectType.id || lt.target_type_id === sourceObjectType.id) {
            // The name field stores the API-like name (e.g. "customer.planes")
            const ltName = (lt.name || '').toLowerCase();
            if (ltName.includes('.')) {
              names.add(ltName.split('.').slice(1).join('.'));
            } else if (ltName) {
              names.add(ltName);
            }
          }
        }
        // Also add property column names as they share the namespace
        for (const p of sourceProps) {
          if (p.column_name) names.add(p.column_name.toLowerCase());
        }
        setExistingApiNames(names);
      } catch {}
    })();
  }, [sourceObjectType.id, userId, sourceProps]);

  // Load existing API names for the TARGET object type (for reverse link uniqueness)
  useEffect(() => {
    if (!targetTypeId) { setExistingTargetApiNames(new Set()); return; }
    (async () => {
      try {
        const [ltRes, propsRes] = await Promise.all([
          fetch(`/api/model?scope=all_link_types`),
          fetch(`/api/model?objectTypeId=${targetTypeId}`),
        ]);
        const names = new Set<string>();
        if (ltRes.ok) {
          const ltData = await ltRes.json();
          for (const lt of (ltData.linkTypes || [])) {
            if (lt.source_type_id === targetTypeId || lt.target_type_id === targetTypeId) {
              const ltName = (lt.name || '').toLowerCase();
              if (ltName.includes('.')) {
                names.add(ltName.split('.').slice(1).join('.'));
              } else if (ltName) {
                names.add(ltName);
              }
            }
          }
        }
        if (propsRes.ok) {
          const propsData = await propsRes.json();
          for (const p of (propsData.properties || [])) {
            if (p.column_name) names.add(p.column_name.toLowerCase());
          }
        }
        setExistingTargetApiNames(names);
      } catch {}
    })();
  }, [targetTypeId, userId]);

  // Load all link types for backing object many-to-one validation
  // Re-fetch when entering step 2 to get fresh data
  useEffect(() => {
    if (relType !== 'backing_object') return;
    (async () => {
      try {
        const res = await fetch(`/api/model?scope=all_link_types`);
        if (!res.ok) return;
        const data = await res.json();
        const lts = data.linkTypes || [];
        setAllLinkTypes(lts);
      } catch (err) {
        console.error('[CreateLinkType] Failed to load link types:', err);
      }
    })();
  }, [userId, relType, step]);

  // Auto-populate properties for new backing OT when target is selected
  useEffect(() => {
    if (backingMode !== 'new' || !targetTypeId) return;
    const tgt = allTypes.find(t => t.id === targetTypeId);
    const props = [
      { id: 'pk', name: 'Primary Key', dataType: 'Text', source: 'select_source' },
      { id: 'fk_left', name: sourceObjectType.name, dataType: 'Text', source: 'user_input' },
      { id: 'fk_right', name: tgt?.name || 'Target', dataType: 'Text', source: 'user_input' },
    ];
    setNewOtProperties(props);
    setNewOtPkProp('pk');
    setNewOtTitleProp('pk');
    setNewOtFkLeftProp('fk_left');
    setNewOtFkRightProp('fk_right');
    setNewOtNextPropId(1);
  }, [backingMode, targetTypeId, sourceObjectType.name, allTypes]);

  // Load target properties when target changes
  useEffect(() => {
    if (!targetTypeId) { setTargetProps([]); return; }
    (async () => {
      try {
        const res = await fetch(`/api/model?objectTypeId=${targetTypeId}`);
        if (!res.ok) return;
        const data = await res.json();
        setTargetProps((data.properties || []).map((p: any) => ({
          column_name: p.column_name,
          display_name: p.display_name,
          data_type: p.data_type || 'Text',
          role: p.role,
        })));
      } catch {}
    })();
  }, [targetTypeId, userId]);

  // Analyze FK uniqueness when FK column changes → infer cardinality
  useEffect(() => {
    if (!fkColumn || !sourceObjectType.id) {
      setFkAnalysis(null);
      return;
    }
    (async () => {
      try {
        const res = await fetch(
          `/api/model?scope=analyze_fk&objectTypeId=${sourceObjectType.id}&fkColumn=${encodeURIComponent(fkColumn)}`
        );
        if (!res.ok) return;
        const data = await res.json();
        setFkAnalysis(data);
        // Forward via FK is always "one" (each row has one FK value → one target)
        setFwdCardinality('one');
        // Reverse: if FK values are unique → one-to-one, otherwise many-to-one
        if (data.isUnique === true) {
          setRevCardinality('one');
        } else if (data.isUnique === false) {
          setRevCardinality('many');
        }
        // isUnique === null means no data → keep default 'many'
      } catch {}
    })();
  }, [fkColumn, sourceObjectType.id, userId]);

  // Load join table dataset columns when dataset changes
  useEffect(() => {
    if (!joinDataset) { setJoinColumns([]); setJoinSourceColumn(''); setJoinTargetColumn(''); return; }
    (async () => {
      setLoadingJoinCols(true);
      try {
        const dsId = joinDataset.sourceId || joinDataset.id;
        const res = await fetch(`/api/model/schema?datasetId=${dsId}`);
        if (!res.ok) return;
        const data = await res.json();
        setJoinColumns((data.columns || []).map((c: any) => ({
          column_name: c.name || c.column_name,
          display_name: c.name || c.display_name || c.column_name,
          data_type: c.type || c.data_type || 'Text',
          role: null,
        })));
      } catch {}
      finally { setLoadingJoinCols(false); }
    })();
  }, [joinDataset, userId]);

  // Join table / backing object → set cardinality to many-to-many by default
  useEffect(() => {
    if (relType === 'join_table' || relType === 'backing_object') {
      setFwdCardinality('many');
      setRevCardinality('many');
    }
  }, [relType]);

  const selectedTarget = allTypes.find(t => t.id === targetTypeId);
  const targetPK = targetProps.find(p => p.role === 'primary' || p.role === 'both')
    || (selectedTarget ? { column_name: 'primary_key', display_name: 'Primary Key', data_type: 'Text', role: 'primary' as const } : null);
  const targetTypes = useMemo(() => allTypes.filter(t => t.id !== sourceObjectType.id), [allTypes, sourceObjectType.id]);
  const fkCandidates = useMemo(() => sourceProps, [sourceProps]);

  // Check FK ↔ PK type compatibility
  const selectedFK = sourceProps.find(p => p.column_name === fkColumn);
  const NUMERIC_TYPES = ['Number', 'Decimal', 'Integer', 'Long', 'Float', 'Double'];
  const STRING_TYPES = ['Text', 'String'];
  const typesCompatible = useMemo(() => {
    if (!selectedFK || !targetPK) return true; // no selection yet — don't block
    const fkType = selectedFK.data_type;
    const pkType = targetPK.data_type;
    if (fkType === pkType) return true;
    if (NUMERIC_TYPES.includes(fkType) && NUMERIC_TYPES.includes(pkType)) return true;
    if (STRING_TYPES.includes(fkType) && STRING_TYPES.includes(pkType)) return true;
    return false;
  }, [selectedFK, targetPK]);

  // Helper: naive pluralize for auto-suggest
  const pluralize = useCallback((name: string) => {
    if (!name) return name;
    if (name.endsWith('s') || name.endsWith('x') || name.endsWith('z') || name.endsWith('ch') || name.endsWith('sh')) return name + 'es';
    if (name.endsWith('y') && !/[aeiou]y$/i.test(name)) return name.slice(0, -1) + 'ies';
    if (name.endsWith('s')) return name;
    return name + 's';
  }, []);

  // Auto-suggest API names when target or cardinality changes.
  // Display names (fwdName, revName) are left empty — the user must define
  // the semantic verb (e.g. "has customer", "purchases from") explicitly.
  // Placeholders guide them, but we never auto-fill with the type name.
  useEffect(() => {
    if (!selectedTarget) return;
    const srcSlug = sourceObjectType.name.replace(/[\[\]\s]+/g, '').replace(/^./, c => c.toLowerCase());
    const tgtSlug = selectedTarget.name.replace(/[\[\]\s]+/g, '').replace(/^./, c => c.toLowerCase());

    // Forward API name: plural slug when many
    const fwdSlugSuggested = fwdCardinality === 'many' ? pluralize(tgtSlug) : tgtSlug;
    if (!fwdApiName || fwdApiName === `${srcSlug}.${tgtSlug}` || fwdApiName === `${srcSlug}.${pluralize(tgtSlug)}`) {
      setFwdApiName(`${srcSlug}.${fwdSlugSuggested}`);
    }
    // Reverse API name: plural slug when many
    const revSlugSuggested = revCardinality === 'many' ? pluralize(srcSlug) : srcSlug;
    if (!revApiName || revApiName === `${tgtSlug}.${srcSlug}` || revApiName === `${tgtSlug}.${pluralize(srcSlug)}`) {
      setRevApiName(`${tgtSlug}.${revSlugSuggested}`);
    }
  }, [selectedTarget, sourceObjectType.name, fwdCardinality, revCardinality]);

  // Location handler
  const handleLocationSelect = useCallback((loc: LocationSelection) => {
    setSaveProjectId(loc.projectId);
    setSaveProjectName(loc.projectName);
    setSaveFolderId(loc.folderId);
    setSaveFolderPath(loc.folderPath);
    setShowLocationPicker(false);
  }, []);

  // Check if otA and otB have a many-to-one relationship (in either direction)
  // For backing object validation we accept any FK or many-to-one/one-to-many link
  // between the two object types, regardless of which side was the "source" when created.
  const hasManyToOne = useCallback((otAId: string, otBId: string): boolean => {
    return allLinkTypes.some(lt => {
      const srcId = lt.source_type_id;
      const tgtId = lt.target_type_id;
      const card = lt.cardinality;
      const connects = (srcId === otAId && tgtId === otBId) || (srcId === otBId && tgtId === otAId);
      if (!connects) return false;
      if (lt.foreign_key_column) return true;
      if (card === 'many_to_one' || card === 'one_to_many') return true;
      return false;
    });
  }, [allLinkTypes]);

  const canNext = useCallback(() => {
    if (step === 'relationship') return true;
    if (step === 'resources') {
      if (!sourceFixed && !pickedSourceId) return false;
      if (!targetTypeId) return false;
      if (relType === 'fk') return !!fkColumn && typesCompatible;
      if (relType === 'join_table') return !!joinDataset && !!joinSourceColumn && !!joinTargetColumn && joinSourceColumn !== joinTargetColumn;
      if (relType === 'backing_object') {
        if (backingMode === 'new') return !!targetTypeId && targetTypeId !== sourceObjectType.id;
        // Existing: must have backing + target selected, all different, and backing must have many-to-one with source
        if (!backingTypeId || !targetTypeId) return false;
        if (backingTypeId === sourceObjectType.id || backingTypeId === targetTypeId) return false;
        if (!hasManyToOne(backingTypeId, sourceObjectType.id)) return false;
        return true;
      }
      return true;
    }
    if (step === 'names') {
      if (!fwdName.trim() || !revName.trim()) return false;
      const fwdSlug = fwdApiName.includes('.') ? fwdApiName.split('.').slice(1).join('.') : fwdApiName;
      const revSlug = revApiName.includes('.') ? revApiName.split('.').slice(1).join('.') : revApiName;
      if (apiNameHasError(fwdSlug, fwdCardinality, revSlug, existingApiNames)) return false;
      if (apiNameHasError(revSlug, revCardinality, fwdSlug, existingTargetApiNames)) return false;
      return true;
    }
    if (step === 'object_type') {
      return !!newOtName.trim() && newOtProperties.length > 0 && !!newOtPkProp && !!newOtFkLeftProp && !!newOtFkRightProp;
    }
    if (step === 'location') return !!saveProjectId;
    if (step === 'summary') return true;
    return false;
  }, [step, relType, sourceFixed, pickedSourceId, targetTypeId, fkColumn, typesCompatible, fwdName, revName, fwdApiName, revApiName, fwdCardinality, revCardinality, joinDataset, joinSourceColumn, joinTargetColumn, saveProjectId, existingApiNames, backingTypeId, backingMode, sourceObjectType.id, newOtName, newOtProperties, newOtPkProp, newOtFkLeftProp, newOtFkRightProp, hasManyToOne]);

  // Dynamic steps based on relType + backingMode
  const steps = useMemo(() => {
    const s: { id: Step; label: string }[] = [
      { id: 'relationship', label: 'Relationship type' },
      { id: 'resources', label: 'Link resources' },
    ];
    if (relType === 'backing_object' && backingMode === 'new') {
      s.push({ id: 'object_type', label: 'Object type' });
    }
    s.push(
      { id: 'names', label: 'Link type names' },
      { id: 'location', label: 'Save location' },
    );
    if (relType === 'backing_object' && backingMode === 'new') {
      s.push({ id: 'summary', label: 'Summary' });
    }
    return s;
  }, [relType, backingMode]);

  const stepIdx = steps.findIndex(s => s.id === step);

  const handleNext = () => {
    const nextIdx = stepIdx + 1;
    if (nextIdx < steps.length) {
      setStep(steps[nextIdx].id);
    } else {
      handleSave();
    }
  };

  const handleBack = () => {
    if (stepIdx > 0) {
      setStep(steps[stepIdx - 1].id);
    }
  };

  // Derive cardinality from forward + reverse selections
  const computedCardinality = useMemo(() => {
    if (fwdCardinality === 'one' && revCardinality === 'one') return 'one_to_one';
    if (fwdCardinality === 'one' && revCardinality === 'many') return 'many_to_one';
    if (fwdCardinality === 'many' && revCardinality === 'one') return 'one_to_many';
    return 'many_to_many';
  }, [fwdCardinality, revCardinality]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = {
          userId,
          action: 'create_link',
          name: fwdApiName.trim() || fwdName.trim(),
          displayName: fwdName.trim(),
          description: '',
          sourceTypeId: sourceObjectType.id,
          targetTypeId,
          cardinality: computedCardinality,
          foreignKeyColumn: relType === 'fk' ? fkColumn : null,
          joinTable: relType === 'join_table' ? {
            datasetId: joinDataset?.sourceId || joinDataset?.id,
            datasetName: joinDataset?.displayName || joinDataset?.name,
            sourceColumn: joinSourceColumn,
            targetColumn: joinTargetColumn,
          } : undefined,
          backingObjectType: relType === 'backing_object' ? {
            mode: backingMode,
            objectTypeId: backingMode === 'existing' ? backingTypeId : undefined,
            objectTypeName: backingMode === 'existing' ? selectedBacking?.name : undefined,
            ...(backingMode === 'new' ? {
              newObjectType: {
                name: newOtName.trim(),
                icon: newOtIcon,
                color: newOtColor,
                properties: newOtProperties,
                primaryKeyProp: newOtPkProp,
                titleProp: newOtTitleProp,
                fkLeftProp: newOtFkLeftProp,
                fkRightProp: newOtFkRightProp,
              },
            } : {}),
          } : undefined,
          reverseLink: {
            name: revApiName.trim() || revName.trim(),
            displayName: revName.trim(),
            cardinality: revCardinality,
          },
          saveLocation: saveProjectId ? {
            projectId: saveProjectId,
            projectName: saveProjectName,
            folderId: saveFolderId,
          } : undefined,
      };
      console.log('[CreateLinkType] Save payload:', JSON.stringify(payload, null, 2));
      const res = await fetch('/api/model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const resData = await res.json().catch(() => null);
      console.log('[CreateLinkType] Response:', res.status, JSON.stringify(resData, null, 2));
      if (res.ok) {
        markDone();
        onCreated();
        onClose();
      }
    } catch (err) {
      console.error('[CreateLinkType] Save error:', err);
    } finally {
      setSaving(false);
    }
  };

  const goToStep = (idx: number) => {
    if (idx < stepIdx) {
      setStep(steps[idx].id);
    }
  };

  const handleClose = useCallback(() => {
    markDone();
    onClose();
  }, [markDone, onClose]);

  const srcColor = sourceObjectType.color || '#2d72d2';
  const tgtColor = selectedTarget?.color || '#57606a';

  // ── Renderers for OT dropdown ──

  const renderOTTriggerValue = useCallback((ot: ObjectTypeOption) => (
    <>
      {renderIconByName(ot.icon, 16, ot.color)}
      <span className={lk.ddTriggerName}>{ot.name}</span>
      <ObjectTypeStatusIcon status={ot.status} size={12} />
    </>
  ), []);

  const renderOTItem = useCallback((ot: ObjectTypeOption, _sel: boolean) => (
    <>
      {renderIconByName(ot.icon, 16, ot.color)}
      <span className={lk.ddItemName}>{ot.name}</span>
      <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center' }}>
        <ObjectTypeStatusIcon status={ot.status} size={13} />
      </span>
    </>
  ), []);

  const renderOTDetail = useCallback((ot: ObjectTypeOption) => (
    <>
      <div className={lk.ddDetailHeader}>
        <div className={lk.ddDetailIcon} style={{ background: `${ot.color}18` }}>
          {renderIconByName(ot.icon, 20, ot.color)}
        </div>
        <div>
          <div className={lk.ddDetailName}>{ot.name}</div>
          <div className={lk.ddDetailCount}>
            {ot.object_count.toLocaleString()} object{ot.object_count !== 1 ? 's' : ''}
          </div>
        </div>
      </div>
      {ot.description && <div className={lk.ddDetailDesc}>{ot.description}</div>}
      <div className={lk.ddDetailSection}>
        <div className={lk.ddDetailSectionTitle}>Properties ({ot.property_count})</div>
      </div>
    </>
  ), []);

  const filterOT = useCallback((ot: ObjectTypeOption, q: string) =>
    ot.name.toLowerCase().includes(q), []);

  // ── Renderers for FK dropdown ──

  const renderFKTriggerValue = useCallback((p: PropertyOption) => (
    <>
      <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.data_type, 14)}</span>
      <span className={lk.ddTriggerName}>{p.display_name}</span>
    </>
  ), []);

  const renderFKItem = useCallback((p: PropertyOption, _sel: boolean) => (
    <>
      <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.data_type, 14)}</span>
      <span className={lk.ddItemName}>{p.display_name}</span>
    </>
  ), []);

  const renderFKDetail = useCallback((p: PropertyOption) => (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.data_type, 16)}</span>
        <div className={lk.ddDetailFkName}>{p.display_name}</div>
      </div>
      <div className={lk.ddDetailFkField}>
        <div className={lk.ddDetailFkFieldLabel}>Type</div>
        <div className={lk.ddDetailFkFieldValue}>{p.data_type}</div>
      </div>
      <div className={lk.ddDetailFkField}>
        <div className={lk.ddDetailFkFieldLabel}>Column</div>
        <div style={{ fontSize: 12, fontFamily: "'SF Mono','Menlo','Consolas',monospace", color: 'var(--ws-text, #24292f)' }}>
          {p.column_name}
        </div>
      </div>
    </>
  ), []);

  const filterFK = useCallback((p: PropertyOption, q: string) =>
    p.display_name.toLowerCase().includes(q) || p.column_name.toLowerCase().includes(q), []);

  // Type compatibility check for join column ↔ PK
  const isTypeCompatible = useCallback((colType: string, pkType: string) => {
    if (!colType || !pkType) return true;
    if (colType === pkType) return true;
    if (NUMERIC_TYPES.includes(colType) && NUMERIC_TYPES.includes(pkType)) return true;
    if (STRING_TYPES.includes(colType) && STRING_TYPES.includes(pkType)) return true;
    // Treat CHARACTER VARYING, varchar, etc. as string
    const strPatterns = ['character', 'varchar', 'text', 'string', 'char'];
    const isColStr = strPatterns.some(p => colType.toLowerCase().includes(p));
    const isPkStr = strPatterns.some(p => pkType.toLowerCase().includes(p)) || STRING_TYPES.includes(pkType);
    if (isColStr && isPkStr) return true;
    return false;
  }, []);

  const sourcePK = sourceProps.find(p => p.role === 'primary' || p.role === 'both');
  // Disable FK candidates whose type is incompatible with the target PK
  const fkDisabledFn = useCallback((p: PropertyOption): string | null => {
    if (!targetPK) return null;
    return isTypeCompatible(p.data_type, targetPK.data_type) ? null : `Type "${p.data_type}" is not compatible with the primary key type "${targetPK.data_type}".`;
  }, [targetPK, isTypeCompatible]);

  const joinDisabledForSource = useCallback((p: PropertyOption): string | null => {
    if (!sourcePK) return null;
    return isTypeCompatible(p.data_type, sourcePK.data_type) ? null : 'Column base type should be the same as the matching primary key.';
  }, [sourcePK, isTypeCompatible]);

  const joinDisabledForTarget = useCallback((p: PropertyOption): string | null => {
    if (!targetPK) return null;
    return isTypeCompatible(p.data_type, targetPK.data_type) ? null : 'Column base type should be the same as the matching primary key.';
  }, [targetPK, isTypeCompatible]);

  // ── Backing object helpers ──
  const selectedBacking = allTypes.find(t => t.id === backingTypeId);
  const backingColor = selectedBacking?.color || '#57606a';

  // Disabled function for backing OT dropdown
  const backingDisabledFn = useCallback((ot: ObjectTypeOption): string | null => {
    if (ot.id === sourceObjectType.id) return 'Backing object type cannot be the same as the object type on either side';
    if (targetTypeId && ot.id === targetTypeId) return 'Backing object type cannot be the same as the object type on either side';
    if (!sourceObjectType.id) return 'Select the source object type first';
    if (!hasManyToOne(ot.id, sourceObjectType.id)) return `The backing object type must have a many-to-one link type with "${sourceObjectType.name}". Create a FK link from "${ot.name}" to "${sourceObjectType.name}" first.`;
    return null;
  }, [sourceObjectType.id, sourceObjectType.name, targetTypeId, hasManyToOne]);

  // Disabled function for right-side OT dropdown (existing backing mode)
  const rightSideDisabledFn = useCallback((ot: ObjectTypeOption): string | null => {
    if (ot.id === sourceObjectType.id) return 'Cannot be the same as the source object type';
    if (backingTypeId && ot.id === backingTypeId) return 'Backing object type cannot be the same as the object type on either side';
    return null;
  }, [sourceObjectType.id, backingTypeId]);

  // Disabled function for right-side OT dropdown (new backing mode — only exclude source)
  const rightSideNewDisabledFn = useCallback((ot: ObjectTypeOption): string | null => {
    if (ot.id === sourceObjectType.id) return 'Cannot be the same as the source object type';
    return null;
  }, [sourceObjectType.id]);

  // Disabled function for the source OT dropdown (only shown when source is user-selectable)
  const sourceDisabledFn = useCallback((ot: ObjectTypeOption): string | null => {
    if (targetTypeId && ot.id === targetTypeId) return 'Cannot be the same as the target object type';
    if (relType === 'backing_object' && backingTypeId && ot.id === backingTypeId) return 'Cannot be the same as the backing object type';
    return null;
  }, [targetTypeId, relType, backingTypeId]);

  return (<>
    {createPortal(
    <div className={wiz.wizOverlay} onClick={e => { if (e.target === e.currentTarget) handleClose(); }}>
      <div className={wiz.wizModal} style={{ width: 820, height: 600 }}>
        {/* Header */}
        <div className={wiz.wizHeader}>
          <span className={wiz.wizHeaderTitle}>
            {renderIconByName('link', 16, '#2d72d2')}
            Create a new link type
          </span>
          <button className={wiz.wizHeaderClose} onClick={handleClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className={wiz.wizBody}>
          {/* Sidebar */}
          <div className={wiz.wizSteps}>
            {steps.map((s, i) => (
              <div
                key={s.id}
                className={`${wiz.wizStepItem} ${i === stepIdx ? wiz.wizStepItemActive : ''} ${i < stepIdx ? wiz.wizStepItemDone : ''}`}
                onClick={() => goToStep(i)}
              >
                <span className={wiz.wizStepNumber}>
                  {i < stepIdx
                    ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>
                    : i + 1}
                </span>
                {s.label}
              </div>
            ))}
          </div>

          {/* Content */}
          <div className={wiz.wizContent}>
            <div className={wiz.wizContentInner}>

              {/* ── Step 1: Relationship type ── */}
              {step === 'relationship' && (
                <>
                  <div className={wiz.wizStepLabel}>STEP 1</div>
                  <h2 className={wiz.wizStepTitle}>Relationship type</h2>
                  <p className={lk.relDesc}>
                    Choose method for defining links between instances
                  </p>

                  <div className={lk.relCards}>
                    <label className={`${lk.relCard} ${relType === 'fk' ? lk.relCardSelected : ''}`}>
                      <input type="radio" checked={relType === 'fk'} onChange={() => setRelType('fk')} className={lk.relRadio} />
                      <div>
                        <div className={lk.relCardTitle}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                          </svg>
                          Object type foreign keys
                        </div>
                        <div className={lk.relCardDesc}>
                          Link object types using a <strong>foreign key</strong> property.<br />
                          Used for <strong>one-to-one</strong> and <strong>one-to-many</strong> link types.
                        </div>
                      </div>
                    </label>

                    <label className={`${lk.relCard} ${relType === 'join_table' ? lk.relCardSelected : ''}`}>
                      <input type="radio" checked={relType === 'join_table'} onChange={() => setRelType('join_table')} className={lk.relRadio} />
                      <div>
                        <div className={lk.relCardTitle}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                            <rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 3v18" />
                          </svg>
                          Join table dataset
                        </div>
                        <div className={lk.relCardDesc}>
                          Link object types using a dataset containing columns with object type primary keys.<br />
                          Used for <strong>many-to-many</strong> link types.
                        </div>
                      </div>
                    </label>

                    <label className={`${lk.relCard} ${relType === 'backing_object' ? lk.relCardSelected : ''}`}>
                      <input type="radio" checked={relType === 'backing_object'} onChange={() => setRelType('backing_object')} className={lk.relRadio} />
                      <div>
                        <div className={lk.relCardTitle}>
                          {renderIconByName('cube', 16, 'currentColor')}
                          Backing object type
                        </div>
                        <div className={lk.relCardDesc}>
                          Link object types and define properties using a middle backing object type.<br />
                          Used for <strong>many-to-many</strong> link types that <strong>include properties</strong>.
                        </div>
                      </div>
                    </label>
                  </div>
                </>
              )}

              {/* ── Step 2: Link resources ── */}
              {step === 'resources' && (
                <>
                  <div className={wiz.wizStepLabel}>STEP 2</div>
                  <h2 className={wiz.wizStepTitle}>Link resources</h2>
                  {relType === 'backing_object' ? (
                    /* ── Backing object mode ── */
                    <>
                      <div className={lk.backingConfigTitle}>
                        Configure middle backing object type
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 4 }}>
                          <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
                        </svg>
                      </div>

                      {/* Mode cards: Use existing / Create new */}
                      <div className={lk.backingModeCards}>
                        <label className={`${lk.backingModeCard} ${backingMode === 'existing' ? lk.backingModeCardSelected : ''}`}>
                          <input type="radio" checked={backingMode === 'existing'} onChange={() => { setBackingMode('existing'); setNewOtName(''); setNewOtProperties([]); }} className={lk.relRadio} />
                          <div>
                            <div className={lk.backingModeCardTitle}>Use existing object type</div>
                            <div className={lk.backingModeCardDesc}>Leverage existing datasource</div>
                          </div>
                        </label>
                        <label className={`${lk.backingModeCard} ${backingMode === 'new' ? lk.backingModeCardSelected : ''}`}>
                          <input type="radio" checked={backingMode === 'new'} onChange={() => { setBackingMode('new'); setBackingTypeId(''); }} className={lk.relRadio} />
                          <div>
                            <div className={lk.backingModeCardTitle}>Create new object type</div>
                            <div className={lk.backingModeCardDesc}>Generate a new dataset</div>
                          </div>
                        </label>
                      </div>

                      <p className={lk.resDesc} style={{ marginTop: 16 }}>
                        Choose the object types you wish to link. Properties may be defined by the middle backing object type.
                      </p>

                      {/* Backing object diagram */}
                      <div className={lk.resDiagram}>
                        <div className={lk.backingDiagram}>
                          {/* Row 1 */}
                          <div className={lk.backingDiagramRow}>
                            <div className={lk.resDiagramNode} style={{ borderColor: srcColor }}>
                              {renderIconByName(sourceObjectType.icon || 'cube', 14, srcColor)}
                            </div>
                            <div className={lk.backingDiagramLine} />
                            <div className={`${lk.resDiagramNode} ${lk.backingDiagramMiddleNode}`} style={{ borderColor: backingMode === 'new' ? '#2d72d2' : backingColor }}>
                              {backingMode === 'new'
                                ? renderIconByName('cube-add', 14, '#2d72d2')
                                : selectedBacking
                                  ? renderIconByName(selectedBacking.icon, 14, backingColor)
                                  : renderIconByName('cube-add', 14, '#8b949e')}
                            </div>
                            <div className={lk.backingDiagramLine} />
                            <div className={lk.resDiagramNode} style={{ borderColor: tgtColor }}>
                              {selectedTarget
                                ? renderIconByName(selectedTarget.icon, 14, tgtColor)
                                : renderIconByName('cube', 14, '#8b949e')}
                            </div>
                          </div>
                          {/* Row 2 */}
                          <div className={lk.backingDiagramRow}>
                            <div className={lk.resDiagramNode} style={{ borderColor: srcColor }}>
                              {renderIconByName(sourceObjectType.icon || 'cube', 14, srcColor)}
                            </div>
                            <div className={lk.backingDiagramLine} />
                            <div className={`${lk.resDiagramNode} ${lk.backingDiagramMiddleNode}`} style={{ borderColor: backingMode === 'new' ? '#2d72d2' : backingColor }}>
                              {backingMode === 'new'
                                ? renderIconByName('cube-add', 14, '#2d72d2')
                                : selectedBacking
                                  ? renderIconByName(selectedBacking.icon, 14, backingColor)
                                  : renderIconByName('cube-add', 14, '#8b949e')}
                            </div>
                            <div className={lk.backingDiagramLine} style={{ flex: 1 }} />
                            <div className={lk.resDiagramNode} style={{ borderColor: tgtColor }}>
                              {selectedTarget
                                ? renderIconByName(selectedTarget.icon, 14, tgtColor)
                                : renderIconByName('cube', 14, '#8b949e')}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* 3 dropdowns: Source (fixed) | Backing OT | Target OT */}
                      <div className={lk.backingSelectors}>
                        {/* Left: Source — fixed chip or picker */}
                        <div className={lk.backingSelectorField}>
                          {sourceFixed ? (
                            <div className={lk.resSourceFixed}>
                              {renderIconByName(sourceObjectType.icon || 'cube', 16, srcColor)}
                              <span className={lk.resSourceName}>{sourceObjectType.name}</span>
                            </div>
                          ) : (
                            <SearchableSelect<ObjectTypeOption>
                              items={allTypes}
                              value={pickedSourceId}
                              onChange={id => { setPickedSourceId(id); setBackingTypeId(''); }}
                              getKey={ot => ot.id}
                              placeholder="Select object type"
                              searchPlaceholder="Search..."
                              renderTriggerValue={renderOTTriggerValue}
                              renderItem={renderOTItem}
                              renderDetail={renderOTDetail}
                              filterFn={filterOT}
                              disabledFn={sourceDisabledFn}
                              popoverClassName={lk.ddPopoverWide}
                            />
                          )}
                        </div>

                        {/* Middle: Backing OT — searchable (existing) or static chip (new) */}
                        <div className={lk.backingSelectorField}>
                          {backingMode === 'new' ? (
                            <div className={lk.backingNewChip}>
                              {renderIconByName('cube-add', 16, '#2d72d2')}
                              <span>New object type</span>
                            </div>
                          ) : (
                            <SearchableSelect<ObjectTypeOption>
                              items={allTypes}
                              value={backingTypeId}
                              onChange={id => { setBackingTypeId(id); }}
                              getKey={ot => ot.id}
                              placeholder="Select object type"
                              searchPlaceholder="Search..."
                              renderTriggerValue={renderOTTriggerValue}
                              renderItem={renderOTItem}
                              renderDetail={renderOTDetail}
                              filterFn={filterOT}
                              disabledFn={backingDisabledFn}
                              popoverClassName={lk.ddPopoverWide}
                            />
                          )}
                        </div>

                        {/* Right: Target OT — always enabled in 'new' mode, requires backing in 'existing' mode */}
                        <div className={lk.backingSelectorField}>
                          {backingTypeId || backingMode === 'new' ? (
                            <SearchableSelect<ObjectTypeOption>
                              items={allTypes}
                              value={targetTypeId}
                              onChange={id => { setTargetTypeId(id); }}
                              getKey={ot => ot.id}
                              placeholder="Select object type"
                              searchPlaceholder="Search..."
                              renderTriggerValue={renderOTTriggerValue}
                              renderItem={renderOTItem}
                              renderDetail={renderOTDetail}
                              filterFn={filterOT}
                              disabledFn={backingMode === 'new' ? rightSideNewDisabledFn : rightSideDisabledFn}
                              popoverClassName={lk.ddPopoverWide}
                            />
                          ) : (
                            <div className={lk.backingSelectorDisabled}>
                              <span className={lk.ddTriggerPlaceholder}>Select object type</span>
                              <svg className={lk.ddChevron} width="10" height="6" viewBox="0 0 10 6" fill="none">
                                <path d="M1 1L5 5L9 1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  ) : (
                  <>
                  <p className={lk.resDesc}>
                    {relType === 'join_table'
                      ? 'Choose the object types you wish to link.'
                      : 'Choose the object types you wish to link and the property to use as a foreign key.'}
                  </p>

                  {/* Diagram */}
                  {relType === 'join_table' ? (
                    /* Join table diagram: sources ── table ── targets */
                    <div className={lk.resDiagram}>
                      <div className={lk.jtDiagram}>
                        {/* Left: source nodes */}
                        <div className={lk.jtDiagramCol}>
                          {[0, 1].map(i => (
                            <div key={i} className={lk.resDiagramNode} style={{ borderColor: srcColor }}>
                              {renderIconByName(sourceObjectType.icon || 'cube', 14, srcColor)}
                            </div>
                          ))}
                        </div>

                        {/* Left lines */}
                        <div className={lk.jtDiagramLines}>
                          <div className={lk.jtLine} />
                          <div className={lk.jtLine} />
                        </div>

                        {/* Center: join table */}
                        <div className={lk.jtTable}>
                          {[0, 1, 2].map(r => (
                            <div key={r} className={lk.jtTableRow}>
                              <span className={lk.jtTableCell}>
                                {renderIconByName('search', 10, '#8b949e')}
                                <span className={lk.jtTableBar} />
                              </span>
                              <span className={lk.jtTableCell}>
                                {renderIconByName('search', 10, '#8b949e')}
                                <span className={lk.jtTableBar} />
                              </span>
                            </div>
                          ))}
                        </div>

                        {/* Right lines */}
                        <div className={lk.jtDiagramLines}>
                          <div className={lk.jtLine} />
                          <div className={lk.jtLine} />
                        </div>

                        {/* Right: target nodes */}
                        <div className={lk.jtDiagramCol}>
                          {[0, 1].map(i => (
                            <div key={i} className={lk.resDiagramNode} style={{ borderColor: tgtColor }}>
                              {selectedTarget
                                ? renderIconByName(selectedTarget.icon, 14, tgtColor)
                                : renderIconByName('cube', 14, '#8b949e')}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* FK diagram: source ──FK── target */
                    <div className={lk.resDiagram}>
                      {[0, 1, 2].map(i => (
                        <div key={i} className={lk.resDiagramRow}>
                          <div className={lk.resDiagramNode} style={{ borderColor: srcColor }}>
                            {renderIconByName(sourceObjectType.icon || 'cube', 14, srcColor)}
                          </div>
                          <div className={lk.resDiagramLine}>
                            {i === 0 && (
                              <svg className={lk.resDiagramFk} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                              </svg>
                            )}
                          </div>
                          {i < 2 ? (
                            <div className={lk.resDiagramNode} style={{ borderColor: tgtColor }}>
                              {selectedTarget
                                ? renderIconByName(selectedTarget.icon, 14, tgtColor)
                                : renderIconByName('cube', 14, '#8b949e')}
                            </div>
                          ) : (
                            <div style={{ width: 28 }} />
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Selectors — 2×2 grid: OT row + key row */}
                  <div className={lk.resSelectors}>
                    {/* Row 1 left: Source — fixed chip or picker */}
                    <div className={`${lk.resField} ${lk.resR1C1}`}>
                      {sourceFixed ? (
                        <div className={lk.resSourceFixed}>
                          {renderIconByName(sourceObjectType.icon || 'cube', 16, srcColor)}
                          <span className={lk.resSourceName}>{sourceObjectType.name}</span>
                        </div>
                      ) : (
                        <SearchableSelect<ObjectTypeOption>
                          items={allTypes}
                          value={pickedSourceId}
                          onChange={id => { if (id !== pickedSourceId) { setPickedSourceId(id); setFkColumn(''); } }}
                          getKey={ot => ot.id}
                          placeholder="Select object type"
                          searchPlaceholder="Search..."
                          renderTriggerValue={renderOTTriggerValue}
                          renderItem={renderOTItem}
                          renderDetail={renderOTDetail}
                          filterFn={filterOT}
                          disabledFn={sourceDisabledFn}
                          popoverClassName={lk.ddPopoverWide}
                        />
                      )}
                    </div>

                    {/* Row 1 right: Target type — searchable */}
                    <div className={`${lk.resField} ${lk.resR1C3}`}>
                      <SearchableSelect<ObjectTypeOption>
                        items={targetTypes}
                        value={targetTypeId}
                        onChange={id => { if (id !== targetTypeId) { setTargetTypeId(id); setFkColumn(''); } }}
                        getKey={ot => ot.id}
                        placeholder="Select object type"
                        searchPlaceholder="Search..."
                        renderTriggerValue={renderOTTriggerValue}
                        renderItem={renderOTItem}
                        renderDetail={renderOTDetail}
                        filterFn={filterOT}
                        popoverClassName={lk.ddPopoverWide}
                      />
                    </div>

                    {relType === 'fk' && (
                      <>
                        {/* Row 2 left: FK column — searchable */}
                        <div className={`${lk.resField} ${lk.resR2C1}`}>
                          <SearchableSelect<PropertyOption>
                            items={fkCandidates}
                            value={fkColumn}
                            onChange={setFkColumn}
                            getKey={p => p.column_name}
                            placeholder="Select foreign key"
                            searchPlaceholder="Select foreign key"
                            renderTriggerValue={renderFKTriggerValue}
                            renderItem={renderFKItem}
                            renderDetail={renderFKDetail}
                            filterFn={filterFK}
                            disabledFn={fkDisabledFn}
                          />
                        </div>

                        {/* Row 2 middle: link icon */}
                        <div className={lk.resLinkIcon}>
                          {selectedTarget && targetPK && fkColumn && (
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.8" strokeLinecap="round">
                              <path d="M7 16V4m0 0L3 8m4-4l4 4" />
                              <path d="M17 8v12m0 0l4-4m-4 4l-4-4" />
                            </svg>
                          )}
                        </div>

                        {/* Row 2 right: Target PK (read-only) */}
                        <div className={`${lk.resField} ${lk.resR2C3}`}>
                          {selectedTarget && targetPK && (
                            <div className={lk.resPkDisplay}>
                              <RoleTooltip label={formatTypeLabel(targetPK.data_type)}>
                                <span className={lk.resPkIcon}>{renderDataTypeIcon(targetPK.data_type, 14)}</span>
                              </RoleTooltip>
                              <span className={lk.resPkName}>{targetPK.display_name}</span>
                              <span className={lk.resPkKeyIcon}><PkBadge /></span>
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    {relType === 'join_table' && (
                      <>
                        {/* Row 2: Source PK (read-only) */}
                        <div className={`${lk.resField} ${lk.resR2C1}`}>
                          <div className={lk.resPkDisplay}>
                            <RoleTooltip label={formatTypeLabel(sourceProps.find(p => p.role === 'primary' || p.role === 'both')?.data_type || 'Text')}>
                              <span className={lk.resPkIcon}>{renderDataTypeIcon(sourceProps.find(p => p.role === 'primary' || p.role === 'both')?.data_type || 'Text', 14)}</span>
                            </RoleTooltip>
                            <span className={lk.resPkName}>{sourceProps.find(p => p.role === 'primary' || p.role === 'both')?.display_name || 'Primary Key'}</span>
                            <span className={lk.resPkKeyIcon}><PkBadge /></span>
                          </div>
                        </div>
                        <div className={lk.resLinkIcon} />
                        {/* Row 2: Target PK (read-only) */}
                        <div className={`${lk.resField} ${lk.resR2C3}`}>
                          {selectedTarget && targetPK && (
                            <div className={lk.resPkDisplay}>
                              <RoleTooltip label={formatTypeLabel(targetPK.data_type)}>
                                <span className={lk.resPkIcon}>{renderDataTypeIcon(targetPK.data_type, 14)}</span>
                              </RoleTooltip>
                              <span className={lk.resPkName}>{targetPK.display_name}</span>
                              <span className={lk.resPkKeyIcon}><PkBadge /></span>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  {/* ── Join table dataset section ── */}
                  {relType === 'join_table' && (
                    <div className={lk.joinSection}>
                      <div className={lk.joinSectionTitle}>
                        Select join table dataset
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 4 }}>
                          <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
                        </svg>
                      </div>

                      {joinDataset ? (
                        <>
                          {/* Dataset selected — show preview with Undo */}
                          <div className={lk.joinDatasetSelected}>
                            <div className={lk.joinDatasetSelectedInfo}>
                              {renderIconByName('th', 18, '#2D8659')}
                              <div className={lk.joinDatasetSelectedText}>
                                <span className={lk.joinDatasetSelectedName}>{joinDataset.displayName || joinDataset.name}</span>
                                {joinDataset.projectName && (
                                  <span className={lk.joinDatasetSelectedPath}>
                                    /{joinDataset.projectName}
                                  </span>
                                )}
                              </div>
                            </div>
                            <button
                              className={lk.joinUndoBtn}
                              onClick={() => { setJoinDataset(null); setJoinSourceColumn(''); setJoinTargetColumn(''); setJoinColumns([]); }}
                            >
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                                <polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 105.64-11.36L1 10" />
                              </svg>
                              Undo
                            </button>
                          </div>

                          {/* Column mapping */}
                          {loadingJoinCols ? (
                            <div style={{ padding: '16px 0', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                              Loading columns…
                            </div>
                          ) : joinColumns.length > 0 && (
                            <div className={lk.joinColumnMapping}>
                              <div className={lk.joinColumnField}>
                                <span className={lk.joinColumnLabel}>
                                  Column matching {sourceObjectType.name}
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 3 }}>
                                    <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
                                  </svg>
                                </span>
                                <div className={joinSourceColumn && joinTargetColumn && joinSourceColumn === joinTargetColumn ? lk.joinColumnError : ''}>
                                  <SearchableSelect<PropertyOption>
                                    items={joinColumns}
                                    value={joinSourceColumn}
                                    onChange={setJoinSourceColumn}
                                    getKey={p => p.column_name}
                                    placeholder="Select column"
                                    searchPlaceholder="Select column"
                                    renderTriggerValue={renderFKTriggerValue}
                                    renderItem={renderFKItem}
                                    renderDetail={renderFKDetail}
                                    filterFn={filterFK}
                                    disabledFn={joinDisabledForSource}
                                  />
                                </div>
                              </div>
                              <div className={lk.joinColumnField}>
                                <span className={lk.joinColumnLabel}>
                                  Column matching {selectedTarget?.name || 'Target'}
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 3 }}>
                                    <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
                                  </svg>
                                </span>
                                <div className={joinSourceColumn && joinTargetColumn && joinSourceColumn === joinTargetColumn ? lk.joinColumnError : ''}>
                                  <SearchableSelect<PropertyOption>
                                    items={joinColumns}
                                    value={joinTargetColumn}
                                    onChange={setJoinTargetColumn}
                                    getKey={p => p.column_name}
                                    placeholder="Select column"
                                    searchPlaceholder="Select column"
                                    renderTriggerValue={renderFKTriggerValue}
                                    renderItem={renderFKItem}
                                    renderDetail={renderFKDetail}
                                    filterFn={filterFK}
                                    disabledFn={joinDisabledForTarget}
                                  />
                                </div>
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        /* No dataset selected — show buttons */
                        <div className={lk.joinDatasetRow}>
                          <div className={lk.joinDatasetPreview}>
                            {renderIconByName('search', 16, '#8b949e')}
                            <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>No join table selected</span>
                          </div>
                          <button className={lk.joinDatasetBtn} onClick={() => setShowJoinBrowser(true)}>
                            {renderIconByName('th', 14, 'currentColor')}
                            Select join table
                          </button>
                          <button className={lk.joinDatasetBtn} disabled title="Coming soon">
                            {renderIconByName('folder-open', 14, 'currentColor')}
                            Generate join table
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {showJoinBrowser && createPortal(
                    <FileBrowserModal
                      userId={userId}
                      mode="single"
                      title="Select join table dataset"
                      confirmLabel="Select"
                      selectableTypes={['dataset']}
                      onConfirm={(items) => { if (items[0]) setJoinDataset(items[0]); setShowJoinBrowser(false); }}
                      onClose={() => setShowJoinBrowser(false)}
                    />,
                    document.body
                  )}
                </>
                )}
                </>
              )}

              {/* ── Step 3: Object type configuration (backing+new only) ── */}
              {step === 'object_type' && (
                <>
                  <div className={wiz.wizStepLabel}>STEP {steps.findIndex(s => s.id === 'object_type') + 1}</div>
                  <h2 className={wiz.wizStepTitle}>Object type configuration</h2>

                  {/* Icon + Name row */}
                  <div className={lk.otConfigRow}>
                    <div className={lk.otConfigLabelRow}>
                      <span className={lk.otConfigLabel}>Icon</span>
                      <span className={lk.otConfigLabel} style={{ flex: 1 }}>Name</span>
                    </div>
                    <div className={lk.otConfigInputRow}>
                      <IconColorPicker
                        icon={newOtIcon}
                        color={newOtColor}
                        onChangeIcon={setNewOtIcon}
                        onChangeColor={setNewOtColor}
                      />
                      <div style={{ flex: 1, position: 'relative' }}>
                        <input
                          className={lk.otConfigInput}
                          value={newOtName}
                          onChange={e => setNewOtName(e.target.value)}
                          placeholder="e.g. Flight"
                          autoFocus
                          spellCheck={false}
                        />
                        {newOtName && (
                          <button className={lk.otConfigInputClear} onClick={() => setNewOtName('')} tabIndex={-1}>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                            </svg>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Properties table */}
                  <div className={lk.otPropsSection}>
                    <div className={lk.otPropsHeader}>
                      <span className={lk.otPropsTitle}>Properties</span>
                    </div>
                    <div className={lk.otPropsTable}>
                      <div className={lk.otPropsTableHead}>
                        <span className={lk.otPropsColSource}>Source</span>
                        <span className={lk.otPropsColProp}>Property</span>
                        <button
                          className={lk.otPropsAddBtn}
                          onClick={() => {
                            const id = `custom_${newOtNextPropId}`;
                            setNewOtProperties(prev => [...prev, { id, name: '', dataType: 'Text', source: 'user_input' }]);
                            setNewOtNextPropId(n => n + 1);
                          }}
                        >
                          + Add property
                        </button>
                      </div>

                      {newOtProperties.map((prop) => (
                        <div key={prop.id} className={lk.otPropsRow}>
                          {/* Source column */}
                          <div className={lk.otPropsColSource}>
                            {prop.id === 'pk' ? (
                              <div className={lk.otPropsSourceChip}>
                                <span className={lk.otPropsSourcePlaceholder}>Select source</span>
                              </div>
                            ) : (
                              <div className={lk.otPropsSourceChip}>
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8b949e" strokeWidth="2" strokeLinecap="round">
                                  <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2" /><circle cx="12" cy="7" r="4" />
                                </svg>
                                <span>User input / actions</span>
                              </div>
                            )}
                          </div>

                          {/* Property column */}
                          <div className={lk.otPropsColProp}>
                            <div className={lk.otPropsTypeIcon}>
                              {renderDataTypeIcon(prop.dataType, 14)}
                              <svg width="8" height="5" viewBox="0 0 8 5" fill="none" style={{ marginLeft: 2 }}>
                                <path d="M1 1l3 3 3-3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            </div>
                            <input
                              className={lk.otPropNameInput}
                              value={prop.name}
                              onChange={e => {
                                setNewOtProperties(prev => prev.map(p => p.id === prop.id ? { ...p, name: e.target.value } : p));
                              }}
                              placeholder="Property name"
                              spellCheck={false}
                            />
                            {/* Badges for PK property */}
                            {prop.id === newOtPkProp && (
                              <span className={lk.otPropBadge} style={{ background: 'rgba(45, 114, 210, 0.08)', color: '#2d72d2' }}>Primary key</span>
                            )}
                            {prop.id === newOtTitleProp && (
                              <span className={lk.otPropBadge} style={{ background: 'rgba(45, 114, 210, 0.08)', color: '#2d72d2' }}>Title</span>
                            )}
                          </div>

                          {/* Remove button for custom props */}
                          {!['pk', 'fk_left', 'fk_right'].includes(prop.id) && (
                            <button
                              className={lk.otPropRemoveBtn}
                              onClick={() => setNewOtProperties(prev => prev.filter(p => p.id !== prop.id))}
                              title="Remove property"
                            >
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                              </svg>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Role selectors: PK, Title, FK links — using SearchableSelect with data type icons */}
                  <div className={lk.otRoleSelectors}>
                    <div className={lk.otRoleSelectorRow}>
                      <div className={lk.otRoleSelectorField}>
                        <span className={lk.otRoleSelectorLabel}>
                          Primary key
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 3 }}>
                            <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
                          </svg>
                        </span>
                        <SearchableSelect<{ id: string; name: string; dataType: string; source: string }>
                          items={newOtProperties}
                          value={newOtPkProp}
                          onChange={setNewOtPkProp}
                          getKey={p => p.id}
                          placeholder="Select a property"
                          searchPlaceholder="Select a property"
                          renderTriggerValue={p => (<>
                            <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 14)}</span>
                            <span className={lk.ddTriggerName}>{p.name || '(unnamed)'}</span>
                          </>)}
                          renderItem={(p, _sel) => (<>
                            <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 14)}</span>
                            <span className={lk.ddItemName}>{p.name || '(unnamed)'}</span>
                          </>)}
                          renderDetail={p => (<>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 16)}</span>
                              <div className={lk.ddDetailFkName}>{p.name || '(unnamed)'}</div>
                            </div>
                            <div className={lk.ddDetailFkField}>
                              <div className={lk.ddDetailFkFieldLabel}>Type</div>
                              <div className={lk.ddDetailFkFieldValue}>{p.dataType}</div>
                            </div>
                          </>)}
                          filterFn={(p, q) => (p.name || '').toLowerCase().includes(q)}
                        />
                      </div>
                      <div className={lk.otRoleSelectorField}>
                        <span className={lk.otRoleSelectorLabel}>
                          Title
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 3 }}>
                            <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
                          </svg>
                        </span>
                        <SearchableSelect<{ id: string; name: string; dataType: string; source: string }>
                          items={newOtProperties}
                          value={newOtTitleProp}
                          onChange={setNewOtTitleProp}
                          getKey={p => p.id}
                          placeholder="Select a property"
                          searchPlaceholder="Select a property"
                          renderTriggerValue={p => (<>
                            <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 14)}</span>
                            <span className={lk.ddTriggerName}>{p.name || '(unnamed)'}</span>
                          </>)}
                          renderItem={(p, _sel) => (<>
                            <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 14)}</span>
                            <span className={lk.ddItemName}>{p.name || '(unnamed)'}</span>
                          </>)}
                          renderDetail={p => (<>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 16)}</span>
                              <div className={lk.ddDetailFkName}>{p.name || '(unnamed)'}</div>
                            </div>
                            <div className={lk.ddDetailFkField}>
                              <div className={lk.ddDetailFkFieldLabel}>Type</div>
                              <div className={lk.ddDetailFkFieldValue}>{p.dataType}</div>
                            </div>
                          </>)}
                          filterFn={(p, q) => (p.name || '').toLowerCase().includes(q)}
                        />
                      </div>
                    </div>

                    <div className={lk.otRoleSelectorRow}>
                      <div className={lk.otRoleSelectorField}>
                        <span className={lk.otRoleSelectorLabel}>
                          Foreign key link to {renderIconByName(sourceObjectType.icon || 'cube', 12, srcColor)} {sourceObjectType.name}
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 3 }}>
                            <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
                          </svg>
                        </span>
                        <SearchableSelect<{ id: string; name: string; dataType: string; source: string }>
                          items={newOtProperties}
                          value={newOtFkLeftProp}
                          onChange={setNewOtFkLeftProp}
                          getKey={p => p.id}
                          placeholder="Select a property"
                          searchPlaceholder="Select a property"
                          renderTriggerValue={p => (<>
                            <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 14)}</span>
                            <span className={lk.ddTriggerName}>{p.name || '(unnamed)'}</span>
                          </>)}
                          renderItem={(p, _sel) => (<>
                            <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 14)}</span>
                            <span className={lk.ddItemName}>{p.name || '(unnamed)'}</span>
                          </>)}
                          renderDetail={p => (<>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 16)}</span>
                              <div className={lk.ddDetailFkName}>{p.name || '(unnamed)'}</div>
                            </div>
                            <div className={lk.ddDetailFkField}>
                              <div className={lk.ddDetailFkFieldLabel}>Type</div>
                              <div className={lk.ddDetailFkFieldValue}>{p.dataType}</div>
                            </div>
                          </>)}
                          filterFn={(p, q) => (p.name || '').toLowerCase().includes(q)}
                        />
                      </div>
                      <div className={lk.otRoleSelectorField}>
                        <span className={lk.otRoleSelectorLabel}>
                          Foreign key link to {selectedTarget && renderIconByName(selectedTarget.icon, 12, tgtColor)} {selectedTarget?.name || 'Target'}
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 3 }}>
                            <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
                          </svg>
                        </span>
                        <SearchableSelect<{ id: string; name: string; dataType: string; source: string }>
                          items={newOtProperties}
                          value={newOtFkRightProp}
                          onChange={setNewOtFkRightProp}
                          getKey={p => p.id}
                          placeholder="Select a property"
                          searchPlaceholder="Select a property"
                          renderTriggerValue={p => (<>
                            <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 14)}</span>
                            <span className={lk.ddTriggerName}>{p.name || '(unnamed)'}</span>
                          </>)}
                          renderItem={(p, _sel) => (<>
                            <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 14)}</span>
                            <span className={lk.ddItemName}>{p.name || '(unnamed)'}</span>
                          </>)}
                          renderDetail={p => (<>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span className={lk.ddItemTypeIcon}>{renderDataTypeIcon(p.dataType, 16)}</span>
                              <div className={lk.ddDetailFkName}>{p.name || '(unnamed)'}</div>
                            </div>
                            <div className={lk.ddDetailFkField}>
                              <div className={lk.ddDetailFkFieldLabel}>Type</div>
                              <div className={lk.ddDetailFkFieldValue}>{p.dataType}</div>
                            </div>
                          </>)}
                          filterFn={(p, q) => (p.name || '').toLowerCase().includes(q)}
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* ── Step: Names ── */}
              {step === 'names' && (
                <>
                  <div className={wiz.wizStepLabel}>STEP {steps.findIndex(s => s.id === 'names') + 1}</div>
                  <h2 className={wiz.wizStepTitle}>Link type names</h2>

                  {/* ── Forward link card: Source → Target ── */}
                  <div className={lk.linkHeader}>
                    {renderIconByName(sourceObjectType.icon || 'cube', 14, srcColor)}
                    <span className={lk.linkHeaderName}>{sourceObjectType.name}</span>
                    <span className={lk.linkHeaderArrow}>&rarr;</span>
                    {selectedTarget && renderIconByName(selectedTarget.icon, 14, tgtColor)}
                    <span className={lk.linkHeaderName}>{selectedTarget?.name}</span>
                  </div>
                  <div className={lk.linkCard}>
                    {/* Sentence: Each [Source] has [one ▼] [Target] */}
                    <div className={lk.linkSentence}>
                      <span className={lk.linkSentenceText}>Each</span>
                      <span className={lk.linkChip} style={{ borderColor: srcColor }}>
                        {renderIconByName(sourceObjectType.icon || 'cube', 14, srcColor)}
                        {sourceObjectType.name}
                      </span>
                      <span className={lk.linkSentenceText}>has</span>
                      <select
                        className={`${lk.linkCardinalitySelect} ${relType === 'fk' || relType === 'backing_object' ? lk.linkCardinalityLocked : ''}`}
                        value={fwdCardinality}
                        onChange={e => setFwdCardinality(e.target.value as 'one' | 'many')}
                        disabled={relType === 'fk' || relType === 'backing_object'}
                        title={relType === 'fk' ? 'Foreign key always resolves to one target. Use a join table for many-to-many.'
                          : relType === 'backing_object' ? 'Backing object type links are always many-to-many.'
                          : 'Select the cardinality for this direction'}
                      >
                        <option value="one">one</option>
                        <option value="many">many</option>
                      </select>
                      <span className={lk.linkChip} style={{ borderColor: tgtColor }}>
                        {selectedTarget && renderIconByName(selectedTarget.icon, 14, tgtColor)}
                        {fwdCardinality === 'many' ? pluralize(selectedTarget?.name || '') : selectedTarget?.name}
                      </span>
                    </div>

                    {/* Name */}
                    <div className={lk.linkFieldRow}>
                      <span className={lk.linkFieldLabel}>Name</span>
                      <div className={lk.linkFieldInputWrap}>
                        <input
                          className={lk.linkFieldInput}
                          value={fwdName}
                          onChange={e => setFwdName(e.target.value)}
                          placeholder={`e.g. has ${(selectedTarget?.name || 'target').toLowerCase()}, belongs to…`}
                          spellCheck={false}
                        />
                        <button className={lk.linkFieldClear} onClick={() => setFwdName('')} tabIndex={-1}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                            <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                          </svg>
                        </button>
                      </div>
                    </div>

                    {/* API Name */}
                    <div className={lk.linkFieldRow}>
                      <span className={lk.linkFieldLabel}>API Name</span>
                      <ApiNameValidatedInput
                        value={fwdApiName.includes('.') ? fwdApiName.split('.').slice(1).join('.') : fwdApiName}
                        onChange={v => {
                          const prefix = sourceObjectType.name.replace(/[\[\]\s]+/g, '').replace(/^./, c => c.toLowerCase());
                          setFwdApiName(`${prefix}.${v}`);
                        }}
                        prefix={`${sourceObjectType.name.replace(/[\[\]\s]+/g, '').replace(/^./, c => c.toLowerCase())}.`}
                        suffix={fwdCardinality === 'many' ? '.all()' : '.get()'}
                        otherApiName={revApiName.includes('.') ? revApiName.split('.').slice(1).join('.') : revApiName}
                        cardinality={fwdCardinality}
                        existingNames={existingApiNames}
                      />
                    </div>
                  </div>

                  {/* ── Reverse link card: Target → Source ── */}
                  <div className={lk.linkHeader} style={{ marginTop: 20 }}>
                    {selectedTarget && renderIconByName(selectedTarget.icon, 14, tgtColor)}
                    <span className={lk.linkHeaderName}>{selectedTarget?.name}</span>
                    <span className={lk.linkHeaderArrow}>&rarr;</span>
                    {renderIconByName(sourceObjectType.icon || 'cube', 14, srcColor)}
                    <span className={lk.linkHeaderName}>{sourceObjectType.name}</span>
                  </div>
                  <div className={lk.linkCard}>
                    {/* Sentence: Each [Target] has [many ▼] [Sources] */}
                    <div className={lk.linkSentence}>
                      <span className={lk.linkSentenceText}>Each</span>
                      <span className={lk.linkChip} style={{ borderColor: tgtColor }}>
                        {selectedTarget && renderIconByName(selectedTarget.icon, 14, tgtColor)}
                        {selectedTarget?.name}
                      </span>
                      <span className={lk.linkSentenceText}>has</span>
                      <select
                        className={`${lk.linkCardinalitySelect} ${relType === 'backing_object' ? lk.linkCardinalityLocked : ''}`}
                        value={revCardinality}
                        onChange={e => setRevCardinality(e.target.value as 'one' | 'many')}
                        disabled={relType === 'backing_object'}
                        title={relType === 'fk' && fkAnalysis
                          ? `Analyzed ${fkAnalysis.totalRows} rows: ${fkAnalysis.distinctValues} distinct FK values → ${fkAnalysis.suggested === 'one' ? 'unique (1:1)' : 'not unique (1:many)'}`
                          : relType === 'backing_object' ? 'Backing object type links are always many-to-many.'
                          : relType === 'join_table' ? 'Join table links are typically many-to-many' : undefined}
                      >
                        <option value="one">one</option>
                        <option value="many">many</option>
                      </select>
                      <span className={lk.linkChip} style={{ borderColor: srcColor }}>
                        {renderIconByName(sourceObjectType.icon || 'cube', 14, srcColor)}
                        {revCardinality === 'many' ? pluralize(sourceObjectType.name) : sourceObjectType.name}
                      </span>
                    </div>

                    {/* Name */}
                    <div className={lk.linkFieldRow}>
                      <span className={lk.linkFieldLabel}>Name</span>
                      <div className={lk.linkFieldInputWrap}>
                        <input
                          className={lk.linkFieldInput}
                          value={revName}
                          onChange={e => setRevName(e.target.value)}
                          placeholder={`e.g. is ${sourceObjectType.name.toLowerCase()} of, owned by…`}
                          spellCheck={false}
                        />
                        <button className={lk.linkFieldClear} onClick={() => setRevName('')} tabIndex={-1}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                            <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                          </svg>
                        </button>
                      </div>
                    </div>

                    {/* API Name */}
                    <div className={lk.linkFieldRow}>
                      <span className={lk.linkFieldLabel}>API Name</span>
                      <ApiNameValidatedInput
                        value={revApiName.includes('.') ? revApiName.split('.').slice(1).join('.') : revApiName}
                        onChange={v => {
                          const prefix = selectedTarget ? selectedTarget.name.replace(/[\[\]\s]+/g, '').replace(/^./, c => c.toLowerCase()) : '';
                          setRevApiName(`${prefix}.${v}`);
                        }}
                        prefix={selectedTarget ? `${selectedTarget.name.replace(/[\[\]\s]+/g, '').replace(/^./, c => c.toLowerCase())}.` : ''}
                        suffix={revCardinality === 'many' ? '.all()' : '.get()'}
                        otherApiName={fwdApiName.includes('.') ? fwdApiName.split('.').slice(1).join('.') : fwdApiName}
                        cardinality={revCardinality}
                        existingNames={existingTargetApiNames}
                      />
                    </div>
                  </div>
                </>
              )}

              {/* ── Step: Save location ── */}
              {step === 'location' && (
                <>
                  <div className={wiz.wizStepLabel}>STEP {steps.findIndex(s => s.id === 'location') + 1}</div>
                  <h2 className={wiz.wizStepTitle}>Save location</h2>
                  <p className={lk.relDesc}>
                    Select a location to save this link type to
                  </p>

                  <div className={lk.saveLocationPicker}>
                    <div className={lk.saveLocationRow}>
                      <div className={lk.saveLocationPreview}>
                        <span className={lk.saveLocationFolderIcon}>
                          {renderIconByName('folder-open', 16, '#E8A838')}
                        </span>
                        <span className={lk.saveLocationPath}>
                          {saveProjectId ? saveFolderPath || saveProjectName : 'No location selected'}
                        </span>
                      </div>
                      <button
                        className={lk.saveLocationBrowseBtn}
                        onClick={() => setShowLocationPicker(true)}
                      >
                        Browse
                      </button>
                    </div>
                  </div>

                </>
              )}

              {/* ── Step: Summary (backing+new only) ── */}
              {step === 'summary' && (
                <>
                  <div className={wiz.wizStepLabel}>STEP {steps.findIndex(s => s.id === 'summary') + 1}</div>
                  <h2 className={wiz.wizStepTitle}>Summary</h2>
                  <p className={lk.resDesc}>
                    Review your configuration before creating the link type.
                  </p>

                  <div className={lk.summaryCard}>
                    <div className={lk.summaryRow}>
                      <span className={lk.summaryLabel}>New object type</span>
                      <span className={lk.summaryValue}>
                        {renderIconByName(newOtIcon, 14, newOtColor)}
                        {newOtName || '(unnamed)'}
                      </span>
                    </div>
                    <div className={lk.summaryRow}>
                      <span className={lk.summaryLabel}>Properties</span>
                      <span className={lk.summaryValue}>{newOtProperties.length} properties</span>
                    </div>
                    <div className={lk.summaryRow}>
                      <span className={lk.summaryLabel}>Link</span>
                      <span className={lk.summaryValue}>
                        {renderIconByName(sourceObjectType.icon || 'cube', 14, srcColor)}
                        {sourceObjectType.name}
                        <span style={{ margin: '0 6px', color: 'var(--ws-text-tertiary)' }}>&harr;</span>
                        {selectedTarget && renderIconByName(selectedTarget.icon, 14, tgtColor)}
                        {selectedTarget?.name}
                      </span>
                    </div>
                    <div className={lk.summaryRow}>
                      <span className={lk.summaryLabel}>Forward</span>
                      <span className={lk.summaryValue}>{fwdName} ({fwdCardinality})</span>
                    </div>
                    <div className={lk.summaryRow}>
                      <span className={lk.summaryLabel}>Reverse</span>
                      <span className={lk.summaryValue}>{revName} ({revCardinality})</span>
                    </div>
                    <div className={lk.summaryRow}>
                      <span className={lk.summaryLabel}>Save location</span>
                      <span className={lk.summaryValue}>{saveFolderPath || saveProjectName || '—'}</span>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Footer */}
            <div className={wiz.wizFooter}>
              {/* Type mismatch warning */}
              {step === 'resources' && !typesCompatible && (
                <span className={lk.footerWarning}>
                  Base type of the foreign key and primary key should match
                </span>
              )}
              {stepIdx > 0 && <button className={wiz.wizFooterBtn} onClick={handleBack}>Back</button>}
              <button
                className={`${wiz.wizFooterBtn} ${stepIdx === steps.length - 1 ? wiz.wizFooterBtnCreate : wiz.wizFooterBtnPrimary}`}
                onClick={handleNext}
                disabled={!canNext() || saving}
              >
                {saving ? <ButtonSpinner /> : (stepIdx === steps.length - 1 ? 'Create' : 'Next')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )}
  {showLocationPicker && createPortal(
    <ProjectLocationPicker
      userId={userId}
      onSelect={handleLocationSelect}
      onClose={() => setShowLocationPicker(false)}
      title="Select save location"
    />,
    document.body
  )}
  </>);
}
