// components/workspace/tabs/canvas/outputfolder/WorkflowOutputFolderModal.tsx
/**
 * Workflow Output Folder Modal — Palantir Foundry style
 *
 * Shown when user clicks "New workflow". They must pick or create a real
 * project_files folder before the workflow instance(s) get created inside it.
 *
 * Uses ProjectLocationPicker for the "pick existing" flow, and inline
 * form + /api/projects POST for the "create new" flow.
 */

'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import styles from './outputfolder.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface WorkflowFolderResult {
  folderId: string;
  folderName: string;
  folderPath: string;
  projectId: string;
  projectName: string;
}

interface WorkflowOutputFolderModalProps {
  userId: string;
  /** Called when user clicks "Abrir proyecto" — navigates to folder view */
  onConfirm: (folder: WorkflowFolderResult) => void;
  /** Called immediately when folder is created/selected — even before user clicks Abrir.
   *  Use this to register the project in Home so it appears even if user dismisses the modal. */
  onCreated?: (folder: WorkflowFolderResult) => void;
  onClose: () => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function WorkflowOutputFolderModal({
  userId,
  onConfirm,
  onCreated,
  onClose,
}: WorkflowOutputFolderModalProps) {
  // ── State ──
  type Mode = 'choose' | 'create' | 'pick' | 'done';
  const [mode, setMode] = useState<Mode>('choose');

  // Project selection (for create mode)
  const [project, setProject] = useState<LocationSelection | null>(null);
  const [showProjectPicker, setShowProjectPicker] = useState(false);

  // Folder name
  const [folderName, setFolderName] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  // Validation
  const [duplicateError, setDuplicateError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Result
  const [result, setResult] = useState<WorkflowFolderResult | null>(null);

  // ── Auto-focus input ──
  useEffect(() => {
    if (mode === 'create') {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [mode, project]);

  // ── Cleanup debounce ──
  useEffect(() => {
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, []);

  // ── Check duplicate ──
  const checkDuplicate = useCallback(async (name: string) => {
    if (!name.trim() || !project) {
      setDuplicateError(null);
      return;
    }
    setIsChecking(true);
    try {
      const params = new URLSearchParams({
        userId,
        projectId: project.projectId,
        ...(project.folderId && { parentId: project.folderId }),
      });
      const resp = await fetch(`/api/projects?${params}`);
      if (!resp.ok) throw new Error('check failed');
      const data = await resp.json();
      const files: { name: string }[] = data.files || [];
      const exists = files.some(f => f.name.toLowerCase() === name.trim().toLowerCase());
      setDuplicateError(exists ? `Ya existe "${name.trim()}" en esta ubicación` : null);
    } catch {
      setDuplicateError(null);
    } finally {
      setIsChecking(false);
    }
  }, [userId, project]);

  const handleNameChange = useCallback((value: string) => {
    setFolderName(value);
    setDuplicateError(null);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => checkDuplicate(value), 400);
  }, [checkDuplicate]);

  // ── Create folder ──
  const handleCreate = async () => {
    if (!project || !folderName.trim() || duplicateError) return;
    setIsCreating(true);
    try {
      const resp = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: project.projectId,
          parentId: project.folderId || null,
          name: folderName.trim(),
          fileType: 'folder',
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to create folder');
      }
      const data = await resp.json();
      const folder = data.file;
      const res: WorkflowFolderResult = {
        folderId: folder.id,
        folderName: folderName.trim(),
        folderPath: `${project.folderPath}/${folderName.trim()}`,
        projectId: project.projectId,
        projectName: project.projectName,
      };
      setResult(res);
      setMode('done');
      // Notify parent immediately — project appears in Home even if modal is dismissed
      onCreated?.(res);
    } catch (err: any) {
      setDuplicateError(err.message || 'Error al crear la carpeta');
    } finally {
      setIsCreating(false);
    }
  };

  // ── Pick existing ──
  const handlePickerSelect = (loc: LocationSelection) => {
    const selectedFolderId = loc.folderId || '';
    const selectedFolderName = selectedFolderId
      ? (loc.folderPath.split('/').pop() || loc.projectName)
      : loc.projectName;
    const selectedFolderPath = loc.folderPath || `/${loc.projectName}`;

    const res: WorkflowFolderResult = {
      folderId: selectedFolderId,
      folderName: selectedFolderName,
      folderPath: selectedFolderPath,
      projectId: loc.projectId,
      projectName: loc.projectName,
    };
    setResult(res);
    setMode('done');
    setShowProjectPicker(false);
    // Notify parent immediately
    onCreated?.(res);
  };

  // ── Project selected for create mode ──
  const handleProjectSelect = (loc: LocationSelection) => {
    setProject(loc);
    setShowProjectPicker(false);
  };

  // ── Validation ──
  const nameEmpty = !folderName.trim();
  const hasError = !!duplicateError;
  const canCreate = !nameEmpty && !hasError && !isChecking && !isCreating && !!project;

  // ── Path preview ──
  const previewPath = project
    ? `${project.folderPath}/${folderName.trim() || '…'}`
    : '';

  // ============================================================================
  // RENDER
  // ============================================================================

  const modal = (
    <div className={styles.overlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>

        {/* ── Header ── */}
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <div className={styles.headerIcon}>
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                <path d="M2 5.5A1.5 1.5 0 013.5 4h3.172a1 1 0 01.707.293L8.586 5.5H14.5A1.5 1.5 0 0116 7v6.5a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 012 13.5V5.5z" />
              </svg>
            </div>
            <div>
              <div className={styles.headerTitle}>Nuevo Workflow</div>
              <div className={styles.headerSub}>Selecciona una carpeta de salida para este workflow</div>
            </div>
          </div>
          <button className={styles.closeBtn} onClick={onClose}>✕</button>
        </div>

        {/* ── Body ── */}
        <div className={styles.body}>

          {/* ── Choose mode ── */}
          {mode === 'choose' && (
            <>
              <div className={styles.section}>
                <span className={styles.sectionLabel}>¿Dónde guardar el workflow?</span>
                <div className={styles.optionBtns}>
                  <button className={styles.optionBtn} onClick={() => setMode('create')}>
                    <div className={styles.optionBtnIcon}>
                      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                        <path d="M8 3v10M3 8h10" />
                      </svg>
                    </div>
                    <span className={styles.optionBtnLabel}>Crear nueva carpeta</span>
                    <span className={styles.optionBtnHint}>
                      Crea una carpeta dentro de un proyecto existente
                    </span>
                  </button>
                  <button className={styles.optionBtn} onClick={() => { setMode('pick'); setShowProjectPicker(true); }}>
                    <div className={styles.optionBtnIcon}>
                      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                        <path d="M2 5.5A1.5 1.5 0 013.5 4h3.172a1 1 0 01.707.293L8.586 5.5H14.5A1.5 1.5 0 0116 7v6.5a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 012 13.5V5.5z" />
                      </svg>
                    </div>
                    <span className={styles.optionBtnLabel}>Seleccionar existente</span>
                    <span className={styles.optionBtnHint}>
                      Usa una carpeta que ya existe en tus proyectos
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* ── Create mode ── */}
          {mode === 'create' && (
            <>
              {/* Project selector */}
              <div className={styles.section}>
                <span className={styles.sectionLabel}>Proyecto</span>
                <div className={styles.projectSelector} onClick={() => setShowProjectPicker(true)}>
                  <div className={styles.projectSelectorIcon}>
                    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <rect x="3" y="3" width="12" height="12" rx="2" />
                      <path d="M3 7h12" />
                    </svg>
                  </div>
                  {project ? (
                    <div className={styles.projectSelectorInfo}>
                      <div className={styles.projectSelectorName}>{project.projectName}</div>
                      <div className={styles.projectSelectorPath}>{project.folderPath}</div>
                    </div>
                  ) : (
                    <span className={styles.projectSelectorPlaceholder}>Seleccionar proyecto…</span>
                  )}
                  <svg className={styles.projectSelectorChevron} width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                    <path d="M6 4l4 4-4 4" />
                  </svg>
                </div>
              </div>

              {/* Folder name */}
              <div className={styles.section}>
                <div className={styles.inputGroup}>
                  <label className={styles.inputLabel}>Nombre de la carpeta</label>
                  <div className={`${styles.inputWrapper} ${hasError ? styles.inputError : ''}`}>
                    <input
                      ref={inputRef}
                      type="text"
                      value={folderName}
                      onChange={e => handleNameChange(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter' && canCreate) handleCreate(); }}
                      className={styles.input}
                      placeholder="ej: mi-workflow, pipeline-datos…"
                      spellCheck={false}
                      autoComplete="off"
                    />
                    {isChecking && <div className={styles.inputSpinner} />}
                  </div>

                  {hasError && (
                    <div className={styles.errorMsg}>
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0 }}>
                        <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
                        <path d="M8 5v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                        <circle cx="8" cy="11.5" r="0.75" fill="currentColor" />
                      </svg>
                      <span>{duplicateError}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Path preview */}
              {project && folderName.trim() && (
                <div className={styles.pathPreview}>
                  <svg className={styles.pathPreviewIcon} width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                    <path d="M2 4.5A1.5 1.5 0 013.5 3h3.172a1.5 1.5 0 011.06.44L8.94 4.646A.5.5 0 009.293 4.5H12.5A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5V4.5z" />
                  </svg>
                  <span className={styles.pathPreviewText}>{previewPath}</span>
                </div>
              )}
            </>
          )}

          {/* ── Pick mode (waiting for picker) ── */}
          {mode === 'pick' && !result && (
            <div className={styles.section}>
              <span className={styles.sectionLabel}>Selecciona una carpeta existente</span>
              <p style={{ fontSize: '12.5px', color: 'var(--ws-text-tertiary)', margin: '8px 0' }}>
                Navega por tus proyectos y selecciona la carpeta donde vivirá este workflow.
              </p>
              <button
                className={styles.cancelBtn}
                style={{ marginTop: 8 }}
                onClick={() => { setMode('choose'); setShowProjectPicker(false); }}
              >
                ← Volver
              </button>
            </div>
          )}

          {/* ── Done ── */}
          {mode === 'done' && result && (
            <div className={styles.section}>
              <span className={styles.sectionLabel}>Carpeta seleccionada</span>
              <div className={styles.successRow}>
                <div className={styles.successIcon}>
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3.5 8.5l3 3 6-6" />
                  </svg>
                </div>
                <div className={styles.successInfo}>
                  <div className={styles.successName}>{result.folderName}</div>
                  <div className={styles.successPath}>{result.folderPath}</div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ── Footer ── */}
        <div className={styles.footer}>
          {mode === 'create' && (
            <>
              <button className={styles.cancelBtn} onClick={() => { setMode('choose'); setDuplicateError(null); setFolderName(''); setProject(null); }}>
                ← Volver
              </button>
              <button className={styles.createBtn} onClick={handleCreate} disabled={!canCreate}>
                {isCreating ? 'Creando…' : 'Crear carpeta'}
              </button>
            </>
          )}

          {mode === 'done' && result && (
            <>
              <button className={styles.cancelBtn} onClick={onClose}>Cancelar</button>
              <button className={styles.createBtn} onClick={() => onConfirm(result)}>
                Abrir proyecto →
              </button>
            </>
          )}

          {mode === 'choose' && (
            <button className={styles.cancelBtn} onClick={onClose}>Cancelar</button>
          )}
        </div>
      </div>

    </div>
  );

  if (typeof document === 'undefined') return null;

  return (
    <>
      {createPortal(modal, document.body)}
      {/* ── Project Location Picker — portaled separately so it stacks above the modal ── */}
      {showProjectPicker && createPortal(
        <div style={{ position: 'relative', zIndex: 10001 }}>
          <ProjectLocationPicker
            userId={userId}
            title={mode === 'pick' ? 'Seleccionar carpeta de salida' : 'Seleccionar proyecto'}
            onSelect={mode === 'pick' ? handlePickerSelect : handleProjectSelect}
            onClose={() => setShowProjectPicker(false)}
          />
        </div>,
        document.body
      )}
    </>
  );
}