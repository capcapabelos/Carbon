// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/graph/links/CreateLinkModal.tsx
//
// Two-step modal for creating links between objects:
//   Step 1: Pick the target object (same UX as AddObjectsModal)
//   Step 2: Define the relationship (input + common toggles)
//
// Used from:
//   - GraphEditor context menu → "Create a Link"
//   - ObjectView "Create a Link" button (via temporary graph instance)
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import styles from '../graph.module.css';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface ObjectType {
  id: string;
  name: string;
  color: string;
  objectCount: number;
}

interface ObjectRecord {
  id: string;
  name: string;
  primary_key: string;
  properties: Record<string, any>;
  object_type_id?: string;
}

/** The source node we're linking FROM */
export interface LinkSourceNode {
  objectId: string;
  objectName: string;
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor: string;
}

/** Result returned after successful link creation */
export interface CreateLinkResult {
  sourceObjectId: string;
  targetObjectId: string;
  targetObjectName: string;
  targetObjectTypeId: string;
  targetObjectTypeName: string;
  targetObjectTypeColor: string;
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

type Step = 'pick_target' | 'define_relationship';

const HIDDEN_KEYS = new Set([
  'id', 'object_type_id', 'user_id', 'status', 'confidence',
  'created_at', 'updated_at', 'extraction_id', 'primary_key',
  'source_dataset_ids', 'created_by',
]);

// Common relationship presets
const COMMON_RELATIONSHIPS = [
  'works_on', 'belongs_to', 'manages', 'reports_to',
  'contains', 'depends_on', 'related_to', 'created_by',
  'located_in', 'part_of', 'supplies', 'purchased_from',
];

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function CreateLinkModal({ userId, sourceNode, onClose, onLinkCreated }: Props) {
  const [step, setStep] = useState<Step>('pick_target');

  // Step 1 state
  const [objectTypes, setObjectTypes] = useState<ObjectType[]>([]);
  const [loadingTypes, setLoadingTypes] = useState(true);
  const [selectedTypeId, setSelectedTypeId] = useState<string | null>(null);
  const [objects, setObjects] = useState<ObjectRecord[]>([]);
  const [loadingObjects, setLoadingObjects] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Step 2 state
  const [targetObject, setTargetObject] = useState<ObjectRecord | null>(null);
  const [targetType, setTargetType] = useState<ObjectType | null>(null);
  const [relationship, setRelationship] = useState('');
  const [saving, setSaving] = useState(false);

  // ── Load object types ──
  useEffect(() => {
    (async () => {
      setLoadingTypes(true);
      try {
        const res = await fetch(`/api/model?userId=${userId}`);
        if (!res.ok) return;
        const text = await res.text();
        if (text.startsWith('<!') || text.startsWith('<html')) return;
        const data = JSON.parse(text);
        if (data.objectTypes) {
          setObjectTypes(data.objectTypes.map((ot: any) => ({
            id: ot.id,
            name: ot.name,
            color: ot.color || '#2d72d2',
            objectCount: ot.object_count ?? ot.objectCount ?? 0,
          })));
        }
      } catch (err) {
        console.error('[CreateLinkModal] Failed to load types:', err);
      } finally {
        setLoadingTypes(false);
      }
    })();
  }, [userId]);

  // ── Load objects when type selected ──
  useEffect(() => {
    if (!selectedTypeId) { setObjects([]); return; }
    setLoadingObjects(true);
    (async () => {
      try {
        const res = await fetch(`/api/model/objects?objectTypeId=${selectedTypeId}&userId=${userId}&limit=200`);
        if (!res.ok) { setObjects([]); return; }
        const data = await res.json();
        setObjects(data.objects || []);
      } catch { setObjects([]); }
      finally { setLoadingObjects(false); }
    })();
  }, [selectedTypeId, userId]);

  const maxCount = useMemo(() => Math.max(1, ...objectTypes.map(t => t.objectCount)), [objectTypes]);

  const filteredTypes = useMemo(() => {
    if (!searchQuery) return objectTypes;
    const q = searchQuery.toLowerCase();
    return objectTypes.filter(t => t.name.toLowerCase().includes(q));
  }, [objectTypes, searchQuery]);

  // Filter objects by search too (when in step 1 with a type selected)
  const filteredObjects = useMemo(() => {
    if (!searchQuery) return objects;
    const q = searchQuery.toLowerCase();
    return objects.filter(o =>
      (o.name || '').toLowerCase().includes(q) ||
      (o.primary_key || '').toLowerCase().includes(q)
    );
  }, [objects, searchQuery]);

  const selectedType = objectTypes.find(t => t.id === selectedTypeId);

  // ── Select target object → go to step 2 ──
  const handleSelectTarget = useCallback((obj: ObjectRecord) => {
    setTargetObject(obj);
    setTargetType(selectedType || null);
    setStep('define_relationship');
    setSearchQuery('');
  }, [selectedType]);

  // ── Save link ──
  const handleSaveLink = useCallback(async () => {
    if (!targetObject || !relationship.trim()) return;
    setSaving(true);

    const relName = relationship.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const sourceTypeId = sourceNode.objectTypeId;
    const tgtTypeId = targetType?.id || '';

    try {
      // 1. Find or create link_type
      let linkTypeId: string | null = null;

      // Try to find existing link_type between these types
      const ltRes = await fetch(
        `/api/model/objects/links/types?userId=${userId}&sourceTypeId=${sourceTypeId}&targetTypeId=${tgtTypeId}&name=${encodeURIComponent(relName)}`
      );
      if (ltRes.ok) {
        const ltData = await ltRes.json();
        linkTypeId = ltData.linkTypeId || null;
      }

      // If no existing link_type, create one
      if (!linkTypeId) {
        const createLtRes = await fetch('/api/model/objects/links/types', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            name: relName,
            displayName: relationship.trim(),
            sourceTypeId,
            targetTypeId: tgtTypeId,
            cardinality: 'many_to_one',
          }),
        });
        if (createLtRes.ok) {
          const lt = await createLtRes.json();
          linkTypeId = lt.linkType?.id || lt.id || null;
        }
      }

      // 2. Create the object_link
      if (!linkTypeId) {
        // Fallback: create link directly without link_type via the existing API
        const res = await fetch('/api/model/objects/links', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            linkTypeId: 'auto',
            sourceObjectId: sourceNode.objectId,
            targetObjectId: targetObject.id,
            userId,
            confidence: 1.0,
            relationship: relName,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          if (err.error === 'Link already exists') {
            toast.error('This link already exists');
          } else {
            toast.error(err.error || 'Failed to create link');
          }
          setSaving(false);
          return;
        }
      } else {
        const res = await fetch('/api/model/objects/links', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            linkTypeId,
            sourceObjectId: sourceNode.objectId,
            targetObjectId: targetObject.id,
            userId,
            confidence: 1.0,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          if (err.error === 'Link already exists') {
            toast.error('This link already exists');
          } else {
            toast.error(err.error || 'Failed to create link');
          }
          setSaving(false);
          return;
        }
      }

      toast.success(`Linked "${sourceNode.objectName}" → ${relationship.trim()} → "${targetObject.name}"`);

      onLinkCreated({
        sourceObjectId: sourceNode.objectId,
        targetObjectId: targetObject.id,
        targetObjectName: targetObject.name || targetObject.primary_key,
        targetObjectTypeId: targetType?.id || '',
        targetObjectTypeName: targetType?.name || '',
        targetObjectTypeColor: targetType?.color || '#6b7280',
        targetProperties: targetObject.properties || {},
        relationship: relationship.trim(),
        linkTypeId: linkTypeId || undefined,
      });
    } catch {
      toast.error('Failed to create link');
    } finally {
      setSaving(false);
    }
  }, [targetObject, targetType, relationship, sourceNode, userId, onLinkCreated]);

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
  // STEP 2: Define relationship
  // ═══════════════════════════════════════════════════
  if (step === 'define_relationship' && targetObject) {
    return (
      <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className={styles.modal} style={{ maxWidth: 520, minHeight: 'auto' }}>
          {/* Header */}
          <div className={styles.modalHeader} style={{ padding: '16px 20px', gap: 12 }}>
            <button
              onClick={() => { setStep('pick_target'); setTargetObject(null); }}
              style={{
                width: 28, height: 28, borderRadius: 6,
                border: '1px solid #e5e7eb', background: '#fff',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer', flexShrink: 0,
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#57606a" strokeWidth="2" strokeLinecap="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
            <span style={{ fontSize: 14, fontWeight: 600, color: '#1d1d1f' }}>
              Define relationship
            </span>
            <button className={styles.modalCloseBtn} onClick={onClose} style={{ marginLeft: 'auto' }}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </button>
          </div>

          {/* Visual: Source → ? → Target */}
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            gap: 12, padding: '20px 24px 16px',
          }}>
            {/* Source node */}
            <div style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
              minWidth: 80,
            }}>
              <div style={{
                width: 48, height: 48, borderRadius: 10,
                background: `${sourceNode.objectTypeColor}18`,
                border: `1.5px solid ${sourceNode.objectTypeColor}40`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={sourceNode.objectTypeColor} strokeWidth="1.5">
                  <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                </svg>
              </div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#1d1d1f', textAlign: 'center', maxWidth: 100, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {sourceNode.objectName}
              </div>
              <div style={{ fontSize: 10, color: '#8b949e' }}>{sourceNode.objectTypeName}</div>
            </div>

            {/* Arrow */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: '0 4px' }}>
              <svg width="40" height="12" viewBox="0 0 40 12" fill="none">
                <path d="M0 6h32" stroke="#94a3b8" strokeWidth="1.5" strokeDasharray="4 3" />
                <path d="M30 2l6 4-6 4" fill="#94a3b8" />
              </svg>
              <div style={{ fontSize: 10, color: '#d97706', fontWeight: 600, fontStyle: 'italic' }}>
                {relationship || '?'}
              </div>
            </div>

            {/* Target node */}
            <div style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
              minWidth: 80,
            }}>
              <div style={{
                width: 48, height: 48, borderRadius: 10,
                background: `${targetType?.color || '#6b7280'}18`,
                border: `1.5px solid ${targetType?.color || '#6b7280'}40`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={targetType?.color || '#6b7280'} strokeWidth="1.5">
                  <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                </svg>
              </div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#1d1d1f', textAlign: 'center', maxWidth: 100, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {targetObject.name || targetObject.primary_key}
              </div>
              <div style={{ fontSize: 10, color: '#8b949e' }}>{targetType?.name || ''}</div>
            </div>
          </div>

          {/* Relationship input */}
          <div style={{ padding: '0 24px 12px' }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: '#57606a', marginBottom: 6, display: 'block' }}>
              How are they related?
            </label>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8,
              padding: '10px 14px', borderRadius: 8,
              border: '1px solid #d0d7de', background: '#fff',
              fontSize: 13, color: '#1d1d1f',
            }}>
              <span style={{ fontWeight: 600, color: sourceNode.objectTypeColor, whiteSpace: 'nowrap', maxWidth: 80, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {sourceNode.objectName}
              </span>
              <input
                value={relationship}
                onChange={e => setRelationship(e.target.value)}
                placeholder="works on, belongs to, manages…"
                autoFocus
                onKeyDown={e => { if (e.key === 'Enter' && relationship.trim()) handleSaveLink(); }}
                style={{
                  flex: 1, border: 'none', outline: 'none',
                  fontSize: 13, fontFamily: 'inherit', color: '#1d1d1f',
                  background: 'transparent', fontWeight: 500,
                }}
              />
              <span style={{ fontWeight: 600, color: targetType?.color || '#6b7280', whiteSpace: 'nowrap', maxWidth: 80, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {targetObject.name || targetObject.primary_key}
              </span>
            </div>
          </div>

          {/* Quick relationship toggles */}
          <div style={{ padding: '0 24px 16px' }}>
            <div style={{ fontSize: 11, color: '#8b949e', marginBottom: 8 }}>Quick select:</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {COMMON_RELATIONSHIPS.map(rel => (
                <button
                  key={rel}
                  onClick={() => setRelationship(rel.replace(/_/g, ' '))}
                  style={{
                    padding: '4px 10px', borderRadius: 12,
                    border: '1px solid',
                    borderColor: relationship.replace(/\s+/g, '_').toLowerCase() === rel ? '#2d72d2' : '#e5e7eb',
                    background: relationship.replace(/\s+/g, '_').toLowerCase() === rel ? 'rgba(45,114,210,0.06)' : '#fff',
                    color: relationship.replace(/\s+/g, '_').toLowerCase() === rel ? '#2d72d2' : '#57606a',
                    fontSize: 11, fontWeight: 500,
                    cursor: 'pointer', fontFamily: 'inherit',
                    transition: 'all 0.1s',
                  }}
                >
                  {rel.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          </div>

          {/* Footer */}
          <div style={{
            padding: '12px 24px', borderTop: '1px solid #eff1f3',
            display: 'flex', justifyContent: 'flex-end', gap: 8,
          }}>
            <button
              onClick={onClose}
              style={{
                padding: '8px 16px', borderRadius: 6,
                border: '1px solid #d0d7de', background: '#fff',
                color: '#57606a', fontSize: 13, fontWeight: 500,
                cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              Cancel
            </button>
            <button
              onClick={handleSaveLink}
              disabled={!relationship.trim() || saving}
              style={{
                padding: '8px 20px', borderRadius: 6,
                border: 'none',
                background: relationship.trim() ? '#2d72d2' : '#e5e7eb',
                color: relationship.trim() ? '#fff' : '#8b949e',
                fontSize: 13, fontWeight: 600,
                cursor: !relationship.trim() || saving ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
                display: 'flex', alignItems: 'center', gap: 6,
                opacity: saving ? 0.7 : 1,
              }}
            >
              {saving ? (
                <>
                  <div className={styles.spinner} style={{ width: 14, height: 14, borderWidth: 2 }} />
                  Creating…
                </>
              ) : (
                <>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
                    <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
                  </svg>
                  Create link
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════
  // STEP 1: Pick target object
  // ═══════════════════════════════════════════════════
  return (
    <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal}>
        {/* Header */}
        <div className={styles.modalHeader}>
          <svg className={styles.modalSearchIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
          </svg>
          <input
            className={styles.modalSearchInput}
            placeholder="Search objects to link…"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            autoFocus
          />
          <button className={styles.modalCloseBtn} onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        {/* Context banner — who we're linking from */}
        <div style={{
          padding: '10px 20px', borderBottom: '1px solid #eff1f3',
          display: 'flex', alignItems: 'center', gap: 10,
          background: '#fafbfc', fontSize: 12,
        }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={sourceNode.objectTypeColor} strokeWidth="2">
            <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
            <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
          </svg>
          <span style={{ color: '#57606a' }}>Create link from</span>
          <span style={{ fontWeight: 600, color: sourceNode.objectTypeColor }}>
            {sourceNode.objectName}
          </span>
          <span style={{ color: '#8b949e' }}>({sourceNode.objectTypeName})</span>
          <span style={{ color: '#57606a' }}>→ select target below</span>
        </div>

        {/* Body */}
        <div className={styles.modalBody}>
          {/* Left: object types */}
          <div className={styles.modalLeft}>
            <div className={styles.modalLeftHeader}>Object types</div>
            <div className={styles.modalFilterRow}>
              <button className={styles.modalFilterBtn}>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4h12M4 8h8M6 12h4" /></svg>
                Filter…
              </button>
              <select className={styles.modalFilterSelect}>
                <option>All objects</option>
              </select>
            </div>
            <div className={styles.modalResultsDivider}>
              <span style={{ width: 14, height: 14, borderRadius: 3, background: '#e5e7eb', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 700, color: '#8b949e' }}>–</span>
              <span className={styles.modalResultsDividerLine} />
              <span>Results ({filteredTypes.length}/{objectTypes.length})</span>
            </div>
            <div className={styles.modalLeftList}>
              {loadingTypes ? (
                <div className={styles.loadingCenter}>
                  <div className={styles.spinner} /> Loading…
                </div>
              ) : filteredTypes.length === 0 ? (
                <div className={styles.loadingCenter}>No object types found</div>
              ) : (
                filteredTypes.map(type => {
                  const isSelected = selectedTypeId === type.id;
                  const barWidth = Math.max(5, (type.objectCount / maxCount) * 100);
                  return (
                    <div
                      key={type.id}
                      className={`${styles.modalTypeRow} ${isSelected ? styles.modalTypeRowSelected : ''}`}
                      onClick={() => setSelectedTypeId(type.id)}
                    >
                      <div className={`${styles.modalTypeCheckbox} ${isSelected ? styles.modalTypeCheckboxChecked : ''}`}>
                        {isSelected && (
                          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="white" strokeWidth="2.5"><path d="M3 8l3.5 3.5L13 5" /></svg>
                        )}
                      </div>
                      <div className={styles.modalTypeColor} style={{ background: type.color }} />
                      <span className={styles.modalTypeName} title={type.name}>{type.name}</span>
                      <span className={styles.modalTypeCount}>{type.objectCount}</span>
                      <div className={styles.modalTypeBar}>
                        <div className={styles.modalTypeBarFill} style={{ width: `${barWidth}%`, background: type.color }} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: objects (click to select as target) */}
          <div className={styles.modalRight}>
            {!selectedTypeId ? (
              <div className={styles.modalRightEmpty}>
                Select an object type, then click an object to link it
              </div>
            ) : loadingObjects ? (
              <div className={styles.loadingCenter}>
                <div className={styles.spinner} /> Loading objects…
              </div>
            ) : filteredObjects.length === 0 ? (
              <div className={styles.modalRightEmpty}>
                No objects found
              </div>
            ) : (
              <div className={styles.modalRightList}>
                {filteredObjects.map(obj => {
                  // Don't show source object as a target
                  if (obj.id === sourceNode.objectId) return null;
                  const preview = getPreviewProps(obj);
                  return (
                    <div
                      key={obj.id}
                      className={styles.modalObjectRow}
                      onClick={() => handleSelectTarget(obj)}
                      style={{ cursor: 'pointer' }}
                    >
                      <div className={styles.modalObjectIcon} style={{ background: `${selectedType?.color || '#2d72d2'}18` }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={selectedType?.color || '#2d72d2'} strokeWidth="1.8">
                          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                        </svg>
                      </div>
                      <div className={styles.modalObjectInfo}>
                        <div className={styles.modalObjectName}>{obj.name || obj.primary_key}</div>
                        <div className={styles.modalObjectType}>
                          &quot;{selectedType?.name}&quot;
                        </div>
                        <div className={styles.modalObjectProps}>
                          {preview.map(([k, v]) => (
                            <span key={k}>
                              <span className={styles.modalObjectPropKey}>{k}:</span> {v}
                            </span>
                          ))}
                        </div>
                      </div>
                      {/* Link icon hint */}
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="1.5" style={{ flexShrink: 0, marginLeft: 'auto', marginRight: 4 }}>
                        <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
                        <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
                      </svg>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className={styles.modalFooter}>
          <div style={{ flex: 1, fontSize: 12, color: '#8b949e' }}>
            Click an object to link it to <strong style={{ color: sourceNode.objectTypeColor }}>{sourceNode.objectName}</strong>
          </div>
        </div>
      </div>
    </div>
  );
}