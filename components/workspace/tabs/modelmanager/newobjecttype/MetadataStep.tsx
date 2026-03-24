// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/newobject/MetadataStep.tsx
// ═══════════════════════════════════════════════════════════════════
// Step 2: Configure object type metadata — name, plural, description.
// Uses the full IconColorPicker (same as ObjectTypeOverview) for
// choosing icon + color at creation time.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback } from 'react';
import styles from '../modelmanager.module.css';
import type { ObjectMetadata } from './CreateObjectWizard';
import IconColorPicker from '../objecttype/IconColorPicker';

interface MetadataStepProps {
  value: ObjectMetadata;
  onChange: (val: ObjectMetadata) => void;
  sourceName: string;
  showTip: boolean;
  onDismissTip: () => void;
}

// ── Simple AI heuristic for suggesting name ──
function suggestFromDataset(name: string): { name: string; plural: string } {
  const cleaned = name
    .replace(/[_\-]/g, ' ')
    .replace(/^(shopify|notion|drive|box)\s*/i, '')
    .trim()
    .split(/\s+/)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  const n = cleaned || name;
  return { name: n, plural: n.endsWith('s') ? n : n + 's' };
}

export default function MetadataStep({
  value, onChange, sourceName, showTip, onDismissTip,
}: MetadataStepProps) {
  const suggestion = suggestFromDataset(sourceName);

  const update = useCallback((patch: Partial<ObjectMetadata>) => {
    const next = { ...value, ...patch };
    if (patch.name !== undefined) {
      const n = patch.name.trim();
      next.pluralName = n.endsWith('s') ? n : n + 's';
    }
    onChange(next);
  }, [value, onChange]);

  const applySuggestion = useCallback(() => {
    onChange({ ...value, name: suggestion.name, pluralName: suggestion.plural });
  }, [suggestion, value, onChange]);

  return (
    <>
      <div className={styles.wizStepLabel}>STEP 2</div>
      <h2 className={styles.wizStepTitle}>Configure object type metadata</h2>

      {showTip && (
        <div className={styles.aiTip}>
          <svg className={styles.aiTipIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <div className={styles.aiTipContent}>
            <div className={styles.aiTipTitle}>Give it a real-world name</div>
            <div className={styles.aiTipText}>
              Think about what this data represents: <strong>Customers</strong>? <strong>Orders</strong>?
              Use the name you would use in a conversation.
            </div>
          </div>
          <button className={styles.aiTipDismiss} onClick={onDismissTip}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      )}

      {/* Icon + Name + Plural name */}
      <div className={styles.defFormGroup}>
        <div className={styles.defFormLabelRow}>
          <span className={styles.defFormLabel}>Icon</span>
          <span className={styles.defFormLabel} style={{ flex: 1 }}>Name</span>
          <span className={styles.defFormLabel} style={{ width: 180 }}>Plural name</span>
        </div>
        <div className={styles.defFormRow}>
          {/* Full IconColorPicker — same as ObjectTypeOverview */}
          <IconColorPicker
            icon={value.icon || 'cube'}
            color={value.iconColor || '#2d72d2'}
            onChangeIcon={(icon) => update({ icon })}
            onChangeColor={(iconColor) => update({ iconColor })}
          />
          <div style={{ flex: 1 }}>
            <input
              className={styles.defInput}
              value={value.name}
              onChange={e => update({ name: e.target.value })}
              placeholder="e.g. Customer"
              autoFocus spellCheck={false}
            />
          </div>
          <div style={{ width: 180 }}>
            <input
              className={styles.defInput}
              value={value.pluralName}
              onChange={e => onChange({ ...value, pluralName: e.target.value })}
              placeholder="e.g. Customers"
              spellCheck={false}
            />
          </div>
        </div>
      </div>

      {/* AI suggestion */}
      {!value.name && sourceName && (
        <div className={styles.defAiSuggestion} onClick={applySuggestion}>
          <svg className={styles.defAiIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
          </svg>
          Suggestion: use <strong style={{ margin: '0 4px' }}>{suggestion.name}</strong> — click to apply
        </div>
      )}

      {/* Description */}
      <div className={styles.defFormGroup}>
        <label className={styles.defFormLabel}>Description</label>
        <input
          className={styles.defInput}
          value={value.description}
          onChange={e => update({ description: e.target.value })}
          placeholder="Enter optional description…"
          spellCheck={false}
        />
      </div>
    </>
  );
}
