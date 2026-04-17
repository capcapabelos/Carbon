// components/workspace/tabs/pages/folio/sidebar/ObjectPropertyConfig.tsx
/**
 * Object Property Config — sidebar panel for object-property blocks
 *
 * Shows:
 * - Object selection (name, type icon, Change button)
 * - Property dropdown (select which property to display)
 * - Display options (toggles for icon, hover preview, property name, etc.)
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import styles from './sidebar.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface ObjectPropertySettings {
  objectId: string;
  objectName: string;
  objectTypeId: string;
  objectTypeName: string;
  objectTypeIcon: string;
  objectTypeColor: string;
  properties: Record<string, any>;
  /** Which property key to display inline — empty means show object name */
  displayProperty: string;
  /** Display toggles */
  showIcon: boolean;
  showPropertiesOnHover: boolean;
  showPropertyName: boolean;
  applyOntologyFormatting: boolean;
  disableLink: boolean;
  showCustomEmptyValue: boolean;
  customEmptyValue: string;
}

export const DEFAULT_OBJECT_PROPERTY_SETTINGS: Partial<ObjectPropertySettings> = {
  displayProperty: '',
  showIcon: true,
  showPropertiesOnHover: false,
  showPropertyName: false,
  applyOntologyFormatting: false,
  disableLink: false,
  showCustomEmptyValue: false,
  customEmptyValue: '',
};

interface Props {
  settings: ObjectPropertySettings;
  onChange: (settings: ObjectPropertySettings) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ObjectPropertyConfig({ settings, onChange }: Props) {
  const [propertyKeys, setPropertyKeys] = useState<string[]>([]);

  // Extract property keys from the object
  useEffect(() => {
    if (settings.properties) {
      setPropertyKeys(Object.keys(settings.properties));
    }
  }, [settings.properties]);

  const update = useCallback((patch: Partial<ObjectPropertySettings>) => {
    onChange({ ...settings, ...patch });
  }, [settings, onChange]);

  const selectedPropValue = settings.displayProperty
    ? settings.properties?.[settings.displayProperty]
    : settings.objectName;

  return (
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
            onClick={() => {
              // TODO: re-open OntologyPicker to change object
            }}
          >
            Change
          </button>
        </div>
      </div>

      <div className={styles.divider} />

      {/* ── Property selector ── */}
      <div className={styles.field}>
        <span className={styles.fieldLabel}>Property</span>
        <select
          className={styles.select}
          value={settings.displayProperty || ''}
          onChange={e => update({ displayProperty: e.target.value })}
        >
          <option value="">Object name</option>
          {propertyKeys.map(key => (
            <option key={key} value={key}>
              {key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}
            </option>
          ))}
        </select>
      </div>

      {/* Preview of the current value */}
      {selectedPropValue != null && (
        <div className={styles.callout} style={{
          background: 'var(--ws-bg-subtle)',
          border: '1px solid var(--ws-border)',
        }}>
          <span className={styles.calloutText} style={{ fontSize: 13, color: 'var(--ws-text)' }}>
            {String(selectedPropValue)}
          </span>
        </div>
      )}

      <div className={styles.divider} />

      {/* ── Display options ── */}
      <div className={styles.field}>
        <span className={styles.fieldLabel} style={{ fontWeight: 600, fontSize: 13, color: 'var(--ws-text)' }}>
          Display options
        </span>
      </div>

      {/* Show icon */}
      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Show icon</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.showIcon ?? true}
              onChange={e => update({ showIcon: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      {/* Show object properties on hover */}
      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Show object properties on hover</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.showPropertiesOnHover ?? false}
              onChange={e => update({ showPropertiesOnHover: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      {/* Show property name */}
      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Show property name</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.showPropertyName ?? false}
              onChange={e => update({ showPropertyName: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      {/* Apply ontology formatting */}
      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Apply ontology formatting</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.applyOntologyFormatting ?? false}
              onChange={e => update({ applyOntologyFormatting: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      {/* Disable link */}
      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Disable link</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.disableLink ?? false}
              onChange={e => update({ disableLink: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      {/* Show custom value for empty values */}
      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Show custom value for empty values</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.showCustomEmptyValue ?? false}
              onChange={e => update({ showCustomEmptyValue: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      {settings.showCustomEmptyValue && (
        <div className={styles.field}>
          <input
            className={styles.textInput}
            value={settings.customEmptyValue || ''}
            onChange={e => update({ customEmptyValue: e.target.value })}
            placeholder="Custom empty value…"
          />
        </div>
      )}
    </>
  );
}
