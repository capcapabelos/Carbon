// components/workspace/tabs/pages/folio/sidebar/MathEquationConfig.tsx
/**
 * Math Equation Sidebar Config (block-level)
 *
 * Like LaTeXConfig but renders in display mode (centered, large).
 * Settings: expression string.
 */

'use client';

import React from 'react';
import styles from './sidebar.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface MathEquationSettings {
  expression: string;
}

// ============================================================================
// COMPONENT
// ============================================================================

interface MathEquationConfigProps {
  settings: MathEquationSettings;
  onChange: (settings: MathEquationSettings) => void;
}

export default function MathEquationConfig({ settings, onChange }: MathEquationConfigProps) {
  return (
    <>
      {/* Expression input */}
      <div className={styles.field}>
        <label className={styles.fieldLabel}>LaTeX expression</label>
        <textarea
          className={styles.textInput}
          style={{ minHeight: 80, resize: 'vertical', lineHeight: 1.5 }}
          value={settings.expression}
          onChange={e => onChange({ ...settings, expression: e.target.value })}
          placeholder="\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}"
          spellCheck={false}
        />
      </div>

      {/* Tip callout */}
      <div className={styles.callout} style={{ background: 'rgba(45,114,210,0.06)', border: '1px solid rgba(45,114,210,0.15)' }}>
        <svg className={styles.calloutIcon} width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5">
          <circle cx="8" cy="8" r="6" /><path d="M8 5v4M8 10.5v.5" />
        </svg>
        <span className={styles.calloutText}>
          Uses KaTeX display mode. Renders centered with large notation. Supports fractions, integrals, summations, matrices, etc.
        </span>
      </div>
    </>
  );
}
