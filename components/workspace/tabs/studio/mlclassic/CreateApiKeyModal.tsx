'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

import { useCreateApiKey } from '@/lib/query/apiKeys';
import type { ApiKey } from '@/lib/api-keys/types';
import s from './mlModelWizard.module.css';
import a from './apiKeys.module.css';

// ─────────────────────────────────────────────────────────────────────
// CreateApiKeyModal — two-pane state machine
//
//   Pane 1 ("name"):    label input + Create button.
//   Pane 2 ("created"): warning + readonly mono token + Copy + Done.
//                       Done is disabled for 3s to force the user to
//                       acknowledge the show-once warning before
//                       closing.
//
// Security contract (do NOT regress):
//   - The plaintext `token` lives in component-local state ONLY in
//     pane 2. On unmount we zero it out (no chance of it lingering
//     in DevTools after close).
//   - The token never goes to console.log / toast / any prop drilling
//     to children. Copy uses navigator.clipboard.writeText() directly.
//   - We do call `onCreated(token, apiKey)` so the parent
//     (LiveDeploymentTab) can stash plaintext in its session map for
//     auto-filling the curl. The parent is documented to keep this
//     in a useRef (not state) so it never serializes to React DevTools.
// ─────────────────────────────────────────────────────────────────────

interface Props {
  onClose: () => void;
  /** Called with the plaintext token + the new ApiKey row right after
   *  successful creation. Parent uses this to stash the plaintext in
   *  its session-only map. The token MUST NOT be re-emitted anywhere. */
  onCreated?: (token: string, apiKey: ApiKey) => void;
}

const MIN_DISMISS_MS = 3000;

export default function CreateApiKeyModal({ onClose, onCreated }: Props) {
  const [pane, setPane] = useState<'name' | 'created'>('name');
  const [name, setName] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [createdKey, setCreatedKey] = useState<ApiKey | null>(null);
  const [copied, setCopied] = useState(false);
  const [dismissUnlocked, setDismissUnlocked] = useState(false);
  const createdAtRef = useRef<number | null>(null);

  const createMut = useCreateApiKey();

  // Esc closes — but only in the 'name' pane, NOT in 'created' (force
  // the user to interact with the show-once warning).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pane === 'name' && !createMut.isPending) {
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pane, createMut.isPending, onClose]);

  // 3s dismiss lock once we hit the 'created' pane.
  useEffect(() => {
    if (pane !== 'created') return;
    createdAtRef.current = Date.now();
    setDismissUnlocked(false);
    const t = window.setTimeout(() => setDismissUnlocked(true), MIN_DISMISS_MS);
    return () => window.clearTimeout(t);
  }, [pane]);

  // Belt-and-braces: clear token state when this component unmounts so
  // it can't be inspected in React DevTools after close.
  useEffect(() => {
    return () => {
      setToken(null);
    };
  }, []);

  const trimmed = name.trim();
  const canCreate = trimmed.length > 0 && trimmed.length <= 100 && !createMut.isPending;

  const handleCreate = useCallback(async () => {
    if (!canCreate) return;
    try {
      const result = await createMut.mutateAsync(trimmed);
      setToken(result.token);
      setCreatedKey(result.apiKey);
      onCreated?.(result.token, result.apiKey);
      setPane('created');
    } catch (err) {
      toast.error('Could not create API key', {
        description: err instanceof Error ? err.message : String(err),
        duration: 5000,
      });
    }
  }, [canCreate, trimmed, createMut, onCreated]);

  const handleCopy = useCallback(async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Could not copy', {
        description: 'Clipboard access denied by the browser.',
      });
    }
  }, [token]);

  const handleDone = useCallback(() => {
    if (!dismissUnlocked) return;
    setToken(null);
    onClose();
  }, [dismissUnlocked, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.reviewModalOverlay}
      // Click-outside only closes in pane 'name'. In 'created' the user
      // must interact with Done explicitly so the warning isn't skipped.
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        if (pane === 'name' && !createMut.isPending) onClose();
      }}
    >
      <div className={s.promoteModalCard} role="dialog" aria-modal="true">
        <div className={s.promoteModalHeader}>
          <h3 className={s.promoteModalTitle}>
            {pane === 'name' ? 'Create API key' : 'API key created'}
          </h3>
          {pane === 'name' && (
            <button
              type="button"
              className={s.promoteModalCloseBtn}
              onClick={onClose}
              disabled={createMut.isPending}
              aria-label="Close"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          )}
        </div>

        <div className={s.promoteModalBody}>
          {pane === 'name' && (
            <>
              <label>
                <span className={a.fieldLabel}>Name</span>
                <input
                  type="text"
                  className={a.nameInput}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && canCreate) handleCreate(); }}
                  placeholder="e.g. Production backend"
                  maxLength={100}
                  autoFocus
                  disabled={createMut.isPending}
                />
              </label>
              <p className={a.fieldHint}>
                API keys can call any <code>/api/ml/*</code> endpoint on behalf of this
                workspace. They cannot manage members, billing, or other keys.
              </p>
            </>
          )}

          {pane === 'created' && token && createdKey && (
            <>
              <div className={a.warningBox}>
                <svg className={a.warningIcon} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path d="M10 1l9 17H1L10 1zm0 5v6m0 2v1" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" />
                </svg>
                <div className={a.warningText}>
                  <span className={a.warningTextTitle}>Copy this now — you won&apos;t see it again.</span>
                  Store it in your password manager or backend secret store. If you lose it,
                  you&apos;ll need to revoke and create a new one.
                </div>
              </div>

              <div className={a.tokenRow}>
                <input
                  type="text"
                  className={a.tokenInput}
                  value={token}
                  readOnly
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  className={`${a.tokenCopyBtn} ${copied ? a.tokenCopyBtnCopied : ''}`}
                  onClick={handleCopy}
                >
                  {copied ? '✓ Copied' : 'Copy'}
                </button>
              </div>

              <p className={a.usageHint}>
                Use in <code>Authorization: Bearer &lt;token&gt;</code>. The dashboard will
                show this key as <code>{createdKey.prefix}…{createdKey.last4}</code> from
                now on.
              </p>
            </>
          )}
        </div>

        <div className={s.promoteModalFooter}>
          {pane === 'name' && (
            <>
              <button
                type="button"
                className={s.reviewModalCancelBtn}
                onClick={onClose}
                disabled={createMut.isPending}
              >
                Cancel
              </button>
              <button
                type="button"
                className={s.reviewModalConfirmBtn}
                onClick={handleCreate}
                disabled={!canCreate}
              >
                {createMut.isPending ? 'Creating…' : 'Create key'}
              </button>
            </>
          )}
          {pane === 'created' && (
            <button
              type="button"
              className={s.reviewModalConfirmBtn}
              onClick={handleDone}
              disabled={!dismissUnlocked}
              title={dismissUnlocked ? '' : 'Read the warning above — Done unlocks in a moment'}
            >
              {dismissUnlocked ? 'Done' : 'Done (read warning…)'}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
