'use client';

// components/workspace/tabs/jupyter/branches/CreateBranchModal.tsx
//
// Modal launched from BranchesView's "New branch" button.
// Wires to POST /api/notebooks/:id/branches.
//
// Default branch name preview follows `<user-email>/<ISO timestamp>`,
// matching the convention shown in the design — useful when the user
// wants a throwaway working branch and doesn't bother typing a name.
//
// Error handling:
//   BRANCH_NAME_TAKEN (409)    → inline banner
//   BRANCH_NAME_INVALID (400)  → inline banner
//   Other errors               → inline banner

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useUser } from '@clerk/nextjs';
import { ChevronDown, GitBranch, X } from 'lucide-react';
import type { WorkspaceBranchDTO } from '@/lib/branches/types';

interface CreateBranchModalProps {
  notebookId: string;
  /** Currently active branch — used as default fork-from option. */
  currentBranchId: string | null;
  /** All active branches — populates the "Fork from" dropdown. */
  branches: WorkspaceBranchDTO[];
  onClose: () => void;
  onCreated: (branch: WorkspaceBranchDTO) => void;
}

function isoStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  // Milliseconds-precision suffix: two creates in the same second
  // would otherwise share a name and trip BRANCH_NAME_TAKEN (409).
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}-${pad3(d.getMilliseconds())}`
  );
}

/**
 * Make an email address safe to embed in a branch name. The backend
 * validator (BRANCH_NAME_INVALID) rejects '@', so we split on it and
 * keep the local part — readable for the user, valid for the server.
 */
function emailToBranchSlug(email: string): string {
  const local = email.split('@')[0] ?? 'user';
  return local || 'user';
}

export default function CreateBranchModal({
  notebookId,
  currentBranchId,
  branches,
  onClose,
  onCreated,
}: CreateBranchModalProps) {
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress ?? 'user@unknown';
  const userSlug = emailToBranchSlug(email);

  const defaultBranch = branches.find((b) => b.isDefault);
  const fallbackId = currentBranchId ?? defaultBranch?.id ?? branches[0]?.id ?? null;

  const [baseId, setBaseId]             = useState<string | null>(fallbackId);
  const [name, setName]                 = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [submitting, setSubmitting]     = useState(false);
  const [error, setError]               = useState<string | null>(null);

  const dropdownRef = useRef<HTMLDivElement>(null);

  // Stable across the modal's lifetime — recomputing on every render
  // would tick the milliseconds field as the user types.
  const defaultName = useMemo(() => `${userSlug}/${isoStamp()}`, [userSlug]);
  const finalName = name.trim() || defaultName;

  const selectedBranch = branches.find((b) => b.id === baseId);

  // Close dropdown on outside click
  useEffect(() => {
    if (!dropdownOpen) return;
    const onDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [dropdownOpen]);

  // Close modal on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleCreate() {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/notebooks/${notebookId}/branches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: finalName, parentBranchId: baseId }),
      });
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) {
        throw new Error(String(body?.message ?? body?.error ?? `HTTP ${res.status}`));
      }
      const newBranch = (body?.branch ?? body) as WorkspaceBranchDTO;
      onCreated(newBranch);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create branch');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0,
        background: 'var(--ws-overlay)',
        backdropFilter: 'blur(2px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        zIndex: 1000,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 640, maxWidth: '92%',
          background: 'var(--ws-bg-elevated)',
          border: '1px solid var(--ws-border)',
          borderRadius: 8,
          boxShadow: '0 20px 60px var(--ws-shadow-heavy)',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '14px 18px',
          borderBottom: '1px solid var(--ws-border)',
        }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <GitBranch size={16} color="currentColor" style={{ color: 'var(--ws-text-secondary)' }} />
            <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>
              Create new branch
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: 24, height: 24,
              background: 'transparent', border: 'none', borderRadius: 4,
              cursor: 'pointer', color: 'var(--ws-text-secondary)',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ws-bg-hover)')}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '20px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Based on existing branch */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <label style={{ fontSize: 13, color: 'var(--ws-text)' }}>
              Based on existing branch
            </label>
            <div ref={dropdownRef} style={{ position: 'relative', marginLeft: 'auto', minWidth: 280 }}>
              <button
                type="button"
                onClick={() => setDropdownOpen((v) => !v)}
                style={{
                  width: '100%',
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '6px 10px',
                  background: 'var(--ws-bg-elevated)',
                  border: '1px solid var(--ws-border-strong)',
                  borderRadius: 4,
                  fontSize: 13, cursor: 'pointer',
                  color: 'var(--ws-text)',
                }}
              >
                <span style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  padding: '2px 6px',
                  background: 'var(--ws-bg-subtle)', border: '1px solid var(--ws-border)',
                  borderRadius: 3,
                  fontSize: 12, color: 'var(--ws-text)',
                }}>
                  <GitBranch size={12} />
                  Branch
                </span>
                <span style={{ flex: 1, textAlign: 'left', color: 'var(--ws-text)' }}>
                  {selectedBranch?.name || 'main'}
                </span>
                <ChevronDown size={12} color="currentColor" style={{ color: 'var(--ws-text-secondary)' }} />
              </button>
              {dropdownOpen && (
                <div style={{
                  position: 'absolute', top: '100%', left: 0, right: 0,
                  marginTop: 4,
                  background: 'var(--ws-bg-elevated)',
                  border: '1px solid var(--ws-border-strong)', borderRadius: 4,
                  boxShadow: '0 8px 20px var(--ws-shadow)',
                  zIndex: 10, overflow: 'hidden',
                  maxHeight: 240, overflowY: 'auto',
                }}>
                  {branches.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => { setBaseId(b.id); setDropdownOpen(false); }}
                      style={{
                        display: 'block', width: '100%', textAlign: 'left',
                        padding: '6px 10px',
                        fontSize: 13, color: 'var(--ws-text)',
                        background: b.id === baseId ? 'var(--ws-bg-hover)' : 'transparent',
                        border: 'none', cursor: 'pointer',
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ws-bg-hover)')}
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.background = b.id === baseId ? 'var(--ws-bg-hover)' : 'transparent')
                      }
                    >
                      {b.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Name input */}
          <input
            type="text"
            placeholder="Enter new branch name (optional)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={submitting}
            style={{
              width: '100%',
              padding: '8px 12px',
              fontSize: 13, color: 'var(--ws-text)',
              background: 'var(--ws-bg-elevated)',
              border: '1px solid var(--ws-border-strong)', borderRadius: 4,
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />

          {/* Error banner */}
          {error && (
            <div style={{
              padding: '8px 12px',
              background: 'var(--ws-accent-error-soft)',
              border: '1px solid var(--ws-accent-error-border)',
              borderRadius: 4,
              color: 'var(--ws-accent-error)', fontSize: 12,
            }}>
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 12,
          padding: '12px 18px',
          background: 'var(--ws-bg-subtle)',
          borderTop: '1px solid var(--ws-border)',
        }}>
          <span style={{
            fontSize: 11, color: 'var(--ws-text-secondary)',
            display: 'inline-flex', alignItems: 'center', gap: 6,
            flex: 1, minWidth: 0,
          }}>
            <span style={{ fontStyle: 'italic' }}>Branch</span>
            <span
              style={{
                padding: '2px 6px',
                background: 'var(--ws-bg-hover)', borderRadius: 3,
                fontSize: 11, color: 'var(--ws-text)',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                maxWidth: '100%',
              }}
              title={finalName}
            >
              {finalName}
            </span>
            <span style={{ fontStyle: 'italic' }}>
              will be created {name.trim() ? '' : 'by default'}
            </span>
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            {/* Cancel — matches the pull-requests .secondaryBtn pattern */}
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              style={{
                padding: '7px 12px',
                fontSize: 13, fontWeight: 500,
                color: 'var(--ws-text)',
                background: 'var(--ws-bg-elevated)',
                border: '1px solid var(--ws-border-strong)', borderRadius: 4,
                cursor: submitting ? 'not-allowed' : 'pointer',
                opacity: submitting ? 0.6 : 1,
                transition: 'background 0.12s, border-color 0.12s',
              }}
              onMouseEnter={(e) => {
                if (!submitting) {
                  e.currentTarget.style.background = 'var(--ws-bg-hover)';
                  e.currentTarget.style.borderColor = 'var(--ws-text-tertiary)';
                }
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'var(--ws-bg-elevated)';
                e.currentTarget.style.borderColor = 'var(--ws-border-strong)';
              }}
            >
              Cancel
            </button>
            {/* Create — green primary, matches the pull-requests .primaryBtn */}
            <button
              type="button"
              onClick={handleCreate}
              disabled={submitting}
              style={{
                padding: '7px 12px',
                fontSize: 13, fontWeight: 500,
                color: '#fff',
                background: '#15803d',
                border: 'none', borderRadius: 4,
                cursor: submitting ? 'not-allowed' : 'pointer',
                opacity: submitting ? 0.5 : 1,
                boxShadow: '0 1px 0 rgba(0, 0, 0, 0.04)',
                transition: 'background 0.12s',
              }}
              onMouseEnter={(e) => {
                if (!submitting) e.currentTarget.style.background = '#166534';
              }}
              onMouseLeave={(e) => {
                if (!submitting) e.currentTarget.style.background = '#15803d';
              }}
            >
              {submitting ? 'Creating…' : 'Create branch'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
