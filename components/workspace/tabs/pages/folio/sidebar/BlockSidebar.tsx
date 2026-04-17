// components/workspace/tabs/pages/folio/sidebar/BlockSidebar.tsx
/**
 * Block Configurator Sidebar — right panel (always visible)
 *
 * When a block is selected: shows block-specific config.
 * When no block is selected: shows empty state prompt.
 * Changes flow back via onUpdate callback to update the block in the editor.
 */

'use client';

import React from 'react';
import styles from './sidebar.module.css';
import CurrentDateConfig, { type CurrentDateSettings } from './CurrentDateConfig';
import LaTeXConfig, { type LaTeXSettings } from './LaTeXConfig';
import TableConfig, { type TableSettings } from './TableConfig';
import ObjectPropertyConfig, { type ObjectPropertySettings } from './ObjectPropertyConfig';
import ObjectMediaConfig, { type ObjectMediaSettings } from './ObjectMediaConfig';
import ChecklistConfig, { type ChecklistSettings } from './ChecklistConfig';
import CalloutConfig, { type CalloutSettings } from './CalloutConfig';
import ToggleConfig, { type ToggleSettings } from './ToggleConfig';
import CodeBlockConfig, { type CodeBlockSettings } from './CodeBlockConfig';
import MathEquationConfig, { type MathEquationSettings } from './MathEquationConfig';
import QuoteConfig, { type QuoteSettings } from './QuoteConfig';

// ============================================================================
// BLOCK DATA TYPES
// ============================================================================

export interface BlockData {
  id: string;           // unique instance ID in the editor
  type: string;         // block type (e.g. 'current-date')
  settings: any;        // block-specific settings
}

// Icon map per block type
const BLOCK_ICONS: Record<string, React.ReactNode> = {
  'current-date': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="3" width="12" height="11" rx="1.5" /><path d="M2 6.5h12M5 2v2M11 2v2" />
    </svg>
  ),
  'latex': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <text x="2" y="12" fontSize="12" fontWeight="700" fontStyle="italic" fill="currentColor" stroke="none" fontFamily="Georgia, serif">fx</text>
    </svg>
  ),
  'table': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6.5h12M2 9.5h12M6 6.5v6M10 6.5v6" />
    </svg>
  ),
  'object-property': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6h12M6 6v7" />
    </svg>
  ),
  'object-media': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <rect x="2" y="3" width="12" height="10" rx="1.5" /><circle cx="5.5" cy="6.5" r="1.2" /><path d="M2 11l3-3 2 2 3-3 4 4" />
    </svg>
  ),
  'checklist': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="2.5" width="4" height="4" rx="1" /><path d="M3 5l1 1 2-2.5" /><path d="M8 4.5h6" />
      <rect x="2" y="9.5" width="4" height="4" rx="1" /><path d="M8 11.5h6" />
    </svg>
  ),
  'callout': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="3" width="12" height="10" rx="1.5" /><circle cx="5.5" cy="8" r="1" /><path d="M8 6.5h4M8 9.5h3" />
    </svg>
  ),
  'divider': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M2 8h12" />
    </svg>
  ),
  'quote': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M3 4v8M6 6h7M6 9h5" />
    </svg>
  ),
  'toggle': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M6 4l4 4-4 4" /><path d="M3 13h10" />
    </svg>
  ),
  'code-block': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M5 4L2 8l3 4M11 4l3 4-3 4" />
    </svg>
  ),
  'math-equation': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M2 4h5l-3 4 3 4H2M10 5v6M8 8h4" />
    </svg>
  ),
};

const BLOCK_TITLES: Record<string, string> = {
  'current-date': 'Current Date',
  'latex': 'LaTeX',
  'table': 'Table',
  'object-property': 'Object Property',
  'object-media': 'Object Media',
  'checklist': 'Checklist',
  'callout': 'Callout',
  'divider': 'Divider',
  'quote': 'Quote',
  'toggle': 'Toggle',
  'code-block': 'Code Block',
  'math-equation': 'Math Equation',
};

// ============================================================================
// COMPONENT
// ============================================================================

interface BlockSidebarProps {
  block: BlockData | null;
  onUpdate: (block: BlockData) => void;
  onClose: () => void;
}

export default function BlockSidebar({ block, onUpdate, onClose }: BlockSidebarProps) {
  const icon = block ? (BLOCK_ICONS[block.type] || null) : null;
  const title = block ? (BLOCK_TITLES[block.type] || 'Block') : 'Block Properties';

  const handleSettingsChange = (newSettings: any) => {
    if (!block) return;
    onUpdate({ ...block, settings: newSettings });
  };

  return (
    <div className={styles.panel}>
      {/* Header */}
      <div className={styles.header}>
        {icon && <span className={styles.headerIcon}>{icon}</span>}
        <span className={styles.headerTitle}>{title}</span>
        <button className={styles.closeBtn} onClick={onClose} title="Close">
          <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M3 3l8 8M11 3l-8 8" />
          </svg>
        </button>
      </div>

      {/* Body */}
      <div className={styles.body}>
        {!block && (
          <div className={styles.emptyState}>
            <svg className={styles.emptyStateIcon} width={48} height={48} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2">
              <rect x="10" y="10" width="28" height="28" rx="4" strokeDasharray="4 3" />
              <circle cx="16" cy="16" r="2.5" fill="currentColor" stroke="none" opacity="0.4" />
              <circle cx="32" cy="16" r="2.5" fill="currentColor" stroke="none" opacity="0.4" />
              <circle cx="16" cy="32" r="2.5" fill="currentColor" stroke="none" opacity="0.4" />
              <circle cx="32" cy="32" r="2.5" fill="currentColor" stroke="none" opacity="0.4" />
              <rect x="19" y="19" width="10" height="10" rx="2" />
            </svg>
            <span className={styles.emptyStateTitle}>Block Properties</span>
            <span className={styles.emptyStateText}>Select a block to edit its configuration</span>
          </div>
        )}

        {block?.type === 'current-date' && (
          <CurrentDateConfig
            settings={block.settings as CurrentDateSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'latex' && (
          <LaTeXConfig
            settings={block.settings as LaTeXSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'table' && (
          <TableConfig
            settings={block.settings as TableSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'object-property' && (
          <ObjectPropertyConfig
            settings={block.settings as ObjectPropertySettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'object-media' && (
          <ObjectMediaConfig
            settings={block.settings as ObjectMediaSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'checklist' && (
          <ChecklistConfig
            settings={block.settings as ChecklistSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'callout' && (
          <CalloutConfig
            settings={block.settings as CalloutSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'quote' && (
          <QuoteConfig
            settings={block.settings as QuoteSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'toggle' && (
          <ToggleConfig
            settings={block.settings as ToggleSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'code-block' && (
          <CodeBlockConfig
            settings={block.settings as CodeBlockSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'math-equation' && (
          <MathEquationConfig
            settings={block.settings as MathEquationSettings}
            onChange={handleSettingsChange}
          />
        )}
      </div>
    </div>
  );
}
