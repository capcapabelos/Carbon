// components/workspace/tabs/pages/folio/sidebar/ObjectMediaConfig.tsx
/**
 * Object Media Config — sidebar panel for object-media blocks
 *
 * Shows:
 * - Widget setup / Print settings tabs
 * - Object selection (name, type icon, Change/X buttons)
 * - Property to display dropdown (filters to media-compatible properties)
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import styles from './sidebar.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface ObjectMediaSettings {
  objectId: string;
  objectName: string;
  objectTypeId: string;
  objectTypeName: string;
  objectTypeIcon: string;
  objectTypeColor: string;
  properties: Record<string, any>;
  /** Which property to render as media — should contain URL, base64, RID, or attachment ref */
  mediaProperty: string;
  /** Resolved media URL for display */
  mediaUrl: string;
  /** Media type hint */
  mediaType: 'image' | 'pdf' | 'unknown';
  /** Display options */
  showCaption: boolean;
  captionText: string;
  fitMode: 'contain' | 'cover' | 'original';
  /** Print settings */
  printNewPage: boolean;
  printAutoExpand: boolean;
}

export const DEFAULT_OBJECT_MEDIA_SETTINGS: Partial<ObjectMediaSettings> = {
  mediaProperty: '',
  mediaUrl: '',
  mediaType: 'unknown',
  showCaption: false,
  captionText: '',
  fitMode: 'contain',
  printNewPage: true,
  printAutoExpand: false,
};

interface Props {
  settings: ObjectMediaSettings;
  onChange: (settings: ObjectMediaSettings) => void;
}

// ============================================================================
// HELPERS
// ============================================================================

/** Check if a value looks like it could be a media reference */
function isMediaCandidate(value: any): boolean {
  if (!value || typeof value !== 'string') return false;
  const v = value.trim().toLowerCase();
  // URL patterns
  if (v.startsWith('http://') || v.startsWith('https://')) return true;
  // Base64
  if (v.startsWith('data:image/') || v.startsWith('data:application/pdf')) return true;
  // Foundry RID pattern
  if (/^ri\./.test(v)) return true;
  // File extensions
  if (/\.(png|jpg|jpeg|gif|webp|svg|pdf|bmp|tiff?)$/i.test(v)) return true;
  return false;
}

/** Try to resolve a property value to a displayable media URL */
function resolveMediaUrl(value: any): { url: string; type: 'image' | 'pdf' | 'unknown' } {
  if (!value || typeof value !== 'string') return { url: '', type: 'unknown' };
  const v = value.trim();

  // Already a URL
  if (v.startsWith('http://') || v.startsWith('https://') || v.startsWith('data:')) {
    const lower = v.toLowerCase();
    if (lower.includes('.pdf') || lower.startsWith('data:application/pdf')) {
      return { url: v, type: 'pdf' };
    }
    return { url: v, type: 'image' };
  }

  // Foundry RID — would need API resolution, return as-is for now
  if (/^ri\./.test(v)) {
    return { url: v, type: 'unknown' };
  }

  return { url: v, type: 'unknown' };
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ObjectMediaConfig({ settings, onChange }: Props) {
  const [tab, setTab] = useState<'setup' | 'print'>('setup');
  const [propertyKeys, setPropertyKeys] = useState<Array<{ key: string; isMedia: boolean }>>([]);

  // Extract property keys and detect media candidates
  useEffect(() => {
    if (settings.properties) {
      const keys = Object.entries(settings.properties).map(([key, value]) => ({
        key,
        isMedia: isMediaCandidate(value),
      }));
      setPropertyKeys(keys);
    }
  }, [settings.properties]);

  const update = useCallback((patch: Partial<ObjectMediaSettings>) => {
    const next = { ...settings, ...patch };

    // Auto-resolve media URL when property changes
    if (patch.mediaProperty !== undefined) {
      const val = settings.properties?.[patch.mediaProperty];
      const resolved = resolveMediaUrl(val);
      next.mediaUrl = resolved.url;
      next.mediaType = resolved.type;
    }

    onChange(next);
  }, [settings, onChange]);

  return (
    <>
      {/* Tabs */}
      <div style={{ display: 'flex', gap: 0, borderBottom: '1px solid var(--ws-border)', margin: '-16px -16px 16px' }}>
        <button
          onClick={() => setTab('setup')}
          style={{
            flex: 1, padding: '10px 0', fontSize: 13, fontWeight: 500, border: 'none',
            background: 'none', cursor: 'pointer', fontFamily: 'inherit',
            color: tab === 'setup' ? '#2d72d2' : 'var(--ws-text-secondary)',
            borderBottom: tab === 'setup' ? '2px solid #2d72d2' : '2px solid transparent',
          }}
        >
          Widget setup
        </button>
        <button
          onClick={() => setTab('print')}
          style={{
            flex: 1, padding: '10px 0', fontSize: 13, fontWeight: 500, border: 'none',
            background: 'none', cursor: 'pointer', fontFamily: 'inherit',
            color: tab === 'print' ? '#2d72d2' : 'var(--ws-text-secondary)',
            borderBottom: tab === 'print' ? '2px solid #2d72d2' : '2px solid transparent',
          }}
        >
          Print settings
        </button>
      </div>

      {tab === 'setup' && (
        <>
          {/* ── Object selection ── */}
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Object selection</span>
            <div className={styles.fieldRow} style={{ gap: 10, alignItems: 'flex-start' }}>
              <span style={{
                fontSize: 20, lineHeight: 1, flexShrink: 0, marginTop: 2,
                color: settings.objectTypeColor || '#2d72d2',
              }}>
                {settings.objectTypeIcon || '📦'}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{
                  fontSize: 13, fontWeight: 500, color: 'var(--ws-text)',
                  wordBreak: 'break-word', lineHeight: 1.4,
                }}>
                  {settings.objectName}
                </div>
              </div>
              <button
                style={{
                  fontSize: 12, color: '#2d72d2', cursor: 'pointer',
                  border: 'none', background: 'none', fontFamily: 'inherit',
                  fontWeight: 500, flexShrink: 0, padding: '2px 0',
                }}
              >
                Change
              </button>
              <button
                style={{
                  width: 18, height: 18, border: 'none', background: 'none',
                  cursor: 'pointer', color: 'var(--ws-text-tertiary)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  flexShrink: 0, padding: 0,
                }}
              >
                <svg width={12} height={12} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M3 3l6 6M9 3l-6 6" />
                </svg>
              </button>
            </div>
          </div>

          <div className={styles.divider} />

          {/* ── Property to display ── */}
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Property to display</span>
            <select
              className={styles.select}
              value={settings.mediaProperty || ''}
              onChange={e => update({ mediaProperty: e.target.value })}
            >
              <option value="">Select property…</option>
              {propertyKeys.map(({ key, isMedia }) => (
                <option key={key} value={key}>
                  {key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}
                  {isMedia ? ' 🖼' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Media preview hint */}
          {settings.mediaProperty && !settings.mediaUrl && (
            <div className={styles.calloutWarning}>
              <svg className={styles.calloutIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="8" cy="8" r="6" /><path d="M8 5v4M8 10.5v.5" />
              </svg>
              <span className={styles.calloutText}>
                The selected property doesn't contain a recognized media URL or base64 value.
              </span>
            </div>
          )}

          {settings.mediaUrl && settings.mediaType === 'image' && (
            <div style={{
              borderRadius: 6, overflow: 'hidden',
              border: '1px solid var(--ws-border)',
              background: 'var(--ws-bg-subtle)',
            }}>
              <img
                src={settings.mediaUrl}
                alt="Preview"
                style={{ width: '100%', height: 'auto', display: 'block' }}
                onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
              />
            </div>
          )}

          <div className={styles.divider} />

          {/* ── Fit mode ── */}
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Fit mode</span>
            <select
              className={styles.select}
              value={settings.fitMode || 'contain'}
              onChange={e => update({ fitMode: e.target.value as any })}
            >
              <option value="contain">Contain</option>
              <option value="cover">Cover</option>
              <option value="original">Original size</option>
            </select>
          </div>

          {/* ── Caption ── */}
          <div className={styles.field}>
            <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
              <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Show caption</span>
              <label className={styles.toggle}>
                <input
                  type="checkbox"
                  className={styles.toggleInput}
                  checked={settings.showCaption ?? false}
                  onChange={e => update({ showCaption: e.target.checked })}
                />
                <span className={styles.toggleTrack} />
              </label>
            </div>
          </div>

          {settings.showCaption && (
            <div className={styles.field}>
              <input
                className={styles.textInput}
                value={settings.captionText || ''}
                onChange={e => update({ captionText: e.target.value })}
                placeholder={settings.objectName || 'Caption…'}
              />
            </div>
          )}
        </>
      )}

      {tab === 'print' && (
        <>
          <div className={styles.calloutWarning}>
            <svg className={styles.calloutIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M8 2L1.5 13h13L8 2z" /><path d="M8 7v3M8 11.5v.5" />
            </svg>
            <span className={styles.calloutText}>
              Print settings only apply to media reference documents
            </span>
          </div>

          <div className={styles.field}>
            <span className={styles.fieldLabel} style={{ fontWeight: 600, fontSize: 13, color: 'var(--ws-text)' }}>
              Print behavior
            </span>
          </div>

          <div className={styles.field}>
            <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
              <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Print widget on new page if space limited</span>
              <label className={styles.toggle}>
                <input
                  type="checkbox"
                  className={styles.toggleInput}
                  checked={settings.printNewPage ?? true}
                  onChange={e => update({ printNewPage: e.target.checked })}
                />
                <span className={styles.toggleTrack} />
              </label>
            </div>
          </div>

          <div className={styles.field}>
            <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
              <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Auto-expand widget height on print</span>
              <label className={styles.toggle}>
                <input
                  type="checkbox"
                  className={styles.toggleInput}
                  checked={settings.printAutoExpand ?? false}
                  onChange={e => update({ printAutoExpand: e.target.checked })}
                />
                <span className={styles.toggleTrack} />
              </label>
            </div>
          </div>
        </>
      )}
    </>
  );
}