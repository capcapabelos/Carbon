// components/workspace/tabs/projects/ProjectLocationPicker.tsx
/**
 * Project Location Picker — browse real projects & folders
 *
 * Shared modal used by NameLocationStep, SyncPanel, and any UI that needs
 * to let the user pick a project + folder location.
 * Fetches from /api/projects to show real project hierarchy.
 *
 * Usage:
 *   <ProjectLocationPicker
 *     userId="user_xxx"
 *     onSelect={({ projectId, projectName, folderId, folderPath }) => { ... }}
 *     onClose={() => setShowPicker(false)}
 *   />
 */

'use client';

import React, { useState, useCallback, useEffect } from 'react';
import styles from './projects.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

// ============================================================================
// TYPES
// ============================================================================

export interface LocationSelection {
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;   // e.g. "/My Project/raw" or "/My Project"
}

interface ProjectLocationPickerProps {
  userId: string;
  onSelect: (location: LocationSelection) => void;
  onClose: () => void;
  title?: string;
  /** When set, the picker skips the project-list view and lands the
   *  user inside this project's root straight away. The breadcrumb's
   *  "Proyectos" link is suppressed so the user can't navigate out.
   *  Used by callers that already know the target project (e.g. the
   *  deploy panel — the output folder MUST live in the pipeline's
   *  project for the server-side validator to accept it). */
  restrictToProjectId?: string;
  restrictToProjectName?: string;
}

interface SimpleProject {
  id: string;
  name: string;
  description: string;
  space: string;
}

interface SimpleFile {
  id: string;
  name: string;
  type: string;
  parent_id: string | null;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ProjectLocationPicker({
  userId, onSelect, onClose, title = 'Seleccionar ubicación',
  restrictToProjectId, restrictToProjectName,
}: ProjectLocationPickerProps) {
  const [projects, setProjects] = useState<SimpleProject[]>([]);
  const [files, setFiles] = useState<SimpleFile[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Navigation state — when the caller restricts to a project we
  // seed the project selection from the prop so the user lands
  // straight inside it instead of seeing the project-list step.
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    restrictToProjectId ?? null,
  );
  const [selectedProjectName, setSelectedProjectName] = useState(
    restrictToProjectName ?? '',
  );
  const [folderStack, setFolderStack] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const isRestricted = !!restrictToProjectId;

  // ── Fetch projects (root view) ──
  const fetchProjects = useCallback(async () => {
    if (!userId) {
      console.warn('[LocationPicker] No userId provided, cannot fetch projects');
      setProjects([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const resp = await fetch(`/api/projects?userId=${userId}`);
      if (!resp.ok) {
        console.error('[LocationPicker] Fetch projects failed:', resp.status);
        setProjects([]);
        return;
      }
      const data = await resp.json();
      console.log('[LocationPicker] Fetched projects:', data.projects?.length);
      setProjects(data.projects || []);
    } catch (err) {
      console.error('[LocationPicker] Fetch error:', err);
      setProjects([]);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  // ── Fetch files inside a project/folder ──
  const fetchFiles = useCallback(async (projectId: string, parentId: string | null) => {
    setIsLoading(true);
    try {
      let url = `/api/projects?userId=${userId}&projectId=${projectId}`;
      if (parentId) url += `&parentId=${parentId}`;
      const resp = await fetch(url);
      if (!resp.ok) { setFiles([]); return; }
      const data = await resp.json();
      // Only show folders
      setFiles((data.files || []).filter((f: SimpleFile) => f.type === 'folder'));
    } catch {
      setFiles([]);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!selectedProjectId) {
      fetchProjects();
    } else {
      const parentId = folderStack.length > 0 ? folderStack[folderStack.length - 1].id : null;
      fetchFiles(selectedProjectId, parentId);
    }
  }, [selectedProjectId, folderStack, fetchProjects, fetchFiles]);

  // ── Navigate into project ──
  const handleOpenProject = (p: SimpleProject) => {
    setSelectedProjectId(p.id);
    setSelectedProjectName(p.name);
    setFolderStack([]);
    setSelectedItemId(null);
  };

  // ── Navigate into folder ──
  const handleOpenFolder = (f: SimpleFile) => {
    setFolderStack(prev => [...prev, { id: f.id, name: f.name }]);
    setSelectedItemId(null);
  };

  // ── Breadcrumb navigation ──
  const handleGoRoot = () => {
    setSelectedProjectId(null);
    setSelectedProjectName('');
    setFolderStack([]);
    setSelectedItemId(null);
  };

  const handleGoProject = () => {
    setFolderStack([]);
    setSelectedItemId(null);
  };

  const handleGoBreadcrumb = (index: number) => {
    setFolderStack(prev => prev.slice(0, index + 1));
    setSelectedItemId(null);
  };

  // ── Current path string ──
  const currentPath = selectedProjectId
    ? `/${selectedProjectName}${folderStack.map(f => `/${f.name}`).join('')}`
    : '/';

  // ── Confirm selection ──
  const handleConfirm = () => {
    if (!selectedProjectId) return;

    // If a folder is selected, use it; otherwise use current location
    const folderId = selectedItemId || (folderStack.length > 0 ? folderStack[folderStack.length - 1].id : null);
    let folderPath = `/${selectedProjectName}`;
    if (folderStack.length > 0) {
      folderPath += folderStack.map(f => `/${f.name}`).join('');
    }
    if (selectedItemId) {
      const selectedFolder = files.find(f => f.id === selectedItemId);
      if (selectedFolder) folderPath += `/${selectedFolder.name}`;
    }

    onSelect({
      projectId: selectedProjectId,
      projectName: selectedProjectName,
      folderId,
      folderPath,
    });
  };

  return (
    <div className={styles.locPickerOverlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.locPicker}>
        {/* Header */}
        <div className={styles.locPickerHeader}>
          <span className={styles.locPickerTitle}>{title}</span>
          <button className={styles.locPickerClose} onClick={onClose}>✕</button>
        </div>

        {/* Breadcrumb */}
        <div className={styles.locPickerBreadcrumb}>
          {!isRestricted && (
            <>
              <span
                className={selectedProjectId ? styles.locPickerBreadcrumbLink : styles.locPickerBreadcrumbCurrent}
                onClick={selectedProjectId ? handleGoRoot : undefined}
              >
                Proyectos
              </span>
              {selectedProjectId && <span style={{ margin: '0 2px' }}>›</span>}
            </>
          )}

          {selectedProjectId && (
            <span
              className={folderStack.length > 0 ? styles.locPickerBreadcrumbLink : styles.locPickerBreadcrumbCurrent}
              onClick={folderStack.length > 0 ? handleGoProject : undefined}
            >
              {selectedProjectName}
            </span>
          )}

          {folderStack.map((folder, i) => (
            <React.Fragment key={folder.id}>
              <span style={{ margin: '0 2px' }}>›</span>
              <span
                className={i < folderStack.length - 1 ? styles.locPickerBreadcrumbLink : styles.locPickerBreadcrumbCurrent}
                onClick={i < folderStack.length - 1 ? () => handleGoBreadcrumb(i) : undefined}
              >
                {folder.name}
              </span>
            </React.Fragment>
          ))}
        </div>

        {/* List */}
        <div className={styles.locPickerList}>
          {isLoading ? (
            <div className={styles.locPickerLoading}>
              <div className={styles.spinner} />
              Cargando…
            </div>
          ) : !selectedProjectId ? (
            // ── Projects list ──
            projects.length === 0 ? (
              <div className={styles.locPickerEmpty}>
                No hay proyectos. Crea uno primero desde la pestaña Files.
              </div>
            ) : (
              projects.map(p => (
                <div
                  key={p.id}
                  className={styles.locPickerItem}
                  onDoubleClick={() => handleOpenProject(p)}
                  onClick={() => { handleOpenProject(p); }}
                >
                  <span className={styles.locPickerItemIcon}>{renderIconByName('projects', 18, '#E8A838')}</span>
                  <div className={styles.locPickerItemInfo}>
                    <div className={styles.locPickerItemName}>{p.name}</div>
                    {p.description && <div className={styles.locPickerItemDesc}>{p.description}</div>}
                  </div>
                  <svg className={styles.locPickerItemArrow} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M4.5 2.5l4 3.5-4 3.5" />
                  </svg>
                </div>
              ))
            )
          ) : (
            // ── Folders inside project ──
            files.length === 0 ? (
              <div className={styles.locPickerEmpty}>
                Sin subcarpetas aquí. Puedes seleccionar esta ubicación.
              </div>
            ) : (
              files.map(f => (
                <div
                  key={f.id}
                  className={`${styles.locPickerItem} ${selectedItemId === f.id ? styles.locPickerItemSelected : ''}`}
                  onClick={() => setSelectedItemId(selectedItemId === f.id ? null : f.id)}
                  onDoubleClick={() => handleOpenFolder(f)}
                >
                  <span className={styles.locPickerItemIcon}>{renderIconByName('folder-open', 18, '#E8A838')}</span>
                  <div className={styles.locPickerItemInfo}>
                    <div className={styles.locPickerItemName}>{f.name}</div>
                  </div>
                  <svg className={styles.locPickerItemArrow} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M4.5 2.5l4 3.5-4 3.5" />
                  </svg>
                </div>
              ))
            )
          )}
        </div>

        {/* Footer */}
        <div className={styles.locPickerFooter}>
          <span className={styles.locPickerPath}>{currentPath}</span>
          <button
            className={styles.locPickerSelectBtn}
            onClick={handleConfirm}
            disabled={!selectedProjectId}
          >
            Seleccionar
          </button>
        </div>
      </div>
    </div>
  );
}
