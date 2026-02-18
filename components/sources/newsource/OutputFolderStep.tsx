// components/sources/newsource/OutputFolderStep.tsx
// Step 4: Output folder — user names the folder, picks location, validates no duplicates
// Palantir / Windows-style inline validation with red border + error legend

'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';

// ============================================================================
// TYPES
// ============================================================================

interface OutputFolderStepProps {
  serviceName: string;
  sourceName: string;
  userId: string;
  projectLocation: LocationSelection | null;
  outputFolder: OutputFolderInfo | null;
  onOutputFolderChange: (folder: OutputFolderInfo) => void;
}

export interface OutputFolderInfo {
  folderId: string;
  folderName: string;
  folderPath: string;
  projectId: string;
  projectName: string;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function OutputFolderStep({
  serviceName,
  sourceName,
  userId,
  projectLocation,
  outputFolder,
  onOutputFolderChange,
}: OutputFolderStepProps) {
  // ── State ──
  const [folderName, setFolderName] = useState('raw');
  const [isCreating, setIsCreating] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [showForm, setShowForm] = useState(false);

  // ── Duplicate validation ──
  const [duplicateError, setDuplicateError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Check for duplicate folder name when user types
  const checkDuplicate = useCallback(async (name: string) => {
    if (!name.trim() || !projectLocation) {
      setDuplicateError(null);
      return;
    }

    setIsChecking(true);
    try {
      const params = new URLSearchParams({
        userId,
        projectId: projectLocation.projectId,
        ...(projectLocation.folderId && { parentId: projectLocation.folderId }),
      });
      const resp = await fetch(`/api/projects?${params}`);
      if (!resp.ok) throw new Error('Failed to check');
      const data = await resp.json();

      // Check if any sibling file/folder has the same name (case-insensitive)
      const files: { name: string; file_type: string }[] = data.files || [];
      const exists = files.some(
        f => f.name.toLowerCase() === name.trim().toLowerCase()
      );

      setDuplicateError(
        exists ? `Ya existe un elemento llamado "${name.trim()}" en esta ubicación` : null
      );
    } catch {
      setDuplicateError(null); // Don't block on error
    } finally {
      setIsChecking(false);
    }
  }, [userId, projectLocation]);

  // Debounced validation
  const handleNameChange = useCallback((value: string) => {
    setFolderName(value);
    setDuplicateError(null);

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => checkDuplicate(value), 400);
  }, [checkDuplicate]);

  // Cleanup debounce on unmount
  useEffect(() => {
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, []);

  // Auto-focus input when form shows
  useEffect(() => {
    if (showForm) inputRef.current?.focus();
  }, [showForm]);

  // ── Create folder ──
  const handleCreate = async () => {
    if (!projectLocation || !folderName.trim() || duplicateError) return;

    setIsCreating(true);
    try {
      const resp = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: projectLocation.projectId,
          parentId: projectLocation.folderId || null,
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

      onOutputFolderChange({
        folderId: folder.id,
        folderName: folderName.trim(),
        folderPath: `${projectLocation.folderPath}/${folderName.trim()}`,
        projectId: projectLocation.projectId,
        projectName: projectLocation.projectName,
      });

      setShowForm(false);
    } catch (err: any) {
      console.error('[OutputFolderStep] Create error:', err);
      setDuplicateError(err.message || 'Error al crear la carpeta');
    } finally {
      setIsCreating(false);
    }
  };

  // ── Pick existing folder ──
  const handlePickerSelect = (loc: LocationSelection) => {
    // If user selected project root (no folderId), the folderId stays empty
    // DatasetWriter handles null/empty folderId as project root (parent_id: null)
    const selectedFolderId = loc.folderId || '';
    const selectedFolderName = selectedFolderId
      ? (loc.folderPath.split('/').pop() || loc.projectName)
      : loc.projectName;
    const selectedFolderPath = loc.folderPath || `/${loc.projectName}`;

    onOutputFolderChange({
      folderId: selectedFolderId,
      folderName: selectedFolderName,
      folderPath: selectedFolderPath,
      projectId: loc.projectId,
      projectName: loc.projectName,
    });
    setShowPicker(false);
  };

  // ── Validation state ──
  const nameEmpty = !folderName.trim();
  const hasError = !!duplicateError;
  const canCreate = !nameEmpty && !hasError && !isChecking && !isCreating;

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={styles.wizStepContent}>
      <h2 className={styles.wizStepTitle}>Output folder</h2>

      <div className={styles.wizCard}>
        <div className={styles.wizCardHeaderRow}>
          <span className={styles.wizCardHeaderIcon}>📁</span>
          <h4 className={styles.wizCardHeading}>Default output folder for syncs</h4>
        </div>

        {/* ── No project selected ── */}
        {!projectLocation ? (
          <div className={styles.wizOutputEmpty}>
            <div className={styles.wizOutputEmptyIcon}>
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>
            <h5 className={styles.wizOutputEmptyTitle}>Selecciona un proyecto primero</h5>
            <p className={styles.wizOutputEmptyDesc}>
              Debes seleccionar un proyecto en el paso &quot;Nombre y Proyecto&quot; antes de configurar una carpeta de salida.
            </p>
          </div>

        /* ── Folder already set — show result ── */
        ) : outputFolder ? (
          <div className={styles.wizOutputGenerated}>
            <div className={styles.wizOutputFolderRow}>
              <div className={styles.wizOutputFolderInfo}>
                <span className={styles.wizOutputFolderIcon}>📁</span>
                <div className={styles.wizOutputFolderMeta}>
                  <span className={styles.wizOutputFolderName}>{outputFolder.folderName}</span>
                  <span className={styles.wizOutputFolderPath}>{outputFolder.folderPath}</span>
                </div>
              </div>
              <button className={styles.wizOutputChangeBtn} onClick={() => {
                setShowForm(true);
                setFolderName(outputFolder.folderName);
              }}>
                Cambiar
              </button>
            </div>
            <p className={styles.wizOutputFolderHint}>
              Los nuevos syncs depositarán datos en esta carpeta por defecto.
            </p>
          </div>

        /* ── Create form ── */
        ) : showForm ? (
          <div className={styles.ofFormContainer}>
            {/* Location indicator */}
            <div className={styles.ofLocationRow}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ flexShrink: 0 }}>
                <path d="M2 4.5A1.5 1.5 0 013.5 3h3.172a1.5 1.5 0 011.06.44L8.94 4.646A.5.5 0 009.293 4.5H12.5A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5V4.5z" />
              </svg>
              <span className={styles.ofLocationPath}>
                {projectLocation.folderPath || projectLocation.projectName}
              </span>
              <button
                className={styles.ofChangeLocationBtn}
                onClick={() => setShowPicker(true)}
              >
                Cambiar
              </button>
            </div>

            {/* Folder name input */}
            <div className={styles.ofInputGroup}>
              <label className={styles.ofInputLabel}>Nombre de la carpeta</label>
              <div className={`${styles.ofInputWrapper} ${hasError ? styles.ofInputError : ''}`}>
                <input
                  ref={inputRef}
                  type="text"
                  value={folderName}
                  onChange={e => handleNameChange(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && canCreate) handleCreate(); }}
                  className={styles.ofInput}
                  placeholder="ej: raw, output, sync-data…"
                  spellCheck={false}
                  autoComplete="off"
                />
                {isChecking && (
                  <div className={styles.ofSpinner} />
                )}
              </div>

              {/* Error message — Windows/Palantir style */}
              {hasError && (
                <div className={styles.ofErrorMessage}>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0 }}>
                    <circle cx="8" cy="8" r="7" stroke="#c23030" strokeWidth="1.5" />
                    <path d="M8 5v4" stroke="#c23030" strokeWidth="1.5" strokeLinecap="round" />
                    <circle cx="8" cy="11.5" r="0.75" fill="#c23030" />
                  </svg>
                  <span>{duplicateError}</span>
                </div>
              )}
            </div>

            {/* Actions */}
            <div className={styles.ofActions}>
              <button
                className={styles.ofCancelBtn}
                onClick={() => { setShowForm(false); setDuplicateError(null); }}
              >
                Cancelar
              </button>
              <button
                className={styles.ofCreateBtn}
                onClick={handleCreate}
                disabled={!canCreate}
              >
                {isCreating ? 'Creando…' : 'Crear carpeta'}
              </button>
            </div>
          </div>

        /* ── Initial empty state — choose action ── */
        ) : (
          <div className={styles.wizOutputEmpty}>
            <div className={styles.wizOutputEmptyIcon}>
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round">
                <path d="M4 7.5A1.5 1.5 0 015.5 6h4.172a1.5 1.5 0 011.06.44l1.415 1.414a.5.5 0 00.353.146H18.5A1.5 1.5 0 0120 9.5v7a1.5 1.5 0 01-1.5 1.5h-13A1.5 1.5 0 014 16.5V7.5z" />
              </svg>
            </div>
            <h5 className={styles.wizOutputEmptyTitle}>Carpeta de salida por defecto</h5>
            <p className={styles.wizOutputEmptyDesc}>
              Elige dónde se almacenarán los datos sincronizados. Puedes crear una nueva carpeta o seleccionar una existente.
            </p>
            <div className={styles.ofInitActions}>
              <button
                className={styles.ofCreateNewBtn}
                onClick={() => setShowForm(true)}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M8 3v10M3 8h10" />
                </svg>
                Crear nueva carpeta
              </button>
              <button
                className={styles.ofPickExistingBtn}
                onClick={() => setShowPicker(true)}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M2 4.5A1.5 1.5 0 013.5 3h3.172a1.5 1.5 0 011.06.44L8.94 4.646A.5.5 0 009.293 4.5H12.5A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5V4.5z" />
                </svg>
                Seleccionar carpeta existente
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Location picker portal ── */}
      {showPicker && typeof document !== 'undefined' && createPortal(
        <ProjectLocationPicker
          userId={userId}
          title="Seleccionar carpeta de salida"
          onSelect={handlePickerSelect}
          onClose={() => setShowPicker(false)}
        />,
        document.body
      )}
    </div>
  );
}