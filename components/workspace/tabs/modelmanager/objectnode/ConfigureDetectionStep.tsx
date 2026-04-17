// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objectnode/ConfigureDetectionStep.tsx
// ═══════════════════════════════════════════════════════════════════
// Step 2: Configure what the AI should look for.
// - Toggleable categories (People, Orgs, Transactions, etc.)
// - Relationships toggle
// - Natural language prompt for custom instructions
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback } from 'react';
import styles from '../modelmanager.module.css';
import type { DetectionConfig, DetectionCategory } from './AutoDetectWizard';

interface ConfigureDetectionStepProps {
  config: DetectionConfig;
  onChange: (config: DetectionConfig) => void;
  selectedCount: number;
}

export default function ConfigureDetectionStep({
  config, onChange, selectedCount,
}: ConfigureDetectionStepProps) {
  const toggleCategory = useCallback((id: string) => {
    onChange({
      ...config,
      categories: config.categories.map(c =>
        c.id === id ? { ...c, enabled: !c.enabled } : c
      ),
    });
  }, [config, onChange]);

  const toggleRelationships = useCallback(() => {
    onChange({ ...config, detectRelationships: !config.detectRelationships });
  }, [config, onChange]);

  const setPrompt = useCallback((val: string) => {
    onChange({ ...config, naturalLanguagePrompt: val });
  }, [config, onChange]);

  const enabledCount = config.categories.filter(c => c.enabled).length;

  return (
    <>
      <div className={styles.wizStepLabel}>STEP 2</div>
      <h2 className={styles.wizStepTitle}>Configure detection</h2>
      <p className={styles.wizStepDesc}>
        Tell the AI what to look for in your {selectedCount} selected source{selectedCount !== 1 ? 's' : ''}.
        Enable categories to guide detection, or describe what you need in your own words.
      </p>

      {/* Categories grid */}
      <div className={styles.adLabel}>Object categories to detect</div>
      <div className={styles.adCategoriesGrid}>
        {config.categories.map(cat => (
          <label
            key={cat.id}
            className={`${styles.adCategoryCard} ${cat.enabled ? styles.adCategoryCardActive : ''}`}
          >
            <input
              type="checkbox"
              checked={cat.enabled}
              onChange={() => toggleCategory(cat.id)}
              style={{ display: 'none' }}
            />
            <span className={`${styles.adCheckbox} ${cat.enabled ? styles.adCheckboxChecked : ''}`}>
              {cat.enabled && (
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </span>
            <span className={styles.adCategoryIcon}>{cat.icon}</span>
            <div className={styles.adCategoryInfo}>
              <span className={styles.adCategoryLabel}>{cat.label}</span>
              <span className={styles.adCategoryDesc}>{cat.description}</span>
            </div>
          </label>
        ))}
      </div>

      <div className={styles.adCategoryCount}>
        {enabledCount} of {config.categories.length} categories enabled
      </div>

      {/* Relationships toggle */}
      <div className={styles.adToggleRow} onClick={toggleRelationships}>
        <div className={styles.adToggleInfo}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
          </svg>
          <div>
            <span className={styles.adToggleLabel}>Detect relationships</span>
            <span className={styles.adToggleDesc}>
              Automatically find links between objects (e.g. Customer → places → Order)
            </span>
          </div>
        </div>
        <span className={`${styles.adSwitch} ${config.detectRelationships ? styles.adSwitchOn : ''}`}>
          <span className={styles.adSwitchThumb} />
        </span>
      </div>

      {/* Natural language prompt */}
      <div className={styles.adPromptSection}>
        <label className={styles.adLabel}>
          Additional instructions
          <span className={styles.adLabelOptional}>Optional</span>
        </label>
        <textarea
          className={styles.adPromptInput}
          value={config.naturalLanguagePrompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder="Describe in your own words what you're looking for…&#10;&#10;Examples:&#10;• &quot;I need to track which customers bought which products&quot;&#10;• &quot;Find all the concepts and topics in my study notes&quot;&#10;• &quot;Map employees to their departments and projects&quot;"
          rows={5}
          spellCheck={false}
        />
      </div>
    </>
  );
}
