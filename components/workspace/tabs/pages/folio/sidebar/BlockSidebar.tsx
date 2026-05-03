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
import ImageConfig, { type ImageSettings } from './ImageConfig';
import VideoConfig, { type VideoSettings } from './VideoConfig';
import FileConfig, { type FileSettings } from './FileConfig';
import BookmarkConfig, { type BookmarkSettings } from './BookmarkConfig';
import MermaidConfig, { type MermaidSettings } from './MermaidConfig';
import ChartConfig, { type ChartSettings } from './ChartConfig';
import QueryResultConfig, { type QueryResultSettings } from './QueryResultConfig';
import WorkflowStatusConfig, { type WorkflowStatusSettings } from './WorkflowStatusConfig';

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
  'image': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.5" cy="6.5" r="1.2"/><path d="M2 11l3-3 2 2 3-3 4 4"/>
    </svg>
  ),
  'video': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6.5 6l3.5 2-3.5 2v-4z"/>
    </svg>
  ),
  'file': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M4 2v12h8V6L8 2H4zM8 2v4h4"/>
    </svg>
  ),
  'bookmark': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M4 2v13l4-2 4 2V2z"/>
    </svg>
  ),
  'mermaid': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="3" width="5" height="4" rx="1"/><rect x="9" y="9" width="5" height="4" rx="1"/><path d="M4.5 7v2h7v-2"/>
    </svg>
  ),
  'chart': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M2 14h12M4 10v4M8 5v9M12 8v6"/>
    </svg>
  ),
  'query-result': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 6.5h12M2 9.5h12M6 6.5v6M10 6.5v6"/>
    </svg>
  ),
  'workflow-status': (
    <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <circle cx="4" cy="8" r="2"/><circle cx="12" cy="4" r="2"/><circle cx="12" cy="12" r="2"/><path d="M6 7.5L10 4.5M6 8.5L10 11.5"/>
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
  'image': 'Image',
  'video': 'Video',
  'file': 'File',
  'bookmark': 'Bookmark',
  'mermaid': 'Mermaid Diagram',
  'chart': 'Chart',
  'query-result': 'Query Result',
  'workflow-status': 'Workflow Status',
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

        {block?.type === 'image' && (
          <ImageConfig
            settings={block.settings as ImageSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'video' && (
          <VideoConfig
            settings={block.settings as VideoSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'file' && (
          <FileConfig
            settings={block.settings as FileSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'bookmark' && (
          <BookmarkConfig
            settings={block.settings as BookmarkSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'mermaid' && (
          <MermaidConfig
            settings={block.settings as MermaidSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'chart' && (
          <ChartConfig
            settings={block.settings as ChartSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'query-result' && (
          <QueryResultConfig
            settings={block.settings as QueryResultSettings}
            onChange={handleSettingsChange}
          />
        )}

        {block?.type === 'workflow-status' && (
          <WorkflowStatusConfig
            settings={block.settings as WorkflowStatusSettings}
            onChange={handleSettingsChange}
          />
        )}
      </div>
    </div>
  );
}
