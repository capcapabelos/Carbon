'use client';

import React from 'react';
import styles from '../folio.module.css';

interface DocData {
  name: string;
  project_name?: string;
  project_id?: string;
  folder_name?: string;
  parent_id?: string | null;
}

export interface FolioHeaderProps {
  doc: DocData;
  onBack: () => void;
  onNavigate?: (nav: any) => void;
  starred: boolean;
  setStarred: React.Dispatch<React.SetStateAction<boolean>>;
  readOnly?: boolean;
  saveStatus: 'saved' | 'saving' | 'unsaved';
  editMode: 'editing' | 'viewing';
  setShowShareModal: (v: boolean) => void;
}

export const FolioHeader: React.FC<FolioHeaderProps> = ({
  doc,
  onBack,
  onNavigate,
  starred,
  setStarred,
  readOnly,
  saveStatus,
  editMode,
  setShowShareModal
}) => {
  return (
    <>
      {/* BREADCRUMB */}
      <div className={styles.breadcrumb}>
        <svg className={styles.breadcrumbLogo} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" onClick={onBack}>
          <rect x="3" y="3" width="14" height="14" rx="2" /><path d="M3 7h14" />
        </svg>
        <span className={styles.breadcrumbSep}>›</span>
        {doc.project_name && (
          <>
            <span className={styles.breadcrumbLink} onClick={() => {
              if (onNavigate && doc.project_id) {
                onNavigate({ type: 'project', projectId: doc.project_id, itemId: doc.project_id, name: doc.project_name || '' });
              } else {
                onBack();
              }
            }}>{doc.project_name}</span>
            <span className={styles.breadcrumbSep}>›</span>
          </>
        )}
        {doc.folder_name && (
          <>
            <span className={styles.breadcrumbLink} onClick={() => {
              if (onNavigate && doc.project_id && doc.parent_id) {
                onNavigate({ type: 'folder', projectId: doc.project_id, itemId: doc.parent_id, name: doc.folder_name || '', projectName: doc.project_name });
              } else {
                onBack();
              }
            }}>{doc.folder_name}</span>
            <span className={styles.breadcrumbSep}>›</span>
          </>
        )}
        <span className={styles.breadcrumbCurrent}>
          {doc.name}
          <svg className={`${styles.breadcrumbStar} ${starred ? styles.breadcrumbStarActive : ''}`} viewBox="0 0 16 16" fill={starred ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.2" onClick={() => setStarred(p => !p)}>
            <path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" />
          </svg>
        </span>
      </div>

      {/* MENU BAR */}
      <div className={styles.menuBar}>
        <button className={styles.menuItem}>File <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 6l4 4 4-4" /></svg></button>
        <button className={styles.menuItem}>View <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 6l4 4 4-4" /></svg></button>
        <button className={styles.menuItem}>Help <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 6l4 4 4-4" /></svg></button>
        <div className={styles.menuSpacer} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 12 }}>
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
    </>
  );
};
