// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objects/newobject/pending/MaterializePendingModal.tsx
// ═══════════════════════════════════════════════════════════════════
// Modal for materializing a pending link target as a real object.
//
// Flow:
//   1. GraphEditor "Materialize as object" → ws.navigateTo({ type: 'model',
//      deepState: { materialize: { pendingLinkId, targetObjectName, ... } } })
//   2. ModelTab → ObjectTypeView → ObjectsList detects deepState
//   3. Opens this modal pre-filled with pending link data
//   4. User confirms name + edits properties
//   5. POST /api/model/objects → creates real object with full properties
//   6. PUT /api/model/objects/links → resolves pending link (creates real link)
//   7. Object is now full citizen, link is real
//
// v2 FIXES:
//   - action: 'approve' → 'resolve' (matches API contract)
//   - materializedObjectId → targetObjectId (matches API contract)
//   - Editable properties before creation
//   - Geo coordinate badge display
//   - Empty state when no properties detected
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback, useMemo } from 'react';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

export interface MaterializeData {
  pendingLinkId: string | null;
  ghostNodeId: string;
  targetObjectName: string;
  targetObjectTypeId: string;
  targetObjectTypeName: string;
  targetProperties: Record<string, any>;
  sourceObjectId?: string;
  sourceObjectName?: string;
  sourceNodeId?: string;
  linkTypeName?: string;
}

interface Props {
  data: MaterializeData;
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor?: string;
  /** Properties defined on this object type — for primary key selection and schema validation */
  properties?: Array<{ column_name: string; display_name: string; type?: string; data_type?: string; role?: string }>;
  userId: string;
  onClose: () => void;
  onComplete: () => void;
}

// ─────────────────────────────────────────────────────────────────
// STYLES
// ─────────────────────────────────────────────────────────────────

const S = {
  overlay: {
    position: 'fixed' as const, inset: 0, zIndex: 1000,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'rgba(0,0,0,0.45)',
  },
  modal: {
    display: 'flex', flexDirection: 'column' as const,
    width: 560, maxWidth: '92vw', maxHeight: '85vh',
    background: 'var(--ws-bg-elevated, #fff)',
    borderRadius: 10,
    border: '1px solid var(--ws-border, #e5e7eb)',
    boxShadow: '0 20px 60px rgba(0,0,0,0.2)',
    overflow: 'hidden',
  },
  header: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '14px 20px', borderBottom: '1px solid var(--ws-border, #e5e7eb)',
  },
  headerTitle: {
    fontSize: 15, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)',
    display: 'flex', alignItems: 'center', gap: 8,
  },
  closeBtn: {
    width: 28, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center',
    border: 'none', background: 'none', color: 'var(--ws-text-tertiary, #8b949e)',
    cursor: 'pointer', borderRadius: 6, fontFamily: 'inherit',
  },
  body: { padding: '16px 20px', overflowY: 'auto' as const, flex: 1 },
  banner: {
    display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px',
    borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a', marginBottom: 16,
  },
  bannerIcon: { fontSize: 18, flexShrink: 0 },
  bannerText: { fontSize: 12.5, color: '#92400e', lineHeight: 1.5 },
  section: { marginBottom: 16 },
  label: { fontSize: 12, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)', marginBottom: 6, display: 'block' },
  hint: { fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)', marginBottom: 8, lineHeight: 1.5 },
  input: {
    width: '100%', padding: '8px 12px', borderRadius: 6,
    border: '1px solid var(--ws-border, #d0d7de)',
    background: 'var(--ws-bg-elevated, #fff)',
    color: 'var(--ws-text, #1d1d1f)',
    fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box' as const,
    outline: 'none',
  },
  propGrid: {
    borderRadius: 6, border: '1px solid var(--ws-border, #e5e7eb)',
    overflow: 'hidden',
  },
  propRow: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '6px 12px', borderBottom: '1px solid var(--ws-border, #f0f0f0)',
    fontSize: 12, gap: 12,
  },
  propKey: { fontWeight: 500, color: 'var(--ws-text, #1d1d1f)', whiteSpace: 'nowrap' as const, minWidth: 100 },
  propValEditable: {
    padding: '3px 8px', borderRadius: 4,
    border: '1px solid var(--ws-border, #e5e7eb)',
    background: 'var(--ws-bg-elevated, #fff)',
    color: 'var(--ws-text, #1d1d1f)',
    fontSize: 12, fontFamily: 'inherit', flex: 1, textAlign: 'right' as const,
    outline: 'none',
  },
  linkInfo: {
    display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px',
    borderRadius: 8, background: 'rgba(45,114,210,0.04)', border: '1px solid rgba(45,114,210,0.12)',
    fontSize: 12.5, color: 'var(--ws-text, #1d1d1f)',
  },
  geoTag: {
    display: 'inline-flex', alignItems: 'center', gap: 4,
    padding: '2px 8px', borderRadius: 10,
    background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.2)',
    fontSize: 11, color: '#059669', fontWeight: 500,
  },
  footer: {
    display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8,
    padding: '12px 20px', borderTop: '1px solid var(--ws-border, #e5e7eb)',
  },
  btnCancel: {
    padding: '7px 16px', borderRadius: 6, border: '1px solid var(--ws-border, #d0d7de)',
    background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1d1d1f)',
    fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit',
  },
  btnPrimary: {
    padding: '7px 20px', borderRadius: 6, border: 'none',
    background: '#2d72d2', color: '#fff',
    fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
  },
  btnDisabled: { opacity: 0.5, cursor: 'not-allowed' },
};

// ─────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────

/** Internal-only keys that should not be shown to the user */
const INTERNAL_KEYS = new Set(['aiDetected', 'sourceContext', 'confidence', 'sourceExcerpt', 'merge']);

/** Keys that look like geo coordinates */
function isGeoKey(key: string): boolean {
  const lower = key.toLowerCase();
  return /geo_lat|geo_lon|latitude|longitude|^lat$|^lng$|^lon$/.test(lower);
}

function formatPropName(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function MaterializePendingModal({
  data, objectTypeId, objectTypeName, objectTypeColor, properties, userId, onClose, onComplete,
}: Props) {
  const [name, setName] = useState(data.targetObjectName || '');
  const [editableProps, setEditableProps] = useState<Record<string, any>>(() => {
    // Initialize from targetProperties, excluding internal keys
    const initial: Record<string, any> = {};
    for (const [k, v] of Object.entries(data.targetProperties || {})) {
      if (!INTERNAL_KEYS.has(k)) initial[k] = v;
    }
    return initial;
  });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Separate geo props for special display
  const { geoProps, regularProps } = useMemo(() => {
    const geo: Array<[string, any]> = [];
    const regular: Array<[string, any]> = [];

    for (const [k, v] of Object.entries(editableProps)) {
      if (isGeoKey(k) && v != null) {
        geo.push([k, v]);
      } else if (v != null) {
        regular.push([k, v]);
      }
    }
    return { geoProps: geo, regularProps: regular };
  }, [editableProps]);

  const hasGeo = geoProps.length >= 2;

  // Primary key is determined by the object type's property with role='primary'
  const primaryKeyProp = properties?.find(p => p.role === 'primary');

  const canCreate = name.trim().length > 0;

  const handlePropChange = useCallback((key: string, value: string) => {
    setEditableProps(prev => ({ ...prev, [key]: value }));
  }, []);

  const handleCreate = useCallback(async () => {
    if (!canCreate) return;
    setCreating(true);
    setError(null);

    try {
      // Build final properties — include geo props + regular props
      const finalProps: Record<string, any> = { ...editableProps };

      // Step 1: Create the real object with full properties
      const createRes = await fetch('/api/model/objects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          objectTypeId,
          userId,
          name: name.trim(),
          properties: finalProps,
          createdBy: 'materialized',
        }),
      });

      if (!createRes.ok) {
        const err = await createRes.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to create object');
      }

      const createData = await createRes.json();
      const newObject = createData.created?.[0];

      if (!newObject) {
        throw new Error('Object creation returned no data');
      }

      // Step 2: Resolve the pending link → creates real link
      // v2 FIX: action was 'approve' → now 'resolve' (matches PUT handler)
      // v2 FIX: was 'materializedObjectId' → now 'targetObjectId' (matches PUT handler)
      if (data.pendingLinkId) {
        const resolveRes = await fetch('/api/model/objects/links', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pendingLinkId: data.pendingLinkId,
            action: 'resolve',
            targetObjectId: newObject.id,
            userId,
          }),
        });

        if (!resolveRes.ok) {
          const resolveErr = await resolveRes.json().catch(() => ({}));
          console.error('[MaterializePending] Failed to resolve pending link:', resolveErr);
          // Don't throw — the object was created, the link resolution is secondary
        }
      }

      onComplete();
    } catch (err: any) {
      setError(err.message || 'Failed to create object');
    } finally {
      setCreating(false);
    }
  }, [canCreate, objectTypeId, userId, name, editableProps, data, onComplete]);

  return (
    <div style={S.overlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={S.modal}>
        {/* Header */}
        <div style={S.header}>
          <span style={S.headerTitle}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={objectTypeColor || '#2d72d2'} strokeWidth="1.8" strokeLinecap="round">
              <path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z" />
              <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
            </svg>
            Materialize as {objectTypeName}
          </span>
          <button style={S.closeBtn} onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>

        {/* Body */}
        <div style={S.body}>
          {/* Pending link banner */}
          <div style={S.banner}>
            <span style={S.bannerIcon}>⏳</span>
            <div style={S.bannerText}>
              This entity was detected by AI as a pending link target. Confirm the details below
              to create it as a real <strong>{objectTypeName}</strong> object and establish the link.
            </div>
          </div>

          {/* Link context */}
          {data.sourceObjectName && (
            <div style={{ ...S.section }}>
              <span style={S.label}>Link to be created</span>
              <div style={S.linkInfo}>
                <span style={{ fontWeight: 600 }}>{data.sourceObjectName}</span>
                <svg width="16" height="10" viewBox="0 0 16 10" fill="none" stroke="#2d72d2" strokeWidth="1.5">
                  <path d="M1 5h12M11 1l3 4-3 4" />
                </svg>
                <span style={{ fontWeight: 500, color: '#d97706', fontStyle: 'italic' }}>{name || '?'}</span>
                {data.linkTypeName && (
                  <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 4, background: 'rgba(45,114,210,0.08)', color: '#2d72d2', marginLeft: 4 }}>
                    {data.linkTypeName}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Object name */}
          <div style={S.section}>
            <span style={S.label}>Object name *</span>
            <input
              style={S.input}
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder={`Enter ${objectTypeName.toLowerCase()} name…`}
              autoFocus
            />
            {primaryKeyProp && (
              <div style={{ ...S.hint, marginTop: 6 }}>
                Primary key (<strong>{primaryKeyProp.display_name || primaryKeyProp.column_name}</strong>) will be auto-generated from the name.
              </div>
            )}
          </div>

          {/* Geo coordinates badge */}
          {hasGeo && (
            <div style={{ ...S.section, marginBottom: 12 }}>
              <span style={S.label}>Location</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' as const }}>
                <span style={S.geoTag}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z" /><circle cx="12" cy="10" r="3" />
                  </svg>
                  {geoProps.map(([k, v]) => `${formatPropName(k)}: ${Number(v).toFixed(4)}`).join(', ')}
                </span>
              </div>
            </div>
          )}

          {/* Detected properties — editable */}
          {regularProps.length > 0 && (
            <div style={S.section}>
              <span style={S.label}>Detected properties</span>
              <div style={S.hint}>
                These properties were detected by AI. You can edit them before creating.
              </div>
              <div style={S.propGrid}>
                {regularProps.map(([key, val]) => (
                  <div key={key} style={S.propRow}>
                    <span style={S.propKey}>{formatPropName(key)}</span>
                    <input
                      style={S.propValEditable as any}
                      value={val != null ? String(val) : ''}
                      onChange={e => handlePropChange(key, e.target.value)}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Show empty state if no properties detected */}
          {regularProps.length === 0 && !hasGeo && (
            <div style={{ ...S.section, padding: '12px 14px', borderRadius: 8, background: 'var(--ws-bg-subtle, #f8f9fa)', border: '1px solid var(--ws-border, #e5e7eb)' }}>
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                No properties were detected by AI for this entity. The object will be created with the name only.
                You can add properties after creation.
              </div>
            </div>
          )}

          {/* Target object type info */}
          <div style={S.section}>
            <span style={S.label}>Object type</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 6, background: 'var(--ws-bg-subtle, #f8f9fa)', border: '1px solid var(--ws-border, #e5e7eb)' }}>
              <div style={{ width: 10, height: 10, borderRadius: 3, background: objectTypeColor || '#2d72d2' }} />
              <span style={{ fontSize: 13, fontWeight: 500 }}>{objectTypeName}</span>
              <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginLeft: 'auto' }}>
                {data.targetObjectTypeName || data.targetObjectTypeId}
              </span>
            </div>
          </div>

          {/* Error */}
          {error && (
            <div style={{ padding: '8px 12px', borderRadius: 6, background: '#fef2f2', border: '1px solid #fca5a5', color: '#dc2626', fontSize: 12, marginBottom: 8 }}>
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={S.footer}>
          <button style={S.btnCancel} onClick={onClose}>Cancel</button>
          <button
            style={{ ...S.btnPrimary, ...(!canCreate || creating ? S.btnDisabled : {}) }}
            disabled={!canCreate || creating}
            onClick={handleCreate}
          >
            {creating ? 'Creating…' : `Create ${objectTypeName}`}
          </button>
        </div>
      </div>
    </div>
  );
}