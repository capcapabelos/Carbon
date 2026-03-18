// components/workspace/tabs/pages/folio/sidebar/BlockSidebar.tsx
/**
 * Block Configurator Sidebar — right panel
 *
 * Opens when a block element in the editor is selected.
 * Renders block-specific config components.
 * Changes flow back via onUpdate callback to update the block in the editor.
 */

'use client';

import React from 'react';
import styles from './sidebar.module.css';
import CurrentDateConfig, { type CurrentDateSettings } from './CurrentDateConfig';
import LaTeXConfig, { type LaTeXSettings } from './LaTeXConfig';
import TableConfig, { type TableSettings } from './TableConfig';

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
};

const BLOCK_TITLES: Record<string, string> = {
  'current-date': 'Current Date',
  'latex': 'LaTeX',
  'table': 'Table',
};

// ============================================================================
// COMPONENT
// ============================================================================

interface BlockSidebarProps {
  block: BlockData;
  onUpdate: (block: BlockData) => void;
  onClose: () => void;
}

export default function BlockSidebar({ block, onUpdate, onClose }: BlockSidebarProps) {
  const icon = BLOCK_ICONS[block.type] || null;
  const title = BLOCK_TITLES[block.type] || 'Block';

  const handleSettingsChange = (newSettings: any) => {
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

      {/* Body — block-specific config */}
      <div className={styles.body}>
        {block.type === 'current-date' && (
          <CurrentDateConfig
            settings={block.settings as CurrentDateSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block.type === 'latex' && (
          <LaTeXConfig
            settings={block.settings as LaTeXSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block.type === 'table' && (
          <TableConfig
            settings={block.settings as TableSettings}
            onChange={handleSettingsChange}
          />
        )}

        {/* Future block configs go here:
        {block.type === 'table' && <TableConfig settings={...} onChange={...} />}
        {block.type === 'image' && <ImageConfig settings={...} onChange={...} />}
        */}
      </div>
    </div>
  );
}