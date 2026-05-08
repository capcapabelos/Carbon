'use client';

// components/workspace/tabs/jupyter/branches/CreateBranchModal.tsx
//
// Dialog for creating a new branch. Wires to:
//   POST /api/notebooks/:id/branches
//   body: { name, description?, parentBranchId? }
//
// Error handling:
//   BRANCH_NAME_TAKEN (409)    → "A branch with this name already exists"
//   BRANCH_NAME_INVALID (400)  → shown under the name field
//   Other errors               → shown in a banner

import React, { useEffect, useRef, useState } from 'react';
import type { WorkspaceBranchDTO } from '@/lib/branches/types';
import styles from './branches.module.css';

interface CreateBranchModalProps {
  notebookId: string;
  /** Currently active branch — used as default fork-from option. */
  currentBranchId: string | null;
  /** All active branches — populates the "Fork from" dropdown. */
  branches: WorkspaceBranchDTO[];
  onClose: () => void;
  onCreated: (branch: WorkspaceBranchDTO) => void;
}

export default function CreateBranchModal({
  notebookId,
  currentBranchId,
  branches,
  onClose,
  onCreated,
}: CreateBranchModalProps) {
  const [name, setName]               = useState('');
  const [description, setDescription] = useState('');
  const [parentId, setParentId]       = useState(currentBranchId ?? '');
  const [submitting, setSubmitting]   = useState(false);
  const [nameError, setNameError]     = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { nameRef.current?.focus(); }, []);

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setNameError(null);
    setGlobalError(null);

    const trimmedName = name.trim();
    if (!trimmedName) { setNameError('Branch name is required'); return; }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/notebooks/${notebookId}/branches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          description: description.trim() || undefined,
          parentBranchId: parentId || undefined,
        }),
      });

      const body = await res.json().catch(() => ({} as Record<string, unknown>));

      if (!res.ok) {
        const code = body?.error as string | undefined;
        const msg  = body?.message as string | undefined;

        if (res.status === 409 && code === 'BRANCH_NAME_TAKEN') {
          setNameError('A branch with this name already exists');
        } else if (res.status === 400 && code === 'BRANCH_NAME_INVALID') {
          setNameError(msg ?? 'Invalid branch name');
        } else {
          setGlobalError(msg ?? `Error ${res.status}`);
        }
        return;
      }

      onCreated(body.branch as WorkspaceBranchDTO);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={styles.overlay} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal}>
        <h2 className={styles.modalTitle}>New branch</h2>

        <form onSubmit={handleSubmit} noValidate>
          {/* Branch name */}
          <div className={styles.field}>
            <label htmlFor="branch-name" className={styles.label}>
              Branch name <span style={{ color: '#f87171' }}>*</span>
            </label>
            <input
              id="branch-name"
              ref={nameRef}
              type="text"
              className={`${styles.input} ${nameError ? styles.inputError : ''}`}
              placeholder="e.g. feature/my-analysis"
              value={name}
              onChange={(e) => { setName(e.target.value); setNameError(null); }}
              disabled={submitting}
            />
            {nameError && <div className={styles.fieldError}>{nameError}</div>}
            <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
              Allowed: letters, numbers, hyphens, underscores, dots, slashes
            </div>
          </div>

          {/* Description */}
          <div className={styles.field}>
            <label htmlFor="branch-description" className={styles.label}>
              Description <span style={{ color: '#64748b', fontWeight: 400 }}>(optional)</span>
            </label>
            <textarea
              id="branch-description"
              className={styles.textarea}
              placeholder="What is this branch for?"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={submitting}
            />
          </div>

          {/* Fork from */}
          <div className={styles.field}>
            <label htmlFor="branch-parent" className={styles.label}>
              Fork from
            </label>
            <select
              id="branch-parent"
              className={styles.select}
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              disabled={submitting}
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}{b.id === currentBranchId ? ' (current)' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Global error */}
          {globalError && (
            <div className={styles.errorBanner} style={{ marginBottom: 16 }}>
              {globalError}
            </div>
          )}

          {/* Actions */}
          <div className={styles.modalActions}>
            <button
              type="button"
              className={styles.cancelBtn}
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={styles.submitBtn}
              disabled={submitting || !name.trim()}
            >
              {submitting ? 'Creating…' : 'Create branch'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
