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
