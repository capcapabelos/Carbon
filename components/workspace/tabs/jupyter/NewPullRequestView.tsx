// components/workspace/tabs/jupyter/NewPullRequestView.tsx
//
// Sub-view of PullRequestsView triggered by "+ New pull request".
// Replaces the listing while in this state; the chevron-left back
// link reads "View all pull requests" (returns to the listing).
//
// Pure UI scaffold — onCreate is a parent callback for whatever
// backend lands later. Validation is local (title required, both
// branches required, head !== base).

'use client';

import React, { useState } from 'react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';

interface Props {
  baseBranches: string[];
  defaultBase?: string;
  onBack: () => void;
  onCreate: (params: {
    title: string;
    description: string;
    base: string;
    head: string;
    mergeWhenReady: boolean;
  }) => void;
}

const ERROR_BORDER = '#fca5a5';
const ERROR_TEXT = '#b91c1c';

export default function NewPullRequestView({
  baseBranches,
  defaultBase,
  onBack,
  onCreate,
}: Props) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [base, setBase] = useState<string>(defaultBase ?? baseBranches[0] ?? 'master');
  const [head, setHead] = useState<string | null>(null);
  const [mergeWhenReady, setMergeWhenReady] = useState(false);
  const [baseDdOpen, setBaseDdOpen] = useState(false);
  const [headDdOpen, setHeadDdOpen] = useState(false);

  const titleError = title.trim().length === 0;
  const branchError = head === null || head === base;
  const canCreate = !titleError && !branchError;

  const handleCreate = () => {
    if (!canCreate || head === null) return;
    onCreate({ title: title.trim(), description, base, head, mergeWhenReady });
  };

  return (
    <div
      style={{
        flex: 1,
        background: '#f3f4f6',
        overflow: 'auto',
      }}
    >
      <div style={{ padding: '20px 32px 12px' }}>
        <button
          type="button"
          onClick={onBack}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 6px',
            fontSize: 13,
            color: '#111827',
            background: 'transparent',
            border: 'none',
            borderRadius: 4,
            cursor: 'pointer',
          }}
          onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(0,0,0,0.05)')}
          onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
        >
          <span style={{ display: 'inline-flex' }}>
            {renderIconByName('chevron-left', 14, '#111827')}
          </span>
          View all pull requests
        </button>
      </div>

      <div
        style={{
          margin: '0 32px 32px',
          padding: '20px 24px 24px',
          background: '#fff',
          border: '1px solid #e5e7eb',
          borderRadius: 6,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 18,
          }}
        >
          <h1 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: '#111827' }}>
            New pull request
          </h1>
          <button
            type="button"
            onClick={handleCreate}
            disabled={!canCreate}
            style={{
              padding: '7px 14px',
              fontSize: 13,
              fontWeight: 500,
              color: '#fff',
              background: canCreate ? '#2563eb' : '#93c5fd',
              border: 'none',
              borderRadius: 4,
              cursor: canCreate ? 'pointer' : 'not-allowed',
            }}
          >
            Create pull request
          </button>
        </div>

        <Field
          label="Title"
          required
          error={titleError ? 'Please enter a title' : null}
        >
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="My new pull request"
            style={{
              width: '100%',
              padding: '8px 12px',
              fontSize: 13,
              color: '#111827',
              background: '#fff',
              border: `1px solid ${titleError ? ERROR_BORDER : '#d1d5db'}`,
              borderRadius: 4,
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />
        </Field>

        <Field label="Description">
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Here are my changes…"
            rows={5}
            style={{
              width: '100%',
              padding: '8px 12px',
              fontSize: 13,
              color: '#111827',
              background: '#fff',
              border: '1px solid #d1d5db',
              borderRadius: 4,
              outline: 'none',
              resize: 'vertical',
              fontFamily: 'inherit',
              boxSizing: 'border-box',
            }}
          />
        </Field>

        <Field
          label="Merge into"
          required
          error={branchError ? 'Please select both a head and base branch' : null}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <BranchDropdown
              value={base}
              options={baseBranches}
              open={baseDdOpen}
              onToggle={() => setBaseDdOpen((v) => !v)}
              onPick={(b) => {
                setBase(b);
                setBaseDdOpen(false);
              }}
              showChip
              minWidth={260}
            />
            <span style={{ color: '#6b7280', fontSize: 13 }}>from</span>
            <BranchDropdown
              value={head}
              options={baseBranches.filter((b) => b !== base)}
              open={headDdOpen}
              onToggle={() => setHeadDdOpen((v) => !v)}
              onPick={(b) => {
                setHead(b);
                setHeadDdOpen(false);
              }}
              placeholder="(No branch selected)"
              showChip
              minWidth={260}
            />
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 13,
                color: '#374151',
                cursor: 'pointer',
                marginLeft: 4,
              }}
            >
              <input
                type="checkbox"
                checked={mergeWhenReady}
                onChange={(e) => setMergeWhenReady(e.target.checked)}
                style={{ accentColor: '#2563eb' }}
              />
              <span style={{ textDecoration: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: 3 }}>
                Merge when ready
              </span>
            </label>
          </div>
        </Field>
      </div>
    </div>
  );
}

function Field({
  label,
  required,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ marginBottom: 6, fontSize: 13, color: '#111827' }}>
        <span style={{ fontWeight: 600 }}>{label}</span>
        {required && (
          <span style={{ marginLeft: 4, fontWeight: 400, color: '#6b7280' }}>(required)</span>
        )}
      </div>
      {children}
      {error && (
        <div style={{ marginTop: 4, fontSize: 12, color: ERROR_TEXT }}>{error}</div>
      )}
    </div>
  );
}

function BranchDropdown({
  value,
  options,
  open,
  onToggle,
  onPick,
  placeholder,
  showChip,
  minWidth,
}: {
  value: string | null;
  options: string[];
  open: boolean;
  onToggle: () => void;
  onPick: (branch: string) => void;
  placeholder?: string;
  showChip?: boolean;
  minWidth?: number;
}) {
  return (
    <div style={{ position: 'relative', minWidth: minWidth ?? 220 }}>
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
        {showChip && value !== null && (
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
        )}
        {showChip && value === null && (
          <span style={{ display: 'inline-flex', color: '#9ca3af' }}>
            {renderIconByName('git-branch', 12, '#9ca3af')}
          </span>
        )}
        <span
          style={{
            flex: 1,
            textAlign: 'left',
            color: value === null ? '#9ca3af' : '#111827',
          }}
        >
          {value ?? placeholder ?? 'Select…'}
        </span>
        <span style={{ color: '#6b7280', fontSize: 10 }}>▾</span>
      </button>
      {open && (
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
            zIndex: 20,
            maxHeight: 220,
            overflow: 'auto',
          }}
        >
          {options.length === 0 ? (
            <div style={{ padding: '8px 10px', fontSize: 12, color: '#6b7280' }}>
              No branches available
            </div>
          ) : (
            options.map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => onPick(b)}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: '6px 10px',
                  fontSize: 13,
                  color: '#111827',
                  background: b === value ? '#f3f4f6' : 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = '#f3f4f6')}
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = b === value ? '#f3f4f6' : 'transparent')
                }
              >
                {b}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
