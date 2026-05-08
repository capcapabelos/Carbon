// components/workspace/tabs/jupyter/BranchesView.tsx
//
// Full-overlay view triggered from the notebook left rail's git-branch
// item. Covers the rail + side-panel + iframe; the back chevron in
// the top-left is the only way out.
//
// Mock data for now — the wiring to git refs (branch list, default
// flag, last commit, checks status, associated PR) lands in a
// follow-up. Visual scaffold only.

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import type { WorkspaceBranchDTO } from '@/lib/branches/types';
import CreateBranchModal from './CreateBranchModal';

interface Props {
  notebookId: string;
  onBack: () => void;
}

export default function BranchesView({ notebookId, onBack }: Props) {
  const [branches, setBranches] = useState<WorkspaceBranchDTO[]>([]);
  const [currentBranchId, setCurrentBranchId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [checkingOut, setCheckingOut] = useState<string | null>(null);

  const fetchBranches = useCallback(async () => {
    try {
      const res = await fetch(`/api/notebooks/${notebookId}/branches?state=active&limit=100`, {
        cache: 'no-store',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      setBranches(Array.isArray(body?.branches) ? body.branches : []);
      setCurrentBranchId(body?.currentBranchId || null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch branches');
    } finally {
      setLoading(false);
    }
  }, [notebookId]);

  useEffect(() => {
    fetchBranches();
  }, [fetchBranches]);

  const defaultBranches = branches.filter((b) => b.isDefault);

  const handleCheckout = async (branchId: string) => {
    if (checkingOut || branchId === currentBranchId) return;
    setCheckingOut(branchId);
    try {
      const res = await fetch(`/api/notebooks/${notebookId}/branches/${branchId}/checkout`, {
        method: 'POST',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      }
      setCurrentBranchId(branchId);
      // NOTE: Here we could add a toast: "Active branch set — kernel will relaunch on next use"
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to checkout branch');
    } finally {
      setCheckingOut(null);
    }
  };

  const handleArchive = async (branch: WorkspaceBranchDTO) => {
    if (branch.isProtected) {
      alert('Cannot archive a protected branch.');
      return;
    }
    const confirmed = window.confirm(`Archive branch "${branch.name}"?`);
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/notebooks/${notebookId}/branches/${branch.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      }
      await fetchBranches();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to archive branch');
    }
  };

  const handleCreate = async (params: { parentBranchId: string | null; name: string; description?: string }) => {
    try {
      const res = await fetch(`/api/notebooks/${notebookId}/branches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      setCreateOpen(false);
      await fetchBranches();
    } catch (err) {
      // In a real app we'd pass this error down to the modal, but alert works for the scaffold
      alert(err instanceof Error ? err.message : 'Failed to create branch');
    }
  };

  return (
    <div
      style={{
        flex: 1,
        position: 'relative',
        background: '#f3f4f6',
        overflow: 'auto',
      }}
    >
      <button
        type="button"
        onClick={onBack}
        aria-label="Back"
        title="Back"
        style={{
          position: 'absolute',
          top: 16,
          left: 16,
          width: 28,
          height: 28,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'transparent',
          border: 'none',
          borderRadius: 6,
          cursor: 'pointer',
          color: '#4b5563',
        }}
        onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(0,0,0,0.05)')}
        onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
      >
        {renderIconByName('chevron-left', 16)}
      </button>

      <div
        style={{
          maxWidth: 1080,
          margin: '0 auto',
          padding: '32px 32px 48px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 16,
          }}
        >
          <h1 style={{ fontSize: 17, fontWeight: 600, color: '#111827', margin: 0 }}>Branches</h1>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              fontSize: 13,
              fontWeight: 500,
              color: '#fff',
              background: '#15803d',
              border: 'none',
              borderRadius: 4,
              cursor: 'pointer',
              boxShadow: '0 1px 0 rgba(0,0,0,0.04)',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = '#166534')}
            onMouseLeave={(e) => (e.currentTarget.style.background = '#15803d')}
          >
            <span style={{ display: 'inline-flex' }}>{renderIconByName('git-new-branch', 14, '#fff')}</span>
            New branch
          </button>
        </div>

        <div
          style={{
            background: '#fff',
            border: '1px solid #e5e7eb',
            borderRadius: 6,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '40px 1fr 1fr 1fr 40px',
              alignItems: 'center',
              padding: '12px 16px',
              borderBottom: '1px solid #e5e7eb',
              fontSize: 13,
              fontWeight: 600,
              color: '#111827',
            }}
          >
            <span />
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              Default branch
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minWidth: 18,
                  height: 18,
                  padding: '0 6px',
                  fontSize: 11,
                  fontWeight: 600,
                  color: '#374151',
                  background: '#e5e7eb',
                  borderRadius: 4,
                }}
              >
                {defaultBranches.length}
              </span>
            </span>
            <span>Checks</span>
            <span>Pull request</span>
            <span />
          </div>

          {loading ? (
            <div style={{ padding: '24px', textAlign: 'center', color: '#6b7280' }}>Loading branches...</div>
          ) : branches.map((b) => {
            const isActive = b.id === currentBranchId;
            const isCheckingOut = checkingOut === b.id;
            return (
              <div
                key={b.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '40px 1fr 1fr 1fr 120px',
                  alignItems: 'center',
                  padding: '12px 16px',
                  fontSize: 13,
                  color: '#111827',
                  background: isActive ? '#f0fdf4' : 'transparent',
                }}
              >
                <input type="checkbox" style={{ accentColor: '#6b7280' }} />
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span
                    style={{
                      padding: '2px 8px',
                      fontSize: 12,
                      fontWeight: 500,
                      color: '#111827',
                      background: '#f3f4f6',
                      border: '1px solid #e5e7eb',
                      borderRadius: 4,
                    }}
                  >
                    {b.name}
                  </span>
                  {isActive && (
                    <span style={{ fontSize: 11, fontWeight: 600, color: '#166534', background: '#dcfce7', padding: '2px 6px', borderRadius: 4 }}>
                      Active
                    </span>
                  )}
                  {b.isProtected && (
                    <span style={{ fontSize: 11, color: '#6b7280' }}>🔒 Default</span>
                  )}
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {b.headTransactionId ? (
                    <>
                      <span style={{ color: '#4b5563', fontSize: 13 }}>Has overrides</span>
                      {b.headCommittedAt && <span style={{ fontSize: 11, color: '#6b7280' }}>{new Date(b.headCommittedAt).toLocaleString()}</span>}
                    </>
                  ) : (
                    <span style={{ color: '#9ca3af', fontSize: 13, fontStyle: 'italic' }}>Inherits main</span>
                  )}
                </span>
                <span style={{ color: '#9ca3af' }}>-</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    onClick={() => handleCheckout(b.id)}
                    disabled={isActive || isCheckingOut || checkingOut !== null}
                    style={{
                      padding: '4px 8px',
                      fontSize: 12,
                      fontWeight: 500,
                      color: isActive ? '#9ca3af' : '#1d4ed8',
                      background: isActive ? 'transparent' : '#dbeafe',
                      border: 'none',
                      borderRadius: 4,
                      cursor: isActive || checkingOut !== null ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {isCheckingOut ? 'Wait...' : isActive ? 'Current' : 'Checkout'}
                  </button>
                  {!b.isProtected && (
                    <button
                      type="button"
                      onClick={() => handleArchive(b)}
                      aria-label={`Delete ${b.name}`}
                      style={{
                        width: 28,
                        height: 28,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: 'transparent',
                        border: 'none',
                        borderRadius: 4,
                        cursor: 'pointer',
                        color: '#dc2626',
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(220,38,38,0.08)')}
                      onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                    >
                      {renderIconByName('trash', 14, '#dc2626')}
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {createOpen && (
        <CreateBranchModal
          branches={branches}
          defaultBaseId={currentBranchId || defaultBranches[0]?.id}
          onClose={() => setCreateOpen(false)}
          onCreate={handleCreate}
        />
      )}
    </div>
  );
}
