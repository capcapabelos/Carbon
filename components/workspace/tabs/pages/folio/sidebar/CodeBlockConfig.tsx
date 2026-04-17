// components/workspace/tabs/pages/folio/sidebar/CodeBlockConfig.tsx
/**
 * Code Block Sidebar Config
 *
 * Settings: language, line numbers toggle, word wrap toggle.
 */

'use client';

import React from 'react';
import styles from './sidebar.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CodeBlockSettings {
  language: string;
  showLineNumbers: boolean;
  wordWrap: boolean;
  code: string;
}

export const LANGUAGES = [
  { id: 'plaintext', label: 'Plain Text' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'python', label: 'Python' },
  { id: 'java', label: 'Java' },
  { id: 'csharp', label: 'C#' },
  { id: 'cpp', label: 'C++' },
  { id: 'c', label: 'C' },
  { id: 'go', label: 'Go' },
  { id: 'rust', label: 'Rust' },
  { id: 'ruby', label: 'Ruby' },
  { id: 'php', label: 'PHP' },
  { id: 'swift', label: 'Swift' },
  { id: 'kotlin', label: 'Kotlin' },
  { id: 'scala', label: 'Scala' },
  { id: 'html', label: 'HTML' },
  { id: 'css', label: 'CSS' },
  { id: 'scss', label: 'SCSS' },
  { id: 'json', label: 'JSON' },
  { id: 'yaml', label: 'YAML' },
  { id: 'xml', label: 'XML' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'sql', label: 'SQL' },
  { id: 'bash', label: 'Bash / Shell' },
  { id: 'powershell', label: 'PowerShell' },
  { id: 'docker', label: 'Dockerfile' },
  { id: 'graphql', label: 'GraphQL' },
  { id: 'r', label: 'R' },
  { id: 'lua', label: 'Lua' },
  { id: 'elixir', label: 'Elixir' },
];

// ============================================================================
// COMPONENT
// ============================================================================

interface CodeBlockConfigProps {
  settings: CodeBlockSettings;
  onChange: (settings: CodeBlockSettings) => void;
}

export default function CodeBlockConfig({ settings, onChange }: CodeBlockConfigProps) {
  return (
    <>
      {/* Language selector */}
      <div className={styles.field}>
        <label className={styles.fieldLabel}>Language</label>
        <select
          className={styles.select}
          value={settings.language}
          onChange={e => onChange({ ...settings, language: e.target.value })}
        >
          {LANGUAGES.map(lang => (
            <option key={lang.id} value={lang.id}>{lang.label}</option>
          ))}
        </select>
      </div>

      <div className={styles.divider} />

      {/* Line numbers */}
      <div className={styles.field}>
        <div className={styles.fieldRow}>
          <label className={styles.fieldLabel}>Line numbers</label>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.showLineNumbers}
              onChange={e => onChange({ ...settings, showLineNumbers: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      {/* Word wrap */}
      <div className={styles.field}>
        <div className={styles.fieldRow}>
          <label className={styles.fieldLabel}>Word wrap</label>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.wordWrap}
              onChange={e => onChange({ ...settings, wordWrap: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>
    </>
  );
}
