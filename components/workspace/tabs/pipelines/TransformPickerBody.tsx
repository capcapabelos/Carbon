'use client';

// components/workspace/tabs/pipelines/TransformPickerBody.tsx
// ═══════════════════════════════════════════════════════════════════
// Shared picker body — column chips + category sidebar + transform
// list. Used by:
//   1. PipelineTransformView (the empty-stack landing view).
//   2. WidgetInsertionSearch — inline between widgets so users can
//      add a follow-up transform without leaving the stack view.
// ═══════════════════════════════════════════════════════════════════

import React, { useMemo } from 'react';
import {
  CATEGORY_GROUPS,
  OPERATIONS,
  TRANSFORMS,
  TYPE_GROUPS,
  type TypeGroup,
} from '@/lib/pipelines/transformSpecs';
import {
  capabilityLabel,
  hasCapability,
  type RuntimeCapabilities,
} from '@/lib/pipelines/capabilities';
import styles from './pipelineTransformView.module.css';

interface Props {
  /** Search query — filters the transform list by name (substring). */
  query: string;
  /** Active category in the sidebar. Default 'All'. */
  activeCategory: string;
  onCategoryChange: (cat: string) => void;
  /** Click handler for a transform. The picker is read-only otherwise. */
  onPick: (transformName: string) => void;
  /** Phase 5 — runtime capabilities snapshot. When provided,
   *  transforms whose `requiresCapability` is missing render as
   *  disabled with a tooltip explaining the dependency. Pass
   *  `undefined` (the default) to skip the gating — the picker then
   *  shows everything regardless. */
  capabilities?: RuntimeCapabilities;
}

export default function TransformPickerBody({
  query, activeCategory, onCategoryChange,
  onPick,
  capabilities,
}: Props) {
  const filteredTransforms = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TRANSFORMS.filter((t) => {
      // Phase F5 — match name OR description so search finds a transform
      // by what it does, not only its exact name.
      if (q && !t.name.toLowerCase().includes(q) && !t.description?.toLowerCase().includes(q)) {
        return false;
      }
      // Phase F5 — categorise by `pickerGroups` when present, else fall
      // back to the column-filtering `acceptsGroups`.
      const groups = t.pickerGroups ?? t.acceptsGroups;
      switch (activeCategory) {
        case 'All':       return true;
        case 'Popular':   return !!t.popular;
        case 'Reusables': return !!t.reusable;
        case 'Other':     return !t.operation && !groups;
      }
      if ((OPERATIONS as string[]).includes(activeCategory)) {
        return t.operation === activeCategory;
      }
      if ((TYPE_GROUPS as string[]).includes(activeCategory)) {
        return groups?.includes(activeCategory as TypeGroup) ?? false;
      }
      return false;
    });
  }, [query, activeCategory]);

  return (
    <>
      {/* Transform picker — sidebar + list. */}
      <div className={styles.transformSection}>
        <p className={styles.sectionLabel}>Choose a transform to use</p>
        <div className={styles.transformPanel}>
          <aside className={styles.categoryList}>
            {CATEGORY_GROUPS.map((group, gi) => (
              <React.Fragment key={gi}>
                {gi > 0 && <div className={styles.categoryDivider} />}
                {group.label && (
                  <div className={styles.categoryGroupLabel}>{group.label}</div>
                )}
                {group.items.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`${styles.categoryItem} ${cat === activeCategory ? styles.categoryItemActive : ''}`}
                    onClick={() => onCategoryChange(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </React.Fragment>
            ))}
          </aside>
          <div className={styles.transformList}>
            {filteredTransforms.length === 0 ? (
              <div className={styles.transformEmpty}>No transforms match your search.</div>
            ) : (
              filteredTransforms.map((t) => {
                // Phase 5 — capability gating. When the prop is
                // provided AND the transform declares a required
                // capability that's absent, render as disabled with
                // a tooltip pointing the user at the dependency.
                const missing = capabilities && t.requiresCapability
                  && !hasCapability(capabilities, t.requiresCapability);
                if (missing) {
                  return (
                    <button
                      key={t.name}
                      type="button"
                      disabled
                      className={`${styles.transformItem} ${styles.transformItemDisabled}`}
                      title={`Requires ${capabilityLabel(t.requiresCapability!)} (not available in this workspace).`}
                    >
                      <span className={styles.transformItemName}>{t.name}</span>
                      {t.description && (
                        <span className={styles.transformItemDesc}>{t.description}</span>
                      )}
                    </button>
                  );
                }
                return (
                  <button
                    key={t.name}
                    type="button"
                    className={styles.transformItem}
                    onClick={() => onPick(t.name)}
                  >
                    <span className={styles.transformItemName}>{t.name}</span>
                    {t.description && (
                      <span className={styles.transformItemDesc}>{t.description}</span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </>
  );
}
