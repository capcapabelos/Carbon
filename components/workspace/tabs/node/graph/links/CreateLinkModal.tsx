// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/graph/links/CreateLinkModal.tsx
//
// Three-step modal for creating links between objects:
//   Step 1: Choose a link type (existing or create new)
//   Step 2: Pick the target object (filtered by link type's target type)
//   Step 3: Confirm — link is created according to the link type's
//           join method (FK, join_table, backing_object)
//
// Used from:
//   - GraphEditor context menu → "Create a Link"
//   - ObjectView "Create a Link" button
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import styles from '../graph.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import CreateLinkTypeWizard from '@/components/workspace/tabs/modelmanager/objecttype/CreateLinkTypeWizard';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface ObjectType {
  id: string;
  name: string;
  color: string;
  icon: string;
  objectCount: number;
}

interface ObjectRecord {
  id: string;
  name: string;
  primary_key: string;
  properties: Record<string, any>;
  object_type_id?: string;
}

interface LinkTypeRecord {
  id: string;
  name: string;
  display_name: string;
  description?: string;
  source_type_id: string;
  target_type_id: string;
  cardinality: string;
  foreign_key_column?: string;
  metadata?: Record<string, any>;
  source_type_name?: string;
  target_type_name?: string;
  source_type_color?: string;
  target_type_color?: string;
  source_type_icon?: string;
  target_type_icon?: string;
}

/** The source node we're linking FROM */
export interface LinkSourceNode {
  objectId: string;
  objectName: string;
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor: string;
  objectTypeIcon?: string;
}

/** Result returned after successful link creation */
export interface CreateLinkResult {
  sourceObjectId: string;
  targetObjectId: string;
  targetObjectName: string;
  targetObjectTypeId: string;
  targetObjectTypeName: string;
  targetObjectTypeColor: string;
  targetObjectTypeIcon: string;
  targetProperties: Record<string, any>;
  relationship: string;
  linkTypeId?: string;
}

interface Props {
  userId: string;
  sourceNode: LinkSourceNode;
  onClose: () => void;
  onLinkCreated: (result: CreateLinkResult) => void;
}

type Step = 'pick_link_type' | 'pick_target' | 'creating_link_type';

/** Resolved direction: which end of the link type is the source object? */
interface ResolvedLinkType {
  linkType: LinkTypeRecord;
  direction: 'forward' | 'reverse'; // forward = source obj is source_type, reverse = source obj is target_type
  targetTypeId: string;
  targetTypeName: string;
  targetTypeColor: string;
  targetTypeIcon: string;
  displayName: string; // the relationship label for this direction
}

const HIDDEN_KEYS = new Set([
  'id', 'object_type_id', 'user_id', 'status', 'confidence',
  'created_at', 'updated_at', 'extraction_id', 'primary_key',
  'source_dataset_ids', 'created_by',
]);

function detectJoinMethod(lt: LinkTypeRecord): 'fk' | 'join_table' | 'backing_object' {
  const meta = lt.metadata;
  if (meta?.join_method === 'backing_object') return 'backing_object';
  if (meta?.join_method === 'join_table') return 'join_table';
  return 'fk';
}

function cardinalityLabel(card: string): string {
  switch (card) {
    case 'one_to_one': return '1 : 1';
    case 'one_to_many': return '1 : N';
    case 'many_to_one': return 'N : 1';
    case 'many_to_many': return 'M : N';
    default: return card;
  }
}

function joinMethodLabel(method: string): string {
  switch (method) {
    case 'fk': return 'Foreign key';
    case 'join_table': return 'Join table';
    case 'backing_object': return 'Backing object';
    default: return method;
  }
}

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function CreateLinkModal({ userId, sourceNode, onClose, onLinkCreated }: Props) {
  const [step, setStep] = useState<Step>('pick_link_type');

  // Step 1: link types
  const [linkTypes, setLinkTypes] = useState<LinkTypeRecord[]>([]);
  const [loadingLinkTypes, setLoadingLinkTypes] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLinkType, setSelectedLinkType] = useState<ResolvedLinkType | null>(null);

  // Step 2: target objects
  const [objects, setObjects] = useState<ObjectRecord[]>([]);
  const [loadingObjects, setLoadingObjects] = useState(false);
  const [objectSearch, setObjectSearch] = useState('');
  const [saving, setSaving] = useState(false);

  // ── Load link types where source object's type is involved ──
  const loadLinkTypes = useCallback(async () => {
    setLoadingLinkTypes(true);
    try {
      const res = await fetch(`/api/model/objects/links/types?userId=${userId}&objectTypeId=${sourceNode.objectTypeId}`);
      if (!res.ok) { setLinkTypes([]); return; }
      const data = await res.json();
      setLinkTypes(data.linkTypes || []);
    } catch {
      setLinkTypes([]);
    } finally {
      setLoadingLinkTypes(false);
    }
  }, [userId, sourceNode.objectTypeId]);

  useEffect(() => { loadLinkTypes(); }, [loadLinkTypes]);

  // ── Resolve link types into directional options ──
  const resolvedLinkTypes = useMemo((): ResolvedLinkType[] => {
    const result: ResolvedLinkType[] = [];
    for (const lt of linkTypes) {
      // Forward: source object's type is the source of the link type
      if (lt.source_type_id === sourceNode.objectTypeId) {
        result.push({
          linkType: lt,
          direction: 'forward',
          targetTypeId: lt.target_type_id,
          targetTypeName: lt.target_type_name || '',
          targetTypeColor: lt.target_type_color || '#6b7280',
          targetTypeIcon: lt.target_type_icon || 'cube',
          displayName: lt.display_name || lt.name,
        });
      }
      // Reverse: source object's type is the target of the link type
      if (lt.target_type_id === sourceNode.objectTypeId) {
        result.push({
          linkType: lt,
          direction: 'reverse',
          targetTypeId: lt.source_type_id,
          targetTypeName: lt.source_type_name || '',
          targetTypeColor: lt.source_type_color || '#6b7280',
          targetTypeIcon: lt.source_type_icon || 'cube',
          displayName: lt.metadata?.reverse_display_name || lt.display_name || lt.name,
        });
      }
    }
    return result;
  }, [linkTypes, sourceNode.objectTypeId]);

  const filteredLinkTypes = useMemo(() => {
    if (!searchQuery.trim()) return resolvedLinkTypes;
    const q = searchQuery.toLowerCase();
    return resolvedLinkTypes.filter(r =>
      r.displayName.toLowerCase().includes(q) ||
      r.targetTypeName.toLowerCase().includes(q)
    );
  }, [resolvedLinkTypes, searchQuery]);

  // ── Load target objects when link type is selected ──
  useEffect(() => {
    if (!selectedLinkType) { setObjects([]); return; }
    setLoadingObjects(true);
    (async () => {
      try {
        const res = await fetch(`/api/model/objects?objectTypeId=${selectedLinkType.targetTypeId}&userId=${userId}&limit=200`);
        if (!res.ok) { setObjects([]); return; }
        const data = await res.json();
        setObjects(data.objects || []);
      } catch { setObjects([]); }
      finally { setLoadingObjects(false); }
    })();
  }, [selectedLinkType, userId]);

  const filteredObjects = useMemo(() => {
    if (!objectSearch.trim()) return objects;
    const q = objectSearch.toLowerCase();
    return objects.filter(o =>
      (o.name || '').toLowerCase().includes(q) ||
      (o.primary_key || '').toLowerCase().includes(q)
    );
  }, [objects, objectSearch]);

  // ── Select a link type → go to step 2 ──
  const handleSelectLinkType = useCallback((resolved: ResolvedLinkType) => {
    setSelectedLinkType(resolved);
    setStep('pick_target');
    setObjectSearch('');
  }, []);

  // ── Create the link ──
  const handleCreateLink = useCallback(async (targetObj: ObjectRecord) => {
    if (!selectedLinkType || saving) return;
    setSaving(true);

    const { linkType, direction } = selectedLinkType;
    const sourceObjectId = direction === 'forward' ? sourceNode.objectId : targetObj.id;
    const targetObjectId = direction === 'forward' ? targetObj.id : sourceNode.objectId;

    try {
      const res = await fetch('/api/model/objects/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          linkTypeId: linkType.id,
          sourceObjectId,
          targetObjectId,
          userId,
          confidence: 1.0,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error === 'Link already exists' ? 'This link already exists' : (err.error || 'Failed to create link'));
        setSaving(false);
        return;
      }

      toast.success(`Linked "${sourceNode.objectName}" → ${selectedLinkType.displayName} → "${targetObj.name || targetObj.primary_key}"`);

      onLinkCreated({
        sourceObjectId: sourceNode.objectId,
        targetObjectId: targetObj.id,
        targetObjectName: targetObj.name || targetObj.primary_key,
        targetObjectTypeId: selectedLinkType.targetTypeId,
        targetObjectTypeName: selectedLinkType.targetTypeName,
        targetObjectTypeColor: selectedLinkType.targetTypeColor,
        targetObjectTypeIcon: selectedLinkType.targetTypeIcon,
        targetProperties: targetObj.properties || {},
        relationship: selectedLinkType.displayName,
        linkTypeId: linkType.id,
      });
    } catch {
      toast.error('Failed to create link');
    } finally {
      setSaving(false);
    }
  }, [selectedLinkType, sourceNode, userId, saving, onLinkCreated]);

  const getPreviewProps = (obj: ObjectRecord): [string, string][] => {
    return Object.entries(obj.properties || {})
      .filter(([k, v]) => v != null && v !== '' && !HIDDEN_KEYS.has(k.toLowerCase()))
      .map(([k, v]): [string, string] => [
        k.replace(/_/g, ' '),
        String(v).length > 40 ? String(v).substring(0, 40) + '…' : String(v),
      ])
      .slice(0, 5);
  };

  // ═══════════════════════════════════════════════════
  // Creating link type inline (wizard overlay)
  // ═══════════════════════════════════════════════════
  if (step === 'creating_link_type') {
    return (
      <CreateLinkTypeWizard
        sourceObjectType={{
          id: sourceNode.objectTypeId,
          name: sourceNode.objectTypeName,
          color: sourceNode.objectTypeColor,
          icon: sourceNode.objectTypeIcon,
        }}
        userId={userId}
        onClose={() => setStep('pick_link_type')}
        onCreated={() => {
          loadLinkTypes();
          setStep('pick_link_type');
        }}
      />
    );
  }

  // ═══════════════════════════════════════════════════
  // STEP 2: Pick target object
  // ═══════════════════════════════════════════════════
  if (step === 'pick_target' && selectedLinkType) {
    return (
      <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className={styles.modal} style={{ maxWidth: 560 }}>
          {/* Header */}
          <div className={styles.modalHeader} style={{ padding: '14px 20px', gap: 10 }}>
            <button
              onClick={() => { setStep('pick_link_type'); setSelectedLinkType(null); setSearchQuery(''); }}
              style={{
                width: 28, height: 28, borderRadius: 6,
                border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-elevated, #fff)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer', flexShrink: 0,
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-secondary, #57606a)" strokeWidth="2" strokeLinecap="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              style={{
                flex: 1, border: 'none', outline: 'none', fontSize: 13, background: 'transparent',
                color: 'var(--ws-text, #1d1d1f)', fontFamily: 'inherit',
              }}
              placeholder={`Search ${selectedLinkType.targetTypeName} objects…`}
              value={objectSearch}
              onChange={e => setObjectSearch(e.target.value)}
              autoFocus
            />
            <button className={styles.modalCloseBtn} onClick={onClose}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </button>
          </div>

          {/* Context banner */}
          <div style={{
            padding: '10px 20px', borderBottom: '1px solid var(--ws-border, #eff1f3)',
            display: 'flex', alignItems: 'center', gap: 8,
            background: 'var(--ws-bg-subtle, #fafbfc)', fontSize: 12,
          }}>
            <div style={{
              width: 22, height: 22, borderRadius: 5,
              background: `${sourceNode.objectTypeColor}14`,
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}>
              {renderIconByName(sourceNode.objectTypeIcon || 'cube', 12, sourceNode.objectTypeColor)}
            </div>
            <span style={{ fontWeight: 600, color: sourceNode.objectTypeColor }}>{sourceNode.objectName}</span>
            <svg width="30" height="10" viewBox="0 0 30 10" fill="none" style={{ flexShrink: 0 }}>
              <path d="M0 5h22" stroke="var(--ws-text-tertiary, #94a3b8)" strokeWidth="1.5" strokeDasharray="3 2" />
              <path d="M20 2l5 3-5 3" fill="var(--ws-text-tertiary, #94a3b8)" />
            </svg>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-accent-amber, #d97706)', fontStyle: 'italic' }}>
              {selectedLinkType.displayName}
            </span>
            <svg width="30" height="10" viewBox="0 0 30 10" fill="none" style={{ flexShrink: 0 }}>
              <path d="M0 5h22" stroke="var(--ws-text-tertiary, #94a3b8)" strokeWidth="1.5" strokeDasharray="3 2" />
              <path d="M20 2l5 3-5 3" fill="var(--ws-text-tertiary, #94a3b8)" />
            </svg>
            <div style={{
              width: 22, height: 22, borderRadius: 5,
              background: `${selectedLinkType.targetTypeColor}14`,
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}>
              {renderIconByName(selectedLinkType.targetTypeIcon || 'cube', 12, selectedLinkType.targetTypeColor)}
            </div>
            <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' }}>
              {selectedLinkType.targetTypeName}
            </span>
          </div>

          {/* Objects list */}
          <div style={{ maxHeight: 420, overflowY: 'auto', padding: '4px 0' }}>
            {loadingObjects ? (
              <div className={styles.loadingCenter}>
                <div className={styles.spinner} /> Loading objects…
              </div>
            ) : filteredObjects.length === 0 ? (
              <div className={styles.loadingCenter} style={{ padding: 40 }}>
                No {selectedLinkType.targetTypeName} objects found
              </div>
            ) : (
              filteredObjects.map(obj => {
                if (obj.id === sourceNode.objectId) return null;
                const preview = getPreviewProps(obj);
                return (
                  <div
                    key={obj.id}
                    className={styles.modalObjectRow}
                    onClick={() => handleCreateLink(obj)}
                    style={{ cursor: saving ? 'wait' : 'pointer' }}
                  >
                    <div className={styles.modalObjectIcon} style={{ background: `${selectedLinkType.targetTypeColor}18` }}>
                      {renderIconByName(selectedLinkType.targetTypeIcon || 'cube', 16, selectedLinkType.targetTypeColor)}
                    </div>
                    <div className={styles.modalObjectInfo}>
                      <div className={styles.modalObjectName}>{obj.name || obj.primary_key}</div>
                      <div className={styles.modalObjectProps}>
                        {preview.map(([k, v]) => (
                          <span key={k}>
                            <span className={styles.modalObjectPropKey}>{k}:</span> {v}
                          </span>
                        ))}
                      </div>
                    </div>
                    <span style={{ flexShrink: 0, marginLeft: 'auto', marginRight: 4 }}>
                      {renderIconByName('link', 14, 'var(--ws-text-tertiary, #94a3b8)')}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className={styles.modalFooter}>
            <div style={{ flex: 1, fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>
              Click an object to create the link
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════
  // STEP 1: Choose link type
  // ═══════════════════════════════════════════════════
  return (
    <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal} style={{ maxWidth: 520, minHeight: 320 }}>
        {/* Header */}
        <div className={styles.modalHeader} style={{ padding: '14px 20px', gap: 10 }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            className={styles.modalSearchInput}
            placeholder="Search link types…"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            autoFocus
          />
          <button className={styles.modalCloseBtn} onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        {/* Context banner */}
        <div style={{
          padding: '10px 20px', borderBottom: '1px solid var(--ws-border, #eff1f3)',
          display: 'flex', alignItems: 'center', gap: 8,
          background: 'var(--ws-bg-subtle, #fafbfc)', fontSize: 12,
        }}>
          <div style={{
            width: 22, height: 22, borderRadius: 5,
            background: `${sourceNode.objectTypeColor}14`,
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}>
            {renderIconByName(sourceNode.objectTypeIcon || 'cube', 12, sourceNode.objectTypeColor)}
          </div>
          <span style={{ fontWeight: 600, color: sourceNode.objectTypeColor }}>{sourceNode.objectName}</span>
          <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>({sourceNode.objectTypeName})</span>
          <span style={{ color: 'var(--ws-text-secondary, #57606a)' }}>→ choose a link type</span>
        </div>

        {/* Link types list */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
          {loadingLinkTypes ? (
            <div className={styles.loadingCenter}>
              <div className={styles.spinner} /> Loading link types…
            </div>
          ) : filteredLinkTypes.length === 0 && !searchQuery.trim() ? (
            <div style={{
              padding: '40px 32px', textAlign: 'center',
              color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 13,
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12,
            }}>
              <svg width="32" height="32" viewBox="0 0 16 16" style={{ fill: 'var(--ws-text-quaternary, #d0d7de)' }}>
                <path d="M11 0C8.24 0 6 2.24 6 5c0 1.02.31 1.96.83 2.75L.29 14.29a1.003 1.003 0 001.42 1.42L3 14.41l1.29 1.29c.18.19.43.3.71.3s.53-.11.71-.29l2-2c.18-.18.29-.43.29-.71s-.11-.53-.29-.71L6.41 11l1.83-1.83c.8.52 1.74.83 2.76.83 2.76 0 5-2.24 5-5s-2.24-5-5-5m0 8c-.23 0-.45-.03-.66-.08-.01 0-.02-.01-.03-.01q-.315-.075-.6-.21a3.01 3.01 0 01-1.62-2c0-.01-.01-.02-.01-.03C8.03 5.45 8 5.23 8 5c0-1.66 1.34-3 3-3s3 1.34 3 3-1.34 3-3 3" fillRule="evenodd" />
              </svg>
              No link types defined for {sourceNode.objectTypeName}.
              <div style={{ fontSize: 12 }}>Create a link type first to define how objects relate.</div>
            </div>
          ) : filteredLinkTypes.length === 0 ? (
            <div className={styles.loadingCenter} style={{ padding: 40 }}>
              No link types match your search
            </div>
          ) : (
            filteredLinkTypes.map((resolved, i) => {
              const { linkType, direction } = resolved;
              const method = detectJoinMethod(linkType);
              return (
                <div
                  key={`${linkType.id}-${direction}`}
                  onClick={() => handleSelectLinkType(resolved)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12,
                    padding: '12px 20px', cursor: 'pointer',
                    borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
                    transition: 'background 0.1s',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.03))')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  {/* Direction indicator */}
                  <div style={{
                    width: 36, height: 36, borderRadius: 8, flexShrink: 0,
                    background: `${resolved.targetTypeColor}10`,
                    border: `1px solid ${resolved.targetTypeColor}25`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    {renderIconByName(resolved.targetTypeIcon || 'cube', 18, resolved.targetTypeColor)}
                  </div>

                  {/* Info */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)' }}>
                      {resolved.displayName}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>{sourceNode.objectTypeName}</span>
                      <svg width="12" height="8" viewBox="0 0 12 8" fill="none">
                        <path d="M0 4h8" stroke="currentColor" strokeWidth="1" />
                        <path d="M7 1.5l3 2.5-3 2.5" fill="currentColor" />
                      </svg>
                      <span>{resolved.targetTypeName}</span>
                    </div>
                  </div>

                  {/* Badges */}
                  <span style={{
                    fontSize: 9, fontWeight: 600, padding: '2px 6px', borderRadius: 3,
                    background: 'var(--ws-bg-subtle, rgba(0,0,0,0.04))',
                    color: 'var(--ws-text-tertiary, #8b949e)',
                    textTransform: 'uppercase', letterSpacing: '0.03em',
                  }}>
                    {cardinalityLabel(linkType.cardinality)}
                  </span>
                  <span style={{
                    fontSize: 9, fontWeight: 600, padding: '2px 6px', borderRadius: 3,
                    background: method === 'fk' ? 'rgba(45,114,210,0.08)' : method === 'join_table' ? 'rgba(35,133,81,0.08)' : 'rgba(191,135,0,0.08)',
                    color: method === 'fk' ? '#2d72d2' : method === 'join_table' ? '#238551' : '#bf8700',
                    textTransform: 'uppercase', letterSpacing: '0.03em',
                  }}>
                    {joinMethodLabel(method)}
                  </span>

                  {/* Chevron */}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0 }}>
                    <polyline points="9 6 15 12 9 18" />
                  </svg>
                </div>
              );
            })
          )}
        </div>

        {/* Footer: create new link type */}
        <div className={styles.modalFooter} style={{ justifyContent: 'space-between' }}>
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>
            {resolvedLinkTypes.length} link type{resolvedLinkTypes.length !== 1 ? 's' : ''} available
          </div>
          <button
            onClick={() => setStep('creating_link_type')}
            style={{
              padding: '7px 14px', fontSize: 12, fontWeight: 600, borderRadius: 6,
              border: '1px solid var(--ws-border, #d0d7de)',
              background: 'var(--ws-bg-elevated, #fff)',
              color: 'var(--ws-text, #1d1d1f)',
              cursor: 'pointer', fontFamily: 'inherit',
              display: 'flex', alignItems: 'center', gap: 6,
            }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            New link type
          </button>
        </div>
      </div>
    </div>
  );
}
