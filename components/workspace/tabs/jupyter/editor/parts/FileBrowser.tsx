// ═══════════════════════════════════════════════════════════════════
// parts/FileBrowser.tsx — JupyterLab-style file browser column.
// Toolbar (+ / new folder / upload / refresh / filter) + breadcrumb
// + list of files in the current notebook folder.
// Real CRUD operations are stubbed; visual structure only.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import Image from 'next/image';
import styles from './fileBrowser.module.css';

export interface BrowserFile {
  id: string;
  name: string;
  kind: 'notebook' | 'folder' | 'file';
  updatedAt: string;
}

interface Props {
  folderName: string;
  files: BrowserFile[];
  selectedId?: string;
  onOpen?: (file: BrowserFile) => void;
  onNewLauncher?: () => void;
}

function timeAgo(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60000) return `${Math.max(1, Math.floor(d / 1000))}s ago`;
  if (d < 3600000) return `${Math.floor(d / 60000)}m ago`;
  if (d < 86400000) return `${Math.floor(d / 3600000)}h ago`;
  return `${Math.floor(d / 86400000)}d ago`;
}

export default function FileBrowser({ folderName, files, selectedId, onOpen, onNewLauncher }: Props) {
  return (
    <aside className={styles.panel}>
      {/* Toolbar */}
      <div className={styles.toolbar}>
        <button
          className={`${styles.toolBtn} ${styles.toolBtnPrimary}`}
          title="New launcher"
          onClick={onNewLauncher}
          type="button"
        >
          <PlusIcon />
        </button>
        <button className={styles.toolBtn} title="New folder">
          <NewFolderIcon />
        </button>
        <button className={styles.toolBtn} title="Upload files">
          <UploadIcon />
        </button>
        <button className={styles.toolBtn} title="Refresh file list">
          <RefreshIcon />
        </button>
        <span className={styles.toolSpacer} />
        <button className={styles.toolBtn} title="Filter files by name">
          <FilterIcon />
        </button>
      </div>

      {/* Breadcrumb */}
      <div className={styles.breadcrumb}>
        <span className={styles.breadcrumbHome} title="Home">
          <FolderHomeIcon />
        </span>
        <span className={styles.breadcrumbSep}>/</span>
        <span className={styles.breadcrumbItem}>{folderName}</span>
        <span className={styles.breadcrumbSep}>/</span>
      </div>

      {/* Header */}
      <div className={styles.header}>
        <span className={styles.headerName}>
          Name
          <ChevronUpIcon />
        </span>
        <span className={styles.headerModified}>Modified</span>
      </div>

      {/* List */}
      <div className={styles.list}>
        {files.length === 0 ? (
          <div className={styles.empty}>This folder is empty.</div>
        ) : (
          files.map(f => (
            <div
              key={f.id}
              className={`${styles.row} ${selectedId === f.id ? styles.rowSelected : ''}`}
              onClick={() => onOpen?.(f)}
              onDoubleClick={() => onOpen?.(f)}
            >
              <span className={styles.rowDot}>•</span>
              <span className={styles.rowIcon}>
                {f.kind === 'notebook'
                  ? <Image src="/logos/notebook1.png" alt="" width={16} height={16} quality={100} />
                  : f.kind === 'folder'
                    ? <FolderIcon />
                    : <FileIcon />
                }
              </span>
              <span className={styles.rowName}>{f.name}</span>
              <span className={styles.rowModified}>{timeAgo(f.updatedAt)}</span>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}

// ─────────────────────────────────────────────────────────────────
// ICONS
// ─────────────────────────────────────────────────────────────────

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function NewFolderIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 4.5C2 4.22 2.22 4 2.5 4h3l1.3 1.3H13.5c.28 0 .5.22.5.5V12c0 .55-.45 1-1 1H3c-.55 0-1-.45-1-1V4.5z" />
      <path d="M11 7v3M9.5 8.5h3" />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 11V3M5 6l3-3 3 3" />
      <path d="M3 11v1.5C3 13.33 3.67 14 4.5 14h7c.83 0 1.5-.67 1.5-1.5V11" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 8a6 6 0 11-1.76-4.24" />
      <path d="M14 3v3h-3" />
    </svg>
  );
}

function FilterIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 3.5h11l-4.2 5.6V13l-2.6 1V9.1L2.5 3.5z" />
    </svg>
  );
}

function FolderHomeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 4.5C2 4.22 2.22 4 2.5 4h3l1.3 1.3H13.5c.28 0 .5.22.5.5V12c0 .55-.45 1-1 1H3c-.55 0-1-.45-1-1V4.5z" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="#d4a82a" stroke="none">
      <path d="M2 4.5C2 4.22 2.22 4 2.5 4h3l1.3 1.3H13.5c.28 0 .5.22.5.5V12c0 .55-.45 1-1 1H3c-.55 0-1-.45-1-1V4.5z" />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 2H4.5C4.22 2 4 2.22 4 2.5v11c0 .28.22.5.5.5h7c.28 0 .5-.22.5-.5V5L9 2z" />
      <path d="M9 2v3h3" />
    </svg>
  );
}

function ChevronUpIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7.5l3-3 3 3" />
    </svg>
  );
}
