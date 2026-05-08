// components/workspace/tabs/jupyter/pull-requests/NewPullRequestView.tsx
//
// Sub-view for creating a new pull request.
// Wired to real API endpoints:
//   GET  /api/notebooks/:id/branches?state=active  (for dropdowns)
//   POST /api/notebooks/:id/pull-requests           (create)
//
// Props:
//   notebookId — the active notebook's UUID
//   onBack     — navigate back to PR list
//   onCreated  — callback with the freshly-created PullRequestDTO

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import styles from './pull-requests.module.css';
import type {
  OpenPullRequestRequest,
  OpenPullRequestResponse,
  PullRequestDTO,
  WorkspaceBranchDTO,
} from '@/lib/branches/types';

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

interface Props {
  notebookId: string;
  onBack: () => void;
  onCreated: (pr: PullRequestDTO) => void;
}

// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

export default function NewPullRequestView({ notebookId, onBack, onCreated }: Props) {
  // ── Branch dropdown data ───────────────────────────────────────
  const [branches, setBranches] = useState<WorkspaceBranchDTO[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(true);
  const [branchesError, setBranchesError] = useState<string | null>(null);

  // ── Form state ─────────────────────────────────────────────────
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [headBranchId, setHeadBranchId] = useState<string | null>(null);
  const [baseBranchId, setBaseBranchId] = useState<string | null>(null);
  const [autoMerge, setAutoMerge] = useState(false);

  // ── Submission state ───────────────────────────────────────────
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // ── Dropdown open state ────────────────────────────────────────
  const [headOpen, setHeadOpen] = useState(false);
  const [baseOpen, setBaseOpen] = useState(false);

  // ── Fetch active branches for dropdowns ───────────────────────
  const fetchBranches = useCallback(async () => {
    setBranchesLoading(true);
    setBranchesError(null);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/branches?state=active&limit=100`,
        { cache: 'no-store' },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((body as { message?: string; error?: string })?.message || (body as { error?: string })?.error || `HTTP ${res.status}`);

      const branchList: WorkspaceBranchDTO[] = Array.isArray(body?.branches)
        ? (body.branches as WorkspaceBranchDTO[])
        : [];

      setBranches(branchList);

      // Auto-select default (protected) branch as base
      const defaultBranch = branchList.find((b) => b.isDefault) ?? branchList[0];
      if (defaultBranch && !baseBranchId) {
        setBaseBranchId(defaultBranch.id);
      }
    } catch (err) {
      setBranchesError(err instanceof Error ? err.message : 'Failed to load branches');
    } finally {
      setBranchesLoading(false);
    }
  }, [notebookId, baseBranchId]);

  useEffect(() => { fetchBranches(); }, [fetchBranches]);

  // ── Validation ─────────────────────────────────────────────────
  const titleTrimmed = title.trim();
  const titleError = titleTrimmed.length === 0;
  const branchError = !headBranchId || !baseBranchId || headBranchId === baseBranchId;
  const canSubmit = !titleError && !branchError && !submitting;

  // ── Submit ─────────────────────────────────────────────────────
  const handleSubmit = async () => {
    if (!canSubmit || !headBranchId || !baseBranchId) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const reqBody: OpenPullRequestRequest = {
        title: titleTrimmed,
        description: description.trim() || undefined,
        headBranchId,
        baseBranchId,
        autoMerge,
      };

      const res = await fetch(`/api/notebooks/${notebookId}/pull-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
      });
      const body = await res.json().catch(() => ({} as Record<string, unknown>));

      if (!res.ok) {
        // Map API error codes to user-friendly messages
        const code = (body as { error?: string })?.error;
        const msg = (body as { message?: string })?.message;
        if (code === 'BRANCH_NOT_ACTIVE') throw new Error('One of the selected branches is no longer active.');
        if (code === 'WORKSPACE_MISMATCH') throw new Error('Branches do not belong to the same workspace.');
        throw new Error(msg || `HTTP ${res.status}`);
      }

      const typed = body as OpenPullRequestResponse;
      onCreated(typed.pullRequest);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to create pull request');
    } finally {
      setSubmitting(false);
    }
  };

  // ── Derived helpers ────────────────────────────────────────────
  const headBranch = branches.find((b) => b.id === headBranchId);
  const baseBranch = branches.find((b) => b.id === baseBranchId);
  const headOptions = branches.filter((b) => b.id !== baseBranchId);
  const baseOptions = branches.filter((b) => b.id !== headBranchId);

  return (
    <div className={styles.formPage}>
      {/* Back link */}
      <div style={{ padding: '20px 32px 12px' }}>
        <button type="button" onClick={onBack} className={styles.formBackLink}>
          <span style={{ display: 'inline-flex' }}>
            {renderIconByName('chevron-left', 14, '#111827')}
          </span>
          View all pull requests
        </button>
      </div>

      <div className={styles.formCard}>
        {/* Card header */}
        <div className={styles.formCardHeader}>
          <h1 className={styles.formCardTitle}>New pull request</h1>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className={styles.primaryBtn}
          >
            {submitting ? 'Creating…' : 'Create pull request'}
          </button>
        </div>

        {/* Submit error */}
        {submitError && (
          <div className={styles.errorRow} style={{ marginBottom: 16 }}>
            {submitError}
          </div>
        )}

        {/* Branches loading error */}
        {branchesError && (
          <div className={styles.errorRow} style={{ marginBottom: 16 }}>
            {branchesError}{' '}
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ padding: '2px 8px', fontSize: 12, marginLeft: 8 }}
              onClick={fetchBranches}
            >
              Retry
            </button>
          </div>
        )}

        {/* Title */}
        <div className={styles.field}>
          <div className={styles.fieldLabel}>
            <span style={{ fontWeight: 600 }}>Title</span>
            <span className={styles.fieldLabelRequired}> (required)</span>
          </div>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="My new pull request"
            className={`${styles.fieldInput} ${titleError && title.length > 0 ? styles.fieldInputError : ''}`}
          />
          {titleError && title.length > 0 && (
            <div className={styles.fieldError}>Please enter a title</div>
          )}
        </div>

        {/* Description */}
        <div className={styles.field}>
          <div className={styles.fieldLabel}>
            <span style={{ fontWeight: 600 }}>Description</span>
          </div>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe your changes…"
            rows={5}
            className={styles.fieldTextarea}
          />
        </div>

        {/* Branches */}
        <div className={styles.field}>
          <div className={styles.fieldLabel}>
            <span style={{ fontWeight: 600 }}>Merge into</span>
            <span className={styles.fieldLabelRequired}> (required)</span>
          </div>
          <div className={styles.branchRow}>
            {/* Base branch */}
            <BranchDropdown
              label="Base branch"
              value={baseBranch ?? null}
              options={baseOptions}
              open={baseOpen}
              loading={branchesLoading}
              onToggle={() => { setBaseOpen((v) => !v); setHeadOpen(false); }}
              onPick={(b) => { setBaseBranchId(b.id); setBaseOpen(false); }}
            />
            <span style={{ color: '#6b7280', fontSize: 13 }}>from</span>
            {/* Head branch */}
            <BranchDropdown
              label="Head branch"
              value={headBranch ?? null}
              options={headOptions}
              open={headOpen}
              loading={branchesLoading}
              onToggle={() => { setHeadOpen((v) => !v); setBaseOpen(false); }}
              onPick={(b) => { setHeadBranchId(b.id); setHeadOpen(false); }}
              placeholder="(No branch selected)"
            />

            {/* Auto-merge toggle */}
            <label className={styles.mergeWhenReadyLabel}>
              <input
                type="checkbox"
                checked={autoMerge}
                onChange={(e) => setAutoMerge(e.target.checked)}
                style={{ accentColor: '#2563eb' }}
              />
              <span className={styles.mergeWhenReadyDotted}>Merge when ready</span>
            </label>
          </div>

          {/* Branch validation error */}
          {headBranchId && baseBranchId && headBranchId === baseBranchId && (
            <div className={styles.fieldError}>Head and base branches must be different</div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// BranchDropdown
// ─────────────────────────────────────────────────────────────────

function BranchDropdown({
  value,
  options,
  open,
  loading,
  onToggle,
  onPick,
  placeholder,
}: {
  label: string;
  value: WorkspaceBranchDTO | null;
  options: WorkspaceBranchDTO[];
  open: boolean;
  loading: boolean;
  onToggle: () => void;
  onPick: (b: WorkspaceBranchDTO) => void;
  placeholder?: string;
}) {
  return (
    <div style={{ position: 'relative', minWidth: 220 }}>
      <button
        type="button"
        onClick={onToggle}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 10px',
          background: '#fff',
          border: '1px solid #d1d5db',
          borderRadius: 4,
          fontSize: 13,
          cursor: 'pointer',
        }}
      >
        {/* Branch chip preview */}
        {value ? (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '2px 6px',
              background: '#f3f4f6',
              border: '1px solid #e5e7eb',
              borderRadius: 3,
              fontSize: 12,
              color: '#374151',
            }}
          >
            {renderIconByName('git-branch', 11, '#374151')}
            Branch
          </span>
        ) : (
          <span style={{ display: 'inline-flex', color: '#9ca3af' }}>
            {renderIconByName('git-branch', 12, '#9ca3af')}
          </span>
        )}
        <span
          style={{
            flex: 1,
            textAlign: 'left',
            color: value ? '#111827' : '#9ca3af',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {value?.name ?? placeholder ?? 'Select…'}
        </span>
        <span style={{ color: '#6b7280', fontSize: 10 }}>▾</span>
      </button>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            background: '#fff',
            border: '1px solid #d1d5db',
            borderRadius: 4,
            boxShadow: '0 8px 20px rgba(0,0,0,0.10)',
            zIndex: 20,
            maxHeight: 220,
            overflow: 'auto',
          }}
        >
          {loading ? (
            <div style={{ padding: '8px 10px', fontSize: 12, color: '#6b7280' }}>Loading branches…</div>
          ) : options.length === 0 ? (
            <div style={{ padding: '8px 10px', fontSize: 12, color: '#6b7280' }}>No branches available</div>
          ) : (
            options.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => onPick(b)}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: '6px 10px',
                  fontSize: 13,
                  color: '#111827',
                  background: b.id === value?.id ? '#f3f4f6' : 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = '#f3f4f6')}
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = b.id === value?.id ? '#f3f4f6' : 'transparent')
                }
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {renderIconByName('git-branch', 12, '#6b7280')}
                  {b.name}
                  {b.isDefault && (
                    <span style={{ fontSize: 10, color: '#9ca3af' }}>default</span>
                  )}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
