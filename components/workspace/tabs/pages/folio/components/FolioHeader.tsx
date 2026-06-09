'use client';

import React, { useEffect, useState } from 'react';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import ArtifactBreadcrumb from '@/components/workspace/shared/ArtifactBreadcrumb';
import AppMenuBar from '@/components/workspace/shared/AppMenuBar';
import InlineRename from '@/components/workspace/shared/InlineRename';
import ShareResourceModal from '@/components/workspace/shared/ShareResourceModal';
import FavoriteStar from '@/components/workspace/shared/FavoriteStar';
import { useArtifactFavorite } from '@/lib/projects/useArtifactFavorite';
import type { PipelineContextMenuItem } from '@/components/workspace/tabs/pipelines/PipelineNodeContextMenu';
import styles from '../folio.module.css';

const NOTEPAD_EXPORT_ITEMS: PipelineContextMenuItem[] = [
  { id: 'export-pdf', label: 'Export as PDF…', iconName: 'export' },
  { id: 'export-docx', label: 'Export as DOCX…', iconName: 'download', badge: 'Beta' },
];

interface DocData {
  id?: string;
  name: string;
  project_name?: string;
  project_id?: string;
  folder_name?: string;
  parent_id?: string | null;
}

export interface FolioHeaderProps {
  doc: DocData;
  onBack: () => void;
  /** File ▸ New notepad — returns home and opens the Save modal. */
  onNew?: () => void;
  /** File ▸ Rename — persist the new name. Throws on failure. */
  onRename?: (next: string) => Promise<void> | void;
  /** Live uniqueness check for the rename input (red-X / green-tick). */
  checkRenameAvailable?: (next: string) => Promise<boolean>;
  /** File ▸ Move — opens the relocate dialog (hosted by PageTab). */
  onMove?: () => void;
  /** Current trash state — drives the Move-to-trash / Restore toggle. */
  trashed?: boolean;
  /** File ▸ Move to trash — opens the confirm (hosted by PageTab). */
  onTrash?: () => void;
  /** File ▸ Restore from trash — opens the confirm (hosted by PageTab). */
  onRestore?: () => void;
  onNavigate?: (nav: any) => void;
  /** Breadcrumb deep-link — opens Project & Files at the project root or a folder. */
  onOpenInFiles?: (projectId: string, folderId?: string | null) => void;
  starred: boolean;
  setStarred: React.Dispatch<React.SetStateAction<boolean>>;
  readOnly?: boolean;
  saveStatus: 'saved' | 'saving' | 'unsaved';
  editMode: 'editing' | 'viewing';
  setShowShareModal: (v: boolean) => void;
  /** File ▸ Export as PDF / DOCX — opens the Notepad Export dialog. */
  onExport?: (format: 'pdf' | 'docx') => void;
}

export const FolioHeader: React.FC<FolioHeaderProps> = ({
  doc,
  onBack,
  onNew,
  onRename,
  checkRenameAvailable,
  onMove,
  trashed,
  onTrash,
  onRestore,
  onNavigate,
  onOpenInFiles,
  starred,
  setStarred,
  readOnly,
  saveStatus,
  editMode,
  setShowShareModal,
  onExport,
}) => {
  const [renaming, setRenaming] = useState(false);
  const [sharing, setSharing] = useState(false);
  // Never carry rename / share state across documents.
  useEffect(() => { setRenaming(false); setSharing(false); }, [doc.name]);
  // Favourite (pinned) — shared by the top-bar star + File ▸ Favorite item.
  const fav = useArtifactFavorite(doc.id, { initialPinned: starred, onChange: setStarred });
  return (
    <>
    <AppTopBar
      icon="document"
      iconColor="#FBBF24"
      onIconClick={onBack}
      multiRow
      content={
        <>
          {/* ROW 1 — breadcrumb + actions */}
          <div className={styles.breadcrumb}>
            <ArtifactBreadcrumb
              fileId={doc.id}
              name={doc.name}
              fallbackRoot="Notepad"
              onOpenInFiles={onOpenInFiles}
              onRootClick={onBack}
              renameNode={onRename && renaming ? (
                <InlineRename
                  value={doc.name}
                  onSubmit={onRename}
                  onClose={() => setRenaming(false)}
                  checkAvailability={checkRenameAvailable}
                  width={220}
                />
              ) : undefined}
              trailing={doc.id ? <FavoriteStar pinned={fav.pinned} onToggle={fav.toggle} /> : undefined}
            />

            <div className={styles.headerActions}>
              {readOnly ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 8px', background: 'rgba(251,191,36,0.1)', color: '#D97706', borderRadius: 4, fontSize: 11, fontWeight: 600 }}>
                  <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                  View only
                </div>
              ) : (
                <>
                  <div className={styles.statusDot} style={{ background: saveStatus === 'saved' ? '#238551' : saveStatus === 'saving' ? '#d4a82a' : '#8E8E93' }} />
                  <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', marginRight: 4 }}>
                    {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'unsaved' ? 'Unsaved' : 'Saved'}
                  </span>
                  <button className={styles.statusBtn}>
                    <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 12l3-1L13 3a1.4 1.4 0 00-2-2L3 9l-1 3z" /></svg>
                    {editMode === 'editing' ? 'Editing' : 'Viewing'} <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 6l4 4 4-4" /></svg>
                  </button>
                  <button className={styles.statusBtn}>Actions <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 6l4 4 4-4" /></svg></button>
                </>
              )}
              <button className={styles.statusBtn} onClick={() => setShowShareModal(true)}>Share</button>
            </div>
          </div>

          {/* ROW 2 — File / Help menus (shared AppMenuBar) */}
          <div className={styles.menuBar}>
            <AppMenuBar
              resourceNoun="notepad"
              pathLabel={[doc.project_name, doc.folder_name, doc.name].filter(Boolean).join(' / ')}
              fileId={doc.id}
              onNew={onNew ?? onBack}
              onOpen={onBack}
              onRename={onRename ? () => setRenaming(true) : undefined}
              onMove={onMove}
              onShare={doc.id ? () => setSharing(true) : undefined}
              favorite={fav.pinned}
              onToggleFavorite={doc.id ? fav.toggle : undefined}
              trashed={trashed}
              onTrash={onTrash}
              onRestore={onRestore}
              extraFileItems={NOTEPAD_EXPORT_ITEMS}
              onAction={(id) => {
                if (id === 'share') setShowShareModal(true);
                else if (id === 'export-pdf') onExport?.('pdf');
                else if (id === 'export-docx') onExport?.('docx');
              }}
            />
          </div>
        </>
      }
    />
    {sharing && doc.id && (
      <ShareResourceModal
        fileId={doc.id}
        name={doc.name}
        fileType="page"
        onClose={() => setSharing(false)}
      />
    )}
    </>
  );
};
