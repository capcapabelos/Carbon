// ============================================================================
// toolbar/buttons/SearchButton.tsx
// Inline search input for filtering entities in the graph toolbar
// ============================================================================
//
// USAGE:
//   <SearchButton
//     value={searchQuery}
//     onChange={setSearchQuery}
//     darkMode={darkMode}
//   />
//
// BEHAVIOR:
//   - Collapsed: shows only the 🔍 icon button (matches toolbar button style)
//   - Expanded: slides open an input field with clear button
//   - Escape key closes and clears
//   - Click outside closes (keeps value)
//   - Matches Palantir toolbar density and aesthetic
//
// ============================================================================

'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import styles from './SearchButton.module.css';

export interface SearchButtonProps {
  value: string;
  onChange: (query: string) => void;
  placeholder?: string;
  darkMode?: boolean;
  /** Optional: count of matching results */
  resultCount?: number;
}

export function SearchButton({
  value,
  onChange,
  placeholder = 'Filter entities…',
  darkMode = true,
  resultCount,
}: SearchButtonProps) {
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Auto-expand if value is set externally
  useEffect(() => {
    if (value && !expanded) setExpanded(true);
  }, [value, expanded]);

  // Focus input when expanded
  useEffect(() => {
    if (expanded) {
      // Small delay to let CSS transition start
      const t = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(t);
    }
  }, [expanded]);

  // Close on outside click
  useEffect(() => {
    if (!expanded) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [expanded]);

  const handleToggle = useCallback(() => {
    if (expanded) {
      setExpanded(false);
      // Don't clear value on collapse — user might want to keep filter
    } else {
      setExpanded(true);
    }
  }, [expanded]);

  const handleClear = useCallback(() => {
    onChange('');
    inputRef.current?.focus();
  }, [onChange]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onChange('');
      setExpanded(false);
    }
  }, [onChange]);

  const hasValue = value.length > 0;

  return (
    <div
      ref={containerRef}
      className={`${styles.searchButton} ${expanded ? styles.expanded : ''} ${darkMode ? styles.dark : styles.light} ${hasValue ? styles.hasValue : ''}`}
    >
      {/* Toggle / icon button */}
      <button
        className={styles.trigger}
        onClick={handleToggle}
        title={expanded ? 'Close search' : 'Search graph (/)'}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={styles.icon}>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-4-4" />
        </svg>
      </button>

      {/* Expandable input area */}
      <div className={styles.inputWrap}>
        <input
          ref={inputRef}
          className={styles.input}
          value={value}
          onChange={e => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          spellCheck={false}
          tabIndex={expanded ? 0 : -1}
        />

        {/* Result count badge */}
        {hasValue && resultCount !== undefined && (
          <span className={styles.badge}>{resultCount}</span>
        )}

        {/* Clear button */}
        {hasValue && (
          <button className={styles.clear} onClick={handleClear} title="Clear search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={styles.clearIcon}>
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}

export default SearchButton;