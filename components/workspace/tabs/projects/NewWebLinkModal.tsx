// components/workspace/tabs/projects/NewWebLinkModal.tsx
// "New web link" modal — give the link a title + URL, then Create.
// Replaces the old browser prompt() flow for the +New › Web link action.

'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

const overlay: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(17,20,24,.45)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
};
const card: React.CSSProperties = {
  width: 560, maxWidth: 'calc(100vw - 32px)', background: 'var(--ws-bg-elevated)',
  border: '1px solid var(--ws-border)', borderRadius: 4, boxShadow: '0 12px 40px rgba(0,0,0,.28)',
  display: 'flex', flexDirection: 'column', fontFamily: 'inherit',
};
const header: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 9, padding: '10px 16px',
  borderBottom: '1px solid var(--ws-border-subtle)',
};
const titleText: React.CSSProperties = { fontSize: 15, fontWeight: 600, color: 'var(--ws-text)', flex: 1 };
const closeBtn: React.CSSProperties = {
  width: 26, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  border: 'none', background: 'none', color: 'var(--ws-text-tertiary)', cursor: 'pointer', borderRadius: 3,
};
const body: React.CSSProperties = { padding: '13px 18px 4px', display: 'flex', flexDirection: 'column', gap: 12 };
const label: React.CSSProperties = { fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', marginBottom: 5, display: 'block' };
const inputWrap: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px',
  border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg)',
};
const inputEl: React.CSSProperties = {
  flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'none',
  fontSize: 13, color: 'var(--ws-text)', fontFamily: 'inherit', padding: 0,
};
const footer: React.CSSProperties = {
  display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '11px 16px',
  borderTop: '1px solid var(--ws-border-subtle)',
};
const cancelBtn: React.CSSProperties = {
  padding: '6px 14px', borderRadius: 3, border: '1px solid var(--ws-border)',
  background: 'var(--ws-bg-elevated)', color: 'var(--ws-text)', fontSize: 13, fontWeight: 500,
  cursor: 'pointer', fontFamily: 'inherit',
};

export default function NewWebLinkModal({
  onCancel, onCreate,
}: {
  onCancel: () => void;
  onCreate: (title: string, url: string) => void | Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [creating, setCreating] = useState(false);

  const valid = title.trim().length > 0 && url.trim().length > 0;

  const submit = async () => {
    if (!valid || creating) return;
    setCreating(true);
    try { await onCreate(title.trim(), url.trim()); }
    finally { setCreating(false); }
  };

  const createBtn: React.CSSProperties = {
    padding: '6px 16px', borderRadius: 3, border: 'none',
    background: valid ? '#238551' : 'rgba(35,133,81,.45)', color: '#fff',
    fontSize: 13, fontWeight: 600, cursor: valid && !creating ? 'pointer' : 'default', fontFamily: 'inherit',
  };

  return createPortal(
    <div style={overlay} onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div style={card} role="dialog" aria-modal="true" aria-label="New web link">
        <div style={header}>
          {renderIconByName('link', 16, 'var(--ws-text-secondary)')}
          <span style={titleText}>New web link</span>
          <button style={closeBtn} onClick={onCancel} aria-label="Close">
            {renderIconByName('cross', 15, 'currentColor')}
          </button>
        </div>

        <div style={body}>
          <div>
            <label style={label}>Link title</label>
            <div style={inputWrap}>
              {renderIconByName('globe', 14, 'var(--ws-text-tertiary)')}
              <input
                style={inputEl}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter' && valid) submit(); }}
              />
            </div>
          </div>
          <div>
            <label style={label}>Link</label>
            <div style={inputWrap}>
              {renderIconByName('link', 14, 'var(--ws-text-tertiary)')}
              <input
                style={inputEl}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://www.example.com"
                onKeyDown={(e) => { if (e.key === 'Enter' && valid) submit(); }}
              />
            </div>
          </div>
        </div>

        <div style={footer}>
          <button style={cancelBtn} onClick={onCancel} disabled={creating}>Cancel</button>
          <button style={createBtn} onClick={submit} disabled={!valid || creating}>
            {creating ? 'Creating…' : 'Create'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
