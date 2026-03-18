// components/workspace/tabs/pages/folio/sidebar/LaTeXConfig.tsx
'use client';

import React, { useRef, useEffect, useMemo } from 'react';
import styles from './sidebar.module.css';

export interface LaTeXSettings {
  expression: string;
}

interface Props {
  settings: LaTeXSettings;
  onChange: (settings: LaTeXSettings) => void;
}

export default function LaTeXConfig({ settings, onChange }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const error = useMemo(() => {
    if (!settings.expression.trim()) return null;
    try {
      if ((window as any).katex) {
        (window as any).katex.renderToString(settings.expression, {
          throwOnError: true,
          displayMode: false,
        });
      }
      return null;
    } catch (err: any) {
      return err?.message || 'Invalid LaTeX expression';
    }
  }, [settings.expression]);

  return (
    <>
      <div className={styles.field}>
        <span className={styles.fieldLabel}>LaTeX to display</span>
        <input
          ref={inputRef}
          className={styles.textInput}
          style={error ? { borderColor: '#db3737' } : undefined}
          value={settings.expression}
          onChange={e => onChange({ ...settings, expression: e.target.value })}
          placeholder="e.g. E = mc^2"
          spellCheck={false}
          autoComplete="off"
        />
      </div>
      {error && (
        <div className={styles.calloutError}>
          <svg className={styles.calloutIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="8" cy="8" r="6" /><path d="M8 5v4M8 10.5v.5" />
          </svg>
          <span className={styles.calloutText}>{error}</span>
        </div>
      )}
    </>
  );
}