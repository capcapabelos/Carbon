// components/workspace/tabs/jupyter/PullRequestsView.tsx
//
// Full-overlay view triggered from the notebook left rail's git-pull
// item. Same pattern as BranchesView — covers everything; chevron-left
// in the top-left is the only way out.
//
// Visual scaffold only: tab counts (Open / Closed), branch + author
// filters, and the list itself are placeholders until the PR data
// model and endpoints land.

'use client';

import React, { useState } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import NewPullRequestView from './NewPullRequestView';

type Tab = 'open' | 'closed';

// Mock until branches come from a real source (likely shared with
// BranchesView once we wire git refs).
const MOCK_BRANCHES = ['master'];

interface Props {
  onBack: () => void;
}

export default function PullRequestsView({ onBack }: Props) {
  const [tab, setTab] = useState<Tab>('open');
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);

  const openCount = 0;
  const closedCount = 0;
  const visibleCount = tab === 'open' ? openCount : closedCount;

  if (creating) {
    return (
      <NewPullRequestView
        baseBranches={MOCK_BRANCHES}
        defaultBase={MOCK_BRANCHES[0]}
        onBack={() => setCreating(false)}
        onCreate={() => setCreating(false)}
      />
    );
  }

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
            gap: 12,
          }}
        >
          <h1 style={{ fontSize: 17, fontWeight: 600, color: '#111827', margin: 0 }}>
            Pull requests
          </h1>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              style={{
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                background: '#fff',
                border: '1px solid #d1d5db',
                borderRadius: 4,
                width: 280,
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  paddingLeft: 8,
                  paddingRight: 4,
                  color: '#9ca3af',
                }}
              >
                {renderIconByName('search', 13, '#9ca3af')}
              </span>
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter pull requests"
                style={{
                  flex: 1,
                  padding: '6px 0',
                  fontSize: 13,
                  color: '#111827',
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                }}
              />
              <button
                type="button"
                aria-label="Apply filter"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 28,
                  height: 28,
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  color: '#374151',
                }}
              >
                <ArrowRight size={14} />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setCreating(true)}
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
              <Plus size={14} />
              New pull request
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 18,
            marginBottom: 12,
            flexWrap: 'wrap',
          }}
        >
          <div
            style={{
              display: 'inline-flex',
              border: '1px solid #d1d5db',
              borderRadius: 4,
              overflow: 'hidden',
              background: '#fff',
            }}
          >
            <TabButton
              active={tab === 'open'}
              label={`Open (${openCount})`}
              onClick={() => setTab('open')}
            />
            <TabButton
              active={tab === 'closed'}
              label={`Closed (${closedCount})`}
              onClick={() => setTab('closed')}
            />
          </div>

          <FilterDropdown label="Head branch" />
          <FilterDropdown prefix="To:" label="Base branch" />
          <FilterDropdown label="Author" />
        </div>

        <div
          style={{
            background: '#fff',
            border: '1px solid #e5e7eb',
            borderRadius: 6,
            minHeight: 200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '40px 16px',
          }}
        >
          {visibleCount === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              <span style={{ display: 'inline-flex', opacity: 0.55 }}>
                {renderIconByName('ban-circle', 36, '#9ca3af')}
              </span>
              <span style={{ fontSize: 13, fontWeight: 600, color: '#6b7280' }}>
                No pull requests
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function TabButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        padding: '6px 14px',
        fontSize: 13,
        color: active ? '#1d4ed8' : '#374151',
        background: active ? '#eff6ff' : '#fff',
        border: 'none',
        borderRight: '1px solid #e5e7eb',
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  );
}

function FilterDropdown({ prefix, label }: { prefix?: string; label: string }) {
  return (
    <button
      type="button"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '4px 8px',
        fontSize: 13,
        color: '#1d4ed8',
        background: 'transparent',
        border: 'none',
        cursor: 'pointer',
      }}
    >
      {prefix && <span style={{ color: '#6b7280', marginRight: 2 }}>{prefix}</span>}
      <span>{label}</span>
      <span style={{ fontSize: 9, color: '#1d4ed8' }}>▾</span>
    </button>
  );
}
