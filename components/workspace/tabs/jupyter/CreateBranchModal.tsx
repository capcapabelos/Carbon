// components/workspace/tabs/jupyter/CreateBranchModal.tsx
//
// Modal launched from BranchesView's "New branch" button. UI-only
// scaffold: onCreate is a callback the parent wires to whatever
// backend lands later (POST /api/notebooks/<id>/branches, etc.).
//
// Default branch name preview follows `<user-email>/<ISO timestamp>`,
// matching the convention shown in the design — useful when the user
// wants a throwaway working branch and doesn't bother typing a name.

'use client';

import React, { useMemo, useState } from 'react';
import { useUser } from '@clerk/nextjs';
import { X } from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';

import type { WorkspaceBranchDTO } from '@/lib/branches/types';

interface Props {
  branches: WorkspaceBranchDTO[];
  defaultBaseId?: string;
  onClose: () => void;
  onCreate: (params: { parentBranchId: string | null; name: string }) => void;
}

function isoStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
  );
}

export default function CreateBranchModal({
  branches,
  defaultBaseId,
  onClose,
  onCreate,
}: Props) {
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress ?? 'user@unknown';

  const defaultBranch = branches.find((b) => b.isDefault);
  const fallbackId = defaultBaseId || defaultBranch?.id || branches[0]?.id || null;

  const [baseId, setBaseId] = useState<string | null>(fallbackId);
  const [name, setName] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const selectedBranch = branches.find((b) => b.id === baseId);

  // Stable across the modal's lifetime — recomputing on every render
  // would tick the seconds field as the user types.
  const defaultName = useMemo(() => `${email}/${isoStamp()}`, [email]);
  const finalName = name.trim() || defaultName;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(17,24,39,0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 640,
          maxWidth: '92%',
          background: '#fff',
          borderRadius: 6,
          boxShadow: '0 16px 40px rgba(0,0,0,0.22)',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 18px',
            borderBottom: '1px solid #e5e7eb',
          }}
        >
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ display: 'inline-flex' }}>
              {renderIconByName('git-new-branch', 16, '#374151')}
            </span>
            <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: '#111827' }}>
              Create new branch
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 24,
              height: 24,
              background: 'transparent',
              border: 'none',
              borderRadius: 4,
              cursor: 'pointer',
              color: '#6b7280',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(0,0,0,0.05)')}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '20px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <label style={{ fontSize: 13, color: '#374151' }}>
              Based on existing branch
            </label>
            <div style={{ position: 'relative', marginLeft: 'auto', minWidth: 280 }}>
              <button
                type="button"
                onClick={() => setDropdownOpen((v) => !v)}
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
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '2px 6px',
                    background: '#f3f4f6',
                    border: '1px solid #e5e7eb',
                    borderRadius: 3,
                    fontSize: 12,
                    color: '#374151',
                  }}
                >
                  <span style={{ display: 'inline-flex' }}>
                    {renderIconByName('git-branch', 12, '#374151')}
                  </span>
                  Branch
                </span>
                <span style={{ flex: 1, textAlign: 'left', color: '#111827' }}>
                  {selectedBranch?.name || 'main'}
                </span>
                <span style={{ color: '#6b7280', fontSize: 10 }}>▾</span>
              </button>
              {dropdownOpen && (
                <div
                  style={{
                    position: 'absolute',
                    top: '100%',
                    left: 0,
                    right: 0,
                    marginTop: 4,
                    background: '#fff',
                    border: '1px solid #d1d5db',
                    borderRadius: 4,
                    boxShadow: '0 8px 20px rgba(0,0,0,0.10)',
                    zIndex: 10,
                    overflow: 'hidden',
                  }}
                >
                  {branches.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => {
                        setBaseId(b.id);
                        setDropdownOpen(false);
                      }}
                      style={{
                        display: 'block',
                        width: '100%',
                        textAlign: 'left',
                        padding: '6px 10px',
                        fontSize: 13,
                        color: '#111827',
                        background: b.id === baseId ? '#f3f4f6' : 'transparent',
                        border: 'none',
                        cursor: 'pointer',
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = '#f3f4f6')}
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.background = b.id === baseId ? '#f3f4f6' : 'transparent')
                      }
                    >
                      {b.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <input
            type="text"
            placeholder="Enter new branch name (optional)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            style={{
              width: '100%',
              padding: '8px 12px',
              fontSize: 13,
              color: '#111827',
              background: '#fff',
              border: '1px solid #d1d5db',
              borderRadius: 4,
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '12px 18px',
            background: '#f9fafb',
            borderTop: '1px solid #e5e7eb',
          }}
        >
          <span
            style={{
              fontSize: 11,
              color: '#6b7280',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              flex: 1,
              minWidth: 0,
            }}
          >
            <span style={{ fontStyle: 'italic' }}>Branch</span>
            <span
              style={{
                padding: '2px 6px',
                background: '#e5e7eb',
                borderRadius: 3,
                fontSize: 11,
                color: '#374151',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                maxWidth: '100%',
              }}
              title={defaultName}
            >
              {defaultName}
            </span>
            <span style={{ fontStyle: 'italic' }}>will be created by default</span>
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '6px 14px',
                fontSize: 13,
                color: '#374151',
                background: '#fff',
                border: '1px solid #d1d5db',
                borderRadius: 4,
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onCreate({ parentBranchId: baseId, name: finalName })}
              style={{
                padding: '6px 14px',
                fontSize: 13,
                fontWeight: 500,
                color: '#fff',
                background: '#2563eb',
                border: 'none',
                borderRadius: 4,
                cursor: 'pointer',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#1d4ed8')}
              onMouseLeave={(e) => (e.currentTarget.style.background = '#2563eb')}
            >
              Create
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
