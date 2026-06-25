// components/workspace/tabs/modelmanager/objecttype/PropertySidebar.tsx
// Right sidebar for editing a single property's metadata.
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import CreateSharedPropertyWizard, { type SharedPropertyConfig } from '../CreateSharedPropertyWizard';
import styles from './objecttype.module.css';
import type { PropertyData } from './ObjectTypeView';
import { renderDataTypeIcon, renderIconByName, getOntologyTypes, getCompatGroup } from './IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { PkBadge, TitleBadge, RoleTooltip, formatTypeLabel } from './PropertyRoleBadges';
import { ObjectTypeStatusIcon } from './objectTypeStatus';
import { useObjectTypeStatus } from '../../../shared/useObjectTypeStatus';
import DeprecationBadge from './schema-resolution/DeprecationBadge';
import ResolutionPanel from './schema-resolution/ResolutionPanel';
import type { RebindDatasetMeta } from './schema-resolution/useRebindCandidates';
import PropertyTimelineSection, { type PropertyTimelineSectionHandle } from './schema-resolution/PropertyTimelineSection';

// Types that CANNOT be used as primary key
// PK eligibility = simple scalar compat groups. Derived via getCompatGroup
// (alias-safe) so it never drifts from the catalog as advanced types
// (Vector, Geoshape, Map, GeoPoint, …) are added — they fall outside the
// scalar groups and are blocked automatically.
const PK_ELIGIBLE_COMPAT_GROUPS = new Set(['string', 'numeric', 'decimal', 'boolean', 'date', 'timestamp']);
const isPkDisallowedType = (type: string) => !PK_ELIGIBLE_COMPAT_GROUPS.has(getCompatGroup(type));

interface LinkedDataset {
  id: string;
  dataset_id: string;
  role: string;
  key_column: string | null;
  dataset_name: string | null;
  source_service: string | null;
}

interface Props {
  property: PropertyData;
  properties?: PropertyData[];
  objectTypeId: string;
  userId: string;
  primaryKeyColumn?: string;
  titleColumn?: string;
  onClose: () => void;
  onUpdated: () => void;
  onDeleted: () => void;
}

export default function PropertySidebar({
  property, properties = [], objectTypeId, userId, primaryKeyColumn, titleColumn,
  onClose, onUpdated, onDeleted,
}: Props) {
  const ws = useWorkspace();
  const statusOf = useObjectTypeStatus();
  const [name, setName] = useState(property.display_name);
  const [description, setDescription] = useState(property.description || '');
  const [dataType, setDataType] = useState(property.data_type);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [typeDropdownOpen, setTypeDropdownOpen] = useState(false);

  // ── Shared property section ──
  const [sharedProps, setSharedProps] = useState<{ id: string; name: string; metadata: any }[]>([]);
  const [assignedId, setAssignedId] = useState<string | null>((property as any).shared_property_id || null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignTip, setAssignTip] = useState<{ top: number; left: number } | null>(null);
  const [showConvertWizard, setShowConvertWizard] = useState(false);

  // ── PK / Title change modal state ──
  const [showPKModal, setShowPKModal] = useState(false);
  const [linkedDatasets, setLinkedDatasets] = useState<LinkedDataset[]>([]);
  const [dsKeySelections, setDsKeySelections] = useState<Record<string, string>>({}); // datasetId → selected column
  const [dsColumns, setDsColumns] = useState<Record<string, { name: string; type: string; nullable: boolean; sampleValues: any[] }[]>>({});
  const [dsColumnsLoading, setDsColumnsLoading] = useState<Set<string>>(new Set());
  const [pkConfirming, setPkConfirming] = useState(false);
  const [activePickerDs, setActivePickerDs] = useState<string | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerHovered, setPickerHovered] = useState('');
  const [pickerPos, setPickerPos] = useState({ top: 0, left: 0, width: 0 });
  const [tooltipInfo, setTooltipInfo] = useState<{ text: string; top: number; left: number } | null>(null);
  const pickerTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Open a dataset's column picker, anchored to trigger button
  const openPicker = useCallback((dsId: string) => {
    const btn = pickerTriggerRefs.current[dsId];
    if (btn) {
      const r = btn.getBoundingClientRect();
      setPickerPos({ top: r.bottom + 4, left: r.left, width: Math.max(r.width, 440) });
    }
    setActivePickerDs(dsId);
    setPickerSearch('');
    setPickerHovered('');
    setTooltipInfo(null);
  }, []);

  // Set of column names already backing a property (for "already in use" warnings)
  const mappedColumnNames = useMemo(() => {
    const set = new Set<string>();
    for (const p of properties) {
      if (p.column_name) set.add(p.column_name);
    }
    return set;
  }, [properties]);

  // Derived from object type columns — PK and title are NOT mutually exclusive
  const isPK = primaryKeyColumn === property.column_name;
  const isTitle = titleColumn === property.column_name;
  const isSearchable = property.searchable;

  // Load linked datasets once
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/model?objectTypeId=${objectTypeId}`);
        if (!res.ok) return;
        const data = await res.json();
        setLinkedDatasets(data.datasets || []);
      } catch {}
    })();
  }, [objectTypeId, userId]);

  // Load shared properties for the Assign dropdown
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/projects?scope=files_by_type&type=shared_property');
        if (!res.ok) return;
        const data = await res.json();
        setSharedProps(data.files || []);
      } catch {}
    })();
  }, []);

  // Reset text fields when switching property
  useEffect(() => {
    setName(property.display_name);
    setDescription(property.description || '');
    setDataType(property.data_type);
    setAssignedId((property as any).shared_property_id || null);
    setConfirmDelete(false);
    setTypeDropdownOpen(false);
    setShowPKModal(false);
  }, [property.id, property.display_name, property.data_type, (property as any).shared_property_id]);

  // Activity timeline ref — lets the ResolutionPanel "Show activity"
  // button expand the collapsed section without lifting state up.
  const timelineRef = useRef<PropertyTimelineSectionHandle | null>(null);

  // Distilled view of linkedDatasets for ResolutionPanel — keeps the
  // schema-resolution module decoupled from this file's full schema
  // shape (only datasetId + datasetName matter for candidate fetch).
  const resolutionDatasets: RebindDatasetMeta[] = useMemo(
    () =>
      linkedDatasets
        .filter((d) => !!d.dataset_id)
        .map((d) => ({
          datasetId: d.dataset_id,
          datasetName: d.dataset_name ?? null,
        })),
    [linkedDatasets],
  );

  const hasTextChanges = name !== property.display_name || dataType !== property.data_type || description !== (property.description || '');

  // ── PK validation ──
  const pkTypeBlocked = isPkDisallowedType(property.data_type);
  const pkCompatGroup = useMemo(() => getCompatGroup(property.data_type), [property.data_type]);

  // Inline update — fires API call without triggering full reload
  const updateProperty = useCallback(async (updates: Record<string, any>, otUpdates?: Record<string, any>) => {
    try {
      if (Object.keys(updates).length > 0) {
        await fetch('/api/model', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, id: property.id, resource: 'property', updates }),
        });
      }
      if (otUpdates) {
        await fetch('/api/model', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, id: objectTypeId, updates: otUpdates }),
        });
      }
      onUpdated();
    } catch (err) {
      console.error('[PropertySidebar] Update error:', err);
    }
  }, [property.id, objectTypeId, userId, onUpdated]);

  // ── PK toggle: only updates object_type.primary_key_column ──
  const handlePKToggle = useCallback(() => {
    if (isPK) {
      // Turning OFF
      updateProperty({}, { primary_key_column: null });
      return;
    }
    if (pkTypeBlocked) return;

    if (linkedDatasets.length > 1) {
      // Multiple datasets — need column mapping
      setDsKeySelections({});
      setDsColumns({});
      setShowPKModal(true);
      for (const ds of linkedDatasets) {
        setDsColumnsLoading(prev => new Set(prev).add(ds.dataset_id));
        fetch(`/api/model/schema?datasetId=${ds.dataset_id}`)
          .then(r => r.ok ? r.json() : null)
          .then(data => {
            if (data?.columns) {
              setDsColumns(prev => ({ ...prev, [ds.dataset_id]: data.columns }));
            }
          })
          .finally(() => {
            setDsColumnsLoading(prev => { const n = new Set(prev); n.delete(ds.dataset_id); return n; });
          });
      }
    } else {
      // Single or no dataset — apply directly
      updateProperty({}, { primary_key_column: property.column_name });
    }
  }, [isPK, pkTypeBlocked, linkedDatasets, userId, property.column_name, updateProperty]);

  // ── Title toggle: only updates object_type.title_column ──
  const handleTitleToggle = useCallback(() => {
    updateProperty({}, { title_column: isTitle ? null : property.column_name });
  }, [isTitle, property.column_name, updateProperty]);

  // ── Confirm PK/Title modal ──
  const handlePKModalConfirm = useCallback(async () => {
    // Check all datasets have a selection
    const allMapped = linkedDatasets.every(ds => dsKeySelections[ds.dataset_id]);
    if (!allMapped) return;

    setPkConfirming(true);
    try {
      // 1. Set primary_key_column on the object type
      await updateProperty({}, { primary_key_column: property.column_name });

      // 2. Update key_column on each dataset mapping
      for (const ds of linkedDatasets) {
        const selectedCol = dsKeySelections[ds.dataset_id];
        if (selectedCol) {
          await fetch('/api/model', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId,
              id: objectTypeId,
              resource: 'datasets',
              datasetId: ds.dataset_id,
              keyColumn: selectedCol,
            }),
          });
        }
      }
      setShowPKModal(false);
    } catch (err) {
      console.error('[PropertySidebar] PK modal confirm error:', err);
    } finally {
      setPkConfirming(false);
    }
  }, [linkedDatasets, dsKeySelections, property.column_name, objectTypeId, userId, updateProperty]);

  const toggleSearchable = useCallback(() => {
    updateProperty({ searchable: !isSearchable });
  }, [isSearchable, updateProperty]);

  // Save text/type changes
  const saveTextChanges = useCallback(async () => {
    setSaving(true);
    try {
      await updateProperty({
        display_name: name.trim() || property.display_name,
        description: description.trim(),
        data_type: dataType,
      });
    } finally {
      setSaving(false);
    }
  }, [name, description, dataType, property.display_name, updateProperty]);

  const handleDelete = useCallback(async () => {
    setDeleting(true);
    try {
      await fetch('/api/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, id: property.id, resource: 'property', action: 'delete',
        }),
      });
      onDeleted();
    } catch (err) {
      console.error('[PropertySidebar] Delete error:', err);
    } finally {
      setDeleting(false);
    }
  }, [property.id, userId, onDeleted]);

  // ── Assign an existing shared property: it replaces the parent property's
  //    display name + base type (the backing column stays the same). ──
  const handleAssign = useCallback(async (shared: { id: string; name: string; metadata: any }) => {
    const baseType = shared.metadata?.base_type || dataType || 'String';
    setAssignedId(shared.id);
    setAssignOpen(false);
    setName(shared.name);
    setDataType(baseType);
    await updateProperty({ display_name: shared.name, data_type: baseType, shared_property_id: shared.id });
  }, [dataType, updateProperty]);

  const handleUnassign = useCallback(async () => {
    setAssignedId(null);
    setAssignOpen(false);
    await updateProperty({ shared_property_id: null });
  }, [updateProperty]);

  // Convert: the wizard collected the config — create the shared property
  // artifact at the chosen location, then link this property to it.
  const handleConvertComplete = useCallback(async (config: SharedPropertyConfig) => {
    setShowConvertWizard(false);
    if (!config.saveLocation) return;
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: config.saveLocation.projectId,
          parentId: config.saveLocation.folderId,
          name: config.metadata.name,
          fileType: 'shared_property',
          metadata: {
            description: config.metadata.description,
            aliases: config.metadata.aliases,
            api_name: config.metadata.apiName,
            base_type: config.configuration.baseType,
            allow_multiple: config.configuration.allowMultiple,
            value_type: null,
            visibility: config.configuration.visibility,
            require_values: config.configuration.requireValues,
          },
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.file) {
          const created = { id: data.file.id, name: data.file.name, metadata: data.file.metadata };
          setSharedProps(prev => [created, ...prev]);
          await handleAssign(created);
        }
      }
    } catch (err) {
      console.error('[PropertySidebar] Convert error:', err);
    }
  }, [userId, handleAssign]);

  const assignedName = sharedProps.find(s => s.id === assignedId)?.name || name;
  const isLinked = !!assignedId;

  const handleViewShared = useCallback(() => {
    if (!assignedId) return;
    (ws as any)?.navigateTo?.({ type: 'model', label: 'Model', deepState: { sharedPropertyId: assignedId } });
  }, [assignedId, ws]);

  return (
    <div className={styles.propSidebar}>
      {/* Header */}
      <div className={styles.propSidebarHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
          <RoleTooltip label={formatTypeLabel(dataType)}>
            <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
              {renderDataTypeIcon(dataType, 18)}
            </span>
          </RoleTooltip>
          {isLinked && (
            <RoleTooltip label="Shared property">
              <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderIconByName('globe-network', 16, '#9179f2')}</span>
            </RoleTooltip>
          )}
          <span className={styles.propSidebarTitle}>{name || property.column_name}</span>
          <ObjectTypeStatusIcon status={statusOf(objectTypeId)} size={13} />
          {isPK    && <PkBadge />}
          {isTitle && <TitleBadge />}
          {property.deprecated_at && <DeprecationBadge property={property} variant="compact" />}
        </div>
        {!confirmDelete ? (
          <button className={styles.propSidebarDeleteBtn} onClick={() => setConfirmDelete(true)} title="Delete property">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#cf222e" strokeWidth="2" strokeLinecap="round">
              <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
            </svg>
          </button>
        ) : (
          <div style={{ display: 'flex', gap: 4 }}>
            <button onClick={handleDelete} disabled={deleting} style={{ fontSize: 11, padding: '3px 8px', background: '#cf222e', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }}>
              {deleting ? '...' : 'Delete'}
            </button>
            <button onClick={() => setConfirmDelete(false)} style={{ fontSize: 11, padding: '3px 8px', background: 'var(--ws-bg-hover)', border: '1px solid var(--ws-border)', borderRadius: 4, cursor: 'pointer', fontFamily: 'inherit' }}>
              Cancel
            </button>
          </div>
        )}
        <button className={styles.propSidebarCloseBtn} onClick={onClose}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* Body */}
      <div className={styles.propSidebarBody}>
        {/* ── Linked shared property (inherited, read-only) ── */}
        {isLinked && (
          <>
            <div className={styles.propSidebarSectionTitle} style={{ marginTop: 0 }}>Shared property</div>
            <div style={{
              display: 'flex', flexDirection: 'column', gap: 6,
              padding: '12px 14px', marginBottom: 12,
              background: 'rgba(45,114,210,0.06)', border: '1px solid rgba(45,114,210,0.16)', borderRadius: 8,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: '#2d72d2' }}>
                {renderIconByName('globe-network', 15, '#2d72d2')}
                Using shared property
              </div>
              <div style={{ fontSize: 12, color: 'var(--ws-text-secondary, #57606a)', lineHeight: 1.5 }}>
                <em>{assignedName}</em> metadata is inherited from the shared property and can&apos;t be edited.
              </div>
            </div>

            <div style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '10px 12px', marginBottom: 8,
              border: '1px solid var(--ws-border, rgba(0,0,0,0.10))', borderRadius: 8,
            }}>
              <span style={{ display: 'flex', flexShrink: 0 }}>{renderDataTypeIcon(dataType, 14)}</span>
              <span style={{ display: 'flex', flexShrink: 0 }}>{renderIconByName('globe-network', 14, '#9179f2')}</span>
              <span style={{ flex: 1, fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{assignedName}</span>
              <button
                onClick={handleViewShared}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 12px', border: '1px solid rgba(45,114,210,0.4)', borderRadius: 6, background: 'transparent', color: '#2d72d2', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                View
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17L17 7M17 7H8M17 7v9" /></svg>
              </button>
            </div>

            <button
              onClick={handleUnassign}
              style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '9px 12px', border: '1px solid rgba(207,34,46,0.4)', borderRadius: 6, background: 'transparent', color: '#cf222e', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}
            >
              {renderIconByName('link', 15, '#cf222e')}
              Detach
            </button>
            <div style={{ fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)', lineHeight: 1.5, marginTop: 8 }}>
              Detaching a shared property will remove its link and convert it into a regular property. All metadata and configurations will be retained.
            </div>

            <div className={styles.propSidebarDivider} />
          </>
        )}

        {/* Name */}
        <div className={styles.propSidebarField}>
          <label className={styles.propSidebarLabel}>Name</label>
          <input
            className={styles.propSidebarInput}
            value={name}
            onChange={e => setName(e.target.value)}
            disabled={isLinked}
            style={isLinked ? { background: 'var(--ws-bg-subtle, #f3f4f6)', color: 'var(--ws-text-tertiary, #8b949e)', cursor: 'not-allowed' } : undefined}
          />
        </div>

        {/* Description (optional) */}
        <div className={styles.propSidebarField}>
          <label className={styles.propSidebarLabel}>Description</label>
          <textarea
            className={styles.propSidebarInput}
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="Optional description..."
            rows={2}
            disabled={isLinked}
            style={{ resize: 'vertical', minHeight: 36, ...(isLinked ? { background: 'var(--ws-bg-subtle, #f3f4f6)', color: 'var(--ws-text-tertiary, #8b949e)', cursor: 'not-allowed' } : {}) }}
          />
        </div>

        {/* Column (read-only) */}
        <div className={styles.propSidebarField}>
          <label className={styles.propSidebarLabel}>Column</label>
          <div className={styles.propSidebarReadonly}>
            {property.column_name}
          </div>
        </div>

        {/* Base type — custom dropdown with icons */}
        <div className={styles.propSidebarField}>
          <label className={styles.propSidebarLabel}>Base type</label>
          <div style={{ position: 'relative' }}>
            <button
              className={styles.propSidebarTypeBtn}
              onClick={() => { if (!isLinked) setTypeDropdownOpen(v => !v); }}
              type="button"
              disabled={isLinked}
              style={isLinked ? { background: 'var(--ws-bg-subtle, #f3f4f6)', color: 'var(--ws-text-tertiary, #8b949e)', cursor: 'not-allowed' } : undefined}
            >
              <RoleTooltip label={formatTypeLabel(dataType)}>
                <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                  {renderDataTypeIcon(dataType, 14)}
                </span>
              </RoleTooltip>
              <span style={{ flex: 1, textAlign: 'left' }}>{formatTypeLabel(dataType)}</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
                style={{ flexShrink: 0, transition: 'transform 0.15s', transform: typeDropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}>
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>

            {!isLinked && typeDropdownOpen && (
              <>
                {/* Backdrop to close */}
                <div style={{ position: 'fixed', inset: 0, zIndex: 199 }} onClick={() => setTypeDropdownOpen(false)} />
                <div className={styles.propSidebarTypeDropdown}>
                  {(() => {
                    let lastGroup = '';
                    return getOntologyTypes().map(bt => {
                      const showGroup = bt.group !== lastGroup;
                      lastGroup = bt.group;
                      return (
                        <React.Fragment key={bt.value}>
                          {showGroup && (
                            <div className={styles.propSidebarTypeGroup}>{bt.group}</div>
                          )}
                          <button
                            className={`${styles.propSidebarTypeOption} ${bt.value === dataType ? styles.propSidebarTypeOptionActive : ''}`}
                            onClick={() => { setDataType(bt.value); setTypeDropdownOpen(false); }}
                            type="button"
                          >
                            <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                              {renderDataTypeIcon(bt.value, 14)}
                            </span>
                            <span>{bt.label ?? bt.value}</span>
                            {bt.value === dataType && (
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2.5" strokeLinecap="round" style={{ marginLeft: 'auto' }}>
                                <polyline points="20 6 9 17 4 12" />
                              </svg>
                            )}
                          </button>
                        </React.Fragment>
                      );
                    });
                  })()}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Source (read-only) */}
        <div className={styles.propSidebarField}>
          <label className={styles.propSidebarLabel}>Source</label>
          <div className={styles.propSidebarReadonly} style={{ textTransform: 'capitalize' }}>
            {property.source || 'dataset'}
          </div>
        </div>

        {/* Divider */}
        <div className={styles.propSidebarDivider} />

        {/* Phase B resolution panel — only renders when the reconciler
            stamped this property. Shows reason + smart suggestions +
            "Browse all" picker; one-click same-compat rebind, cross-
            compat rebind goes through RebindPicker for impact preview.
            "Show activity" expands the timeline below. */}
        <ResolutionPanel
          property={property}
          siblings={properties}
          backingDatasets={resolutionDatasets}
          onRebound={() => {
            onUpdated();
            timelineRef.current?.reload();
          }}
          onShowActivity={() => timelineRef.current?.expand()}
        />

        {/* Configuration */}
        <div className={styles.propSidebarSectionTitle}>Configuration</div>

        {/* Primary key toggle */}
        <div className={styles.propSidebarToggleRow}>
          <div style={{ flex: 1 }}>
            <div className={styles.propSidebarToggleLabel} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <PkBadge />
              Primary key
            </div>
            {primaryKeyColumn && !isPK && (
              <div className={styles.propSidebarToggleHint} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                Current PK: {renderDataTypeIcon(property.data_type, 12)} {primaryKeyColumn}
              </div>
            )}
            {!isPK && pkTypeBlocked && (
              <div className={styles.propSidebarToggleHint} style={{ color: '#cf222e' }}>
                {formatTypeLabel(property.data_type)} cannot be used as primary key
              </div>
            )}
          </div>
          <button
            className={`${styles.propSidebarToggle} ${isPK ? styles.propSidebarToggleOn : ''}`}
            onClick={handlePKToggle}
            disabled={!isPK && pkTypeBlocked}
            style={!isPK && pkTypeBlocked ? { opacity: 0.35, cursor: 'not-allowed' } : undefined}
          >
            <div className={styles.propSidebarToggleThumb} />
          </button>
        </div>

        {/* Title key toggle */}
        <div className={styles.propSidebarToggleRow}>
          <div style={{ flex: 1 }}>
            <div className={styles.propSidebarToggleLabel} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <TitleBadge />
              Title key
            </div>
            {titleColumn && !isTitle && (
              <div className={styles.propSidebarToggleHint} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                Current: {renderDataTypeIcon(property.data_type, 12)} {titleColumn}
              </div>
            )}
          </div>
          <button
            className={`${styles.propSidebarToggle} ${isTitle ? styles.propSidebarToggleOn : ''}`}
            onClick={handleTitleToggle}
          >
            <div className={styles.propSidebarToggleThumb} />
          </button>
        </div>

        {/* Searchable toggle */}
        <div className={styles.propSidebarToggleRow}>
          <div className={styles.propSidebarToggleLabel}>Searchable</div>
          <button
            className={`${styles.propSidebarToggle} ${isSearchable ? styles.propSidebarToggleOn : ''}`}
            onClick={toggleSearchable}
          >
            <div className={styles.propSidebarToggleThumb} />
          </button>
        </div>

        {/* ── Shared property (assign) — only when not already linked ── */}
        {!isLinked && (<>
        <div className={styles.propSidebarSectionTitle}>Shared property</div>
        <div className={styles.propSidebarField}>
          <label className={styles.propSidebarLabel} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            Assign <span style={{ fontWeight: 400, color: 'var(--ws-text-tertiary, #8b949e)' }}>(optional)</span>
            <span
              title="Assign this property to an existing shared property to reuse its definition across object types."
              style={{ display: 'inline-flex', cursor: 'help', color: 'var(--ws-text-quaternary, #b1bac4)' }}
            >
              {renderIconByName('help', 13, 'currentColor')}
            </span>
          </label>
          <div style={{ position: 'relative' }}>
            <button className={styles.propSidebarTypeBtn} onClick={() => setAssignOpen(v => !v)} type="button">
              {assignedId ? (
                <>
                  <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderDataTypeIcon(sharedProps.find(s => s.id === assignedId)?.metadata?.base_type || dataType || 'String', 14)}</span>
                  <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderIconByName('globe-network', 14, '#9179f2')}</span>
                  <span style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{assignedName || 'Untitled'}</span>
                </>
              ) : (
                <span style={{ flex: 1, textAlign: 'left', color: 'var(--ws-text-tertiary, #8b949e)' }}>Choose shared property</span>
              )}
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
                style={{ flexShrink: 0, transition: 'transform 0.15s', transform: assignOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}>
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
            {assignOpen && (
              <>
                <div style={{ position: 'fixed', inset: 0, zIndex: 199 }} onClick={() => setAssignOpen(false)} />
                <div className={styles.propSidebarTypeDropdown}>
                  {assignedId && (
                    <button className={styles.propSidebarTypeOption} onClick={handleUnassign} type="button">
                      <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>None</span>
                    </button>
                  )}
                  {sharedProps.length === 0 ? (
                    <div style={{ padding: '10px 14px', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>No shared properties yet</div>
                  ) : sharedProps.map(s => {
                    const sBase = s.metadata?.base_type || 'String';
                    const compatible = getCompatGroup(sBase) === getCompatGroup(dataType);
                    return (
                    <button
                      key={s.id}
                      className={`${styles.propSidebarTypeOption} ${s.id === assignedId ? styles.propSidebarTypeOptionActive : ''} ${!compatible ? styles.propSidebarTypeOptionDisabled : ''}`}
                      onClick={() => { if (compatible) handleAssign(s); }}
                      onMouseEnter={!compatible ? (e) => { const r = e.currentTarget.getBoundingClientRect(); setAssignTip({ top: r.bottom + 4, left: r.left + r.width / 2 }); } : undefined}
                      onMouseLeave={!compatible ? () => setAssignTip(null) : undefined}
                      type="button"
                    >
                      <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderDataTypeIcon(sBase, 14)}</span>
                      <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderIconByName('globe-network', 14, '#9179f2')}</span>
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name || 'Untitled'}</span>
                      {s.id === assignedId && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2.5" strokeLinecap="round" style={{ marginLeft: 'auto' }}>
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                    </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowConvertWizard(true)}
          style={{
            width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            padding: '9px 12px', marginTop: 2,
            border: '1px solid rgba(45,114,210,0.4)', borderRadius: 6,
            background: 'var(--ws-bg-elevated, #fff)', color: '#2d72d2',
            fontSize: 13, fontWeight: 500, fontFamily: 'inherit', cursor: 'pointer',
          }}
          title="Create a shared property from this one"
        >
          {renderIconByName('globe-network', 16, '#2d72d2')}
          Convert to a shared property
        </button>
        </>)}

        {/* Phase C — collapsible activity timeline. Lazy-loads on
            first expand. Auto-opens for deprecated properties so the
            user lands on the forensic context immediately. */}
        <PropertyTimelineSection
          ref={timelineRef}
          propertyId={property.id}
          defaultOpen={!!property.deprecated_at}
        />
      </div>

      {/* Footer — save */}
      {hasTextChanges && !isLinked && (
        <div className={styles.propSidebarFooter}>
          <button
            className={styles.propSidebarSaveBtn}
            onClick={saveTextChanges}
            disabled={saving}
          >
            {saving ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      )}

      {/* ── PK / Title mapping modal ── */}
      {/* Convert → Create shared property wizard (prefilled with this property) */}
      {showConvertWizard && (
        <CreateSharedPropertyWizard
          userId={userId}
          initialName={name || property.column_name}
          initialBaseType={dataType}
          onClose={() => setShowConvertWizard(false)}
          onComplete={handleConvertComplete}
        />
      )}

      {showPKModal && (
        <div className={styles.wizOverlay} onClick={() => setShowPKModal(false)}>
          <div className={styles.wizModal} style={{ width: 560, maxHeight: '80vh' }} onClick={e => e.stopPropagation()}>
            {/* Header */}
            <div className={styles.wizHeader}>
              <div>
                <div className={styles.wizTitle}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d9822b" strokeWidth="2" strokeLinecap="round">
                    <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                    <line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" />
                  </svg>
                  Primary key mapping required
                </div>
                <div className={styles.wizSubtitle}>
                  When changing the primary key configuration for an object type using multiple backing datasets, the columns that are used to join those datasets together need to be chosen again.
                </div>
              </div>
              <button className={styles.wizCloseBtn} onClick={() => setShowPKModal(false)}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            {/* Body — dataset list with trigger buttons */}
            <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 2, overflowY: 'auto', flex: 1 }}>
              <div style={{ fontSize: 12, color: 'var(--ws-text-secondary, #57606a)', marginBottom: 8 }}>
                The following datasets require primary key mappings:
              </div>

              {linkedDatasets.map(ds => {
                const cols = dsColumns[ds.dataset_id] || [];
                const isLoading = dsColumnsLoading.has(ds.dataset_id);
                const selectedCol = dsKeySelections[ds.dataset_id] || '';
                const isPickerOpen = activePickerDs === ds.dataset_id;

                return (
                  <div key={ds.dataset_id} style={{
                    display: 'flex', alignItems: 'center', gap: 12,
                    padding: '10px 12px', borderRadius: 6,
                    background: 'var(--ws-bg-subtle, #f6f8fa)', marginBottom: 6,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                      {renderDatasetIcon(14)}
                      <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {ds.dataset_name || ds.dataset_id}
                      </span>
                    </div>
                    <div style={{ width: 210, flexShrink: 0 }}>
                      {isLoading ? (
                        <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>Loading...</span>
                      ) : (
                        <button
                          ref={el => { pickerTriggerRefs.current[ds.dataset_id] = el; }}
                          onClick={() => isPickerOpen ? setActivePickerDs(null) : openPicker(ds.dataset_id)}
                          style={{
                            width: '100%', display: 'flex', alignItems: 'center', gap: 6,
                            padding: '6px 8px', fontSize: 12, fontFamily: 'inherit',
                            border: `1px solid ${isPickerOpen ? '#2d72d2' : 'var(--ws-border, rgba(0,0,0,0.12))'}`,
                            borderRadius: 5,
                            background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #24292f)',
                            cursor: 'pointer', textAlign: 'left',
                            boxShadow: isPickerOpen ? '0 0 0 2px rgba(45,114,210,0.15)' : 'none',
                          }}
                        >
                          {selectedCol ? (
                            <>
                              {renderDataTypeIcon((cols.find(c => c.name === selectedCol)?.type) || 'String', 12)}
                              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selectedCol}</span>
                            </>
                          ) : (
                            <span style={{ flex: 1, color: 'var(--ws-text-tertiary, #8b949e)' }}>Select an option...</span>
                          )}
                          <svg width="10" height="6" viewBox="0 0 10 6" fill="none" style={{ flexShrink: 0, transform: isPickerOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}>
                            <path d="M1 1L5 5L9 1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Impact warning for PK */}
              {(
                <div style={{
                  marginTop: 8, padding: '10px 12px', borderRadius: 6,
                  background: 'rgba(217,130,43,0.08)', border: '1px solid rgba(217,130,43,0.2)',
                  fontSize: 12, lineHeight: 1.5, color: 'var(--ws-text, #24292f)',
                }}>
                  <strong style={{ color: '#d9822b' }}>Impact:</strong> Changing the primary key will invalidate existing object edits and links tied to the previous key values. This action cannot be undone.
                </div>
              )}
            </div>

            {/* Footer */}
            <div style={{
              display: 'flex', justifyContent: 'flex-end', gap: 8,
              padding: '12px 20px', borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
              flexShrink: 0,
            }}>
              <button
                onClick={() => setShowPKModal(false)}
                style={{
                  padding: '7px 16px', fontSize: 13, fontWeight: 500, borderRadius: 6,
                  border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
                  background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #24292f)',
                  cursor: 'pointer', fontFamily: 'inherit',
                }}
              >
                Close
              </button>
              <button
                onClick={handlePKModalConfirm}
                disabled={pkConfirming || !linkedDatasets.every(ds => dsKeySelections[ds.dataset_id])}
                style={{
                  padding: '7px 16px', fontSize: 13, fontWeight: 600, borderRadius: 6,
                  border: 'none',
                  background: linkedDatasets.every(ds => dsKeySelections[ds.dataset_id]) ? '#2d72d2' : '#8b949e',
                  color: '#fff', fontFamily: 'inherit',
                  cursor: linkedDatasets.every(ds => dsKeySelections[ds.dataset_id]) ? 'pointer' : 'not-allowed',
                  opacity: linkedDatasets.every(ds => dsKeySelections[ds.dataset_id]) ? 1 : 0.6,
                }}
              >
                {pkConfirming ? 'Confirming...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Portal: column picker popover ── */}
      {showPKModal && activePickerDs && (() => {
        const ds = linkedDatasets.find(d => d.dataset_id === activePickerDs);
        const cols = dsColumns[activePickerDs] || [];
        const selectedCol = dsKeySelections[activePickerDs] || '';
        const hovered = cols.find(c => c.name === (pickerHovered || selectedCol));
        if (!ds) return null;

        return createPortal(
          <>
            {/* Backdrop */}
            <div style={{ position: 'fixed', inset: 0, zIndex: 9998 }} onClick={() => { setActivePickerDs(null); setTooltipInfo(null); }} />
            {/* Popover */}
            <div className={styles.pkPickerPopover} style={{ top: pickerPos.top, left: pickerPos.left }}>
              {/* Left: list */}
              <div className={styles.pkPickerList}>
                <div className={styles.pkPickerSearch}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="2" strokeLinecap="round">
                    <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                  <input
                    autoFocus
                    className={styles.pkPickerSearchInput}
                    placeholder="Search..."
                    value={pickerSearch}
                    onChange={e => setPickerSearch(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Escape') { setActivePickerDs(null); setTooltipInfo(null); } }}
                  />
                </div>
                <div className={styles.pkPickerItems}>
                  {cols
                    .filter(c => !pickerSearch.trim() || c.name.toLowerCase().includes(pickerSearch.trim().toLowerCase()))
                    .map(col => {
                      const cg = getCompatGroup(col.type);
                      const typeIncompat = cg !== pkCompatGroup && cg !== 'unknown';
                      const complexBlocked = isPkDisallowedType(col.type);
                      const alreadyBacking = mappedColumnNames.has(col.name) && col.name !== property.column_name;
                      const isDisabled = typeIncompat || complexBlocked;
                      const isSelected = col.name === selectedCol;

                      // Build tooltip reason
                      let disabledReason: string | null = null;
                      if (typeIncompat) disabledReason = `Incompatible type: ${formatTypeLabel(col.type)} ≠ ${formatTypeLabel(property.data_type)}`;
                      else if (complexBlocked) disabledReason = `${formatTypeLabel(col.type)} cannot be used as primary key`;
                      else if (alreadyBacking) disabledReason = 'Already backing a property';

                      return (
                        <div
                          key={col.name}
                          className={`${styles.pkPickerItem} ${isSelected ? styles.pkPickerItemSelected : ''} ${isDisabled ? styles.pkPickerItemDisabled : ''}`}
                          onClick={() => { if (!isDisabled) { setDsKeySelections(prev => ({ ...prev, [activePickerDs]: col.name })); setActivePickerDs(null); setTooltipInfo(null); } }}
                          onMouseEnter={(e) => {
                            setPickerHovered(col.name);
                            if (disabledReason) {
                              const rect = e.currentTarget.getBoundingClientRect();
                              setTooltipInfo({ text: disabledReason, top: rect.bottom + 4, left: rect.left + rect.width / 2 });
                            } else {
                              setTooltipInfo(null);
                            }
                          }}
                          onMouseLeave={() => setTooltipInfo(null)}
                        >
                          <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                            {renderDataTypeIcon(col.type, 14)}
                          </span>
                          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {col.name}
                          </span>
                          {isSelected && (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="3" strokeLinecap="round" style={{ flexShrink: 0 }}>
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>

              {/* Right: detail panel */}
              <div className={styles.pkPickerDetail}>
                {hovered ? (
                  <>
                    <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--ws-text, #24292f)', wordBreak: 'break-all' }}>{hovered.name}</div>
                    <div>
                      <div className={styles.pkPickerDetailLabel}>Type</div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 13, color: 'var(--ws-text, #24292f)' }}>
                        {renderDataTypeIcon(hovered.type, 14)}
                        {hovered.type}
                      </div>
                    </div>
                    <div>
                      <div className={styles.pkPickerDetailLabel}>Datasource</div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--ws-text, #24292f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {renderDatasetIcon(13)}
                        {ds.dataset_name || ds.dataset_id}
                      </div>
                    </div>
                    {hovered.sampleValues && hovered.sampleValues.length > 0 && (
                      <div>
                        <div className={styles.pkPickerDetailLabel}>Sample values</div>
                        {hovered.sampleValues.slice(0, 4).map((v: any, i: number) => (
                          <div key={i} style={{ fontSize: 11, fontFamily: "'SF Mono','Menlo','Consolas',monospace", color: 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {v === null ? <em style={{ color: '#8b949e' }}>null</em> : String(v)}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{ color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'center', paddingTop: 40, fontSize: 12 }}>
                    Hover over a column to see details
                  </div>
                )}
              </div>
            </div>
          </>,
          document.body
        );
      })()}

      {/* ── Portal: dark tooltip for disabled items ── */}
      {tooltipInfo && createPortal(
        <div className={styles.pkPickerTooltip} style={{ top: tooltipInfo.top, left: tooltipInfo.left }}>
          <div className={styles.pkPickerTooltipArrow} />
          {tooltipInfo.text}
        </div>,
        document.body
      )}

      {/* ── Portal: dark tooltip for base-type-incompatible shared properties ── */}
      {assignTip && createPortal(
        <div className={styles.pkPickerTooltip} style={{ top: assignTip.top, left: assignTip.left }}>
          <div className={styles.pkPickerTooltipArrow} />
          No valid base type
        </div>,
        document.body
      )}
    </div>
  );
}
