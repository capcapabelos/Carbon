'use client';

import React, { useCallback, useEffect, useState, useRef } from 'react';
import type { WorkspaceBranchDTO } from '@/lib/branches/types';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';

interface Props {
  notebookId: string;
}

export default function BranchSelector({ notebookId }: Props) {
  const [branches, setBranches] = useState<WorkspaceBranchDTO[]>([]);
  const [currentBranchId, setCurrentBranchId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [checkingOut, setCheckingOut] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const fetchBranches = useCallback(async () => {
    try {
      const res = await fetch(`/api/notebooks/${notebookId}/branches?state=active&limit=100`, {
        cache: 'no-store',
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setBranches(Array.isArray(body?.branches) ? body.branches : []);
        setCurrentBranchId(body?.currentBranchId || null);
      }
    } catch (err) {
      // Silent fail for the badge
    }
  }, [notebookId]);

  useEffect(() => {
    fetchBranches();
  }, [fetchBranches]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open]);

  const handleCheckout = async (branchId: string) => {
    if (checkingOut || branchId === currentBranchId) return;
    setCheckingOut(branchId);
    try {
      const res = await fetch(`/api/notebooks/${notebookId}/branches/${branchId}/checkout`, {
        method: 'POST',
      });
      if (res.ok) {
        setCurrentBranchId(branchId);
        setOpen(false);
        // Fire a custom event or just reload the window if we want a hard reload,
        // but the prompt said "kernel will relaunch on next use".
        // Actually, Victor's prompt says: "A toast message like 'Active branch set — kernel will relaunch on next use' is recommended"
        alert('Active branch set — kernel will relaunch on next use');
      }
    } catch (err) {
      alert('Failed to checkout branch');
    } finally {
      setCheckingOut(null);
    }
  };

  const currentBranch = branches.find((b) => b.id === currentBranchId);

  return (
    <div style={{ position: 'relative', display: 'inline-flex', marginLeft: 12 }} ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '2px 8px',
          background: '#f3f4f6',
          border: '1px solid #e5e7eb',
          borderRadius: 6,
          fontSize: 12,
          fontWeight: 500,
          color: '#374151',
          cursor: 'pointer',
        }}
        onMouseEnter={(e) => (e.currentTarget.style.background = '#e5e7eb')}
        onMouseLeave={(e) => (e.currentTarget.style.background = '#f3f4f6')}
      >
        <span style={{ display: 'inline-flex' }}>{renderIconByName('git-branch', 12, '#6b7280')}</span>
        branch: {currentBranch?.name || '...'}
        <span style={{ fontSize: 10, color: '#9ca3af' }}>▼</span>
      </button>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            marginTop: 4,
            width: 240,
            background: '#fff',
            border: '1px solid #e5e7eb',
            borderRadius: 6,
            boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',
            zIndex: 50,
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: '8px 12px', fontSize: 11, fontWeight: 600, color: '#6b7280', borderBottom: '1px solid #f3f4f6' }}>
            Switch Branch
          </div>
          <div style={{ maxHeight: 200, overflowY: 'auto' }}>
            {branches.map((b) => {
              const isActive = b.id === currentBranchId;
              const isCheckingOut = checkingOut === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => handleCheckout(b.id)}
                  disabled={isActive || checkingOut !== null}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    width: '100%',
                    padding: '8px 12px',
                    fontSize: 13,
                    color: isActive ? '#111827' : '#4b5563',
                    background: isActive ? '#f9fafb' : 'transparent',
                    border: 'none',
                    cursor: isActive || checkingOut !== null ? 'default' : 'pointer',
                    textAlign: 'left',
                  }}
                  onMouseEnter={(e) => {
                    if (!isActive && checkingOut === null) e.currentTarget.style.background = '#f3f4f6';
                  }}
                  onMouseLeave={(e) => {
                    if (!isActive && checkingOut === null) e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 14, display: 'inline-flex', visibility: isActive ? 'visible' : 'hidden' }}>
                      {renderIconByName('tick', 12, '#111827')}
                    </span>
                    <span style={{ fontWeight: isActive ? 500 : 400 }}>{b.name}</span>
                  </span>
                  {isCheckingOut && <span style={{ fontSize: 11, color: '#6b7280' }}>...</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
