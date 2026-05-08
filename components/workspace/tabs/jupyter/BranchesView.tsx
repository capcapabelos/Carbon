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

import React, { useState } from 'react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import CreateBranchModal from './CreateBranchModal';

interface BranchRow {
  name: string;
  isDefault: boolean;
  checks: { passed: number; total: number; at: string };
  pullRequest: string | null;
}

const MOCK_BRANCHES: BranchRow[] = [
  { name: 'master', isDefault: true, checks: { passed: 1, total: 1, at: 'May 3, 2026, 7:28 PM' }, pullRequest: null },
];

interface Props {
  onBack: () => void;
}

export default function BranchesView({ onBack }: Props) {
  const defaultBranches = MOCK_BRANCHES.filter((b) => b.isDefault);
  const [createOpen, setCreateOpen] = useState(false);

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

          {MOCK_BRANCHES.map((b) => (
            <div
              key={b.name}
              style={{
                display: 'grid',
                gridTemplateColumns: '40px 1fr 1fr 1fr 40px',
                alignItems: 'center',
                padding: '12px 16px',
                fontSize: 13,
                color: '#111827',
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
                <button
                  type="button"
                  style={{
                    padding: '2px 8px',
                    fontSize: 12,
                    fontWeight: 500,
                    color: '#1d4ed8',
                    background: '#dbeafe',
                    border: 'none',
                    borderRadius: 4,
                    cursor: 'pointer',
                  }}
                >
                  View code
                </button>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#15803d' }}>
                  <span style={{ display: 'inline-flex' }}>{renderIconByName('tick', 13, '#15803d')}</span>
                  <span style={{ color: '#1d4ed8', fontSize: 13 }}>
                    Passed {b.checks.passed}/{b.checks.total}
                  </span>
                </span>
                <span style={{ fontSize: 11, color: '#6b7280' }}>{b.checks.at}</span>
              </span>
              <span style={{ color: '#9ca3af' }}>{b.pullRequest ?? '-'}</span>
              <button
                type="button"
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
            </div>
          ))}
        </div>
      </div>

      {createOpen && (
        <CreateBranchModal
          baseBranches={MOCK_BRANCHES.map((b) => b.name)}
          defaultBase={defaultBranches[0]?.name}
          onClose={() => setCreateOpen(false)}
          onCreate={() => setCreateOpen(false)}
        />
      )}
    </div>
  );
}
