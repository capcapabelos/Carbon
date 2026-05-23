'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

import { useApiKeys, useRevokeApiKey } from '@/lib/query/apiKeys';
import { API_KEYS_PER_WORKSPACE_MAX } from '@/lib/api-keys';
import type { ApiKey } from '@/lib/api-keys/types';
import CreateApiKeyModal from './CreateApiKeyModal';
import s from './mlModelWizard.module.css';
import a from './apiKeys.module.css';

// ─────────────────────────────────────────────────────────────────────
// ManageKeysModal — list of workspace API keys, with revoke + create.
//
// Pattern: same modal scaffolding as ArchiveVersionDialog (reuse the
// promoteModalCard / promoteModalHeader / promoteModalFooter classes
// from mlModelWizard.module.css) so it visually belongs to the ML
// surfaces.
//
// Cap-aware: header shows "X of 25 keys" — when X reaches the cap,
// the Create button is disabled with a tooltip explaining why.
//
// Revoke flow: two-click confirmation per row (first click arms the
// button red, second confirms). Same pattern as TagChip in TagsPanel
// — keeps the modal flat (no nested confirm dialogs) while still
// guarding against accidental clicks.
// ─────────────────────────────────────────────────────────────────────

interface Props {
  /** Called by the modal when the user clicks the X / clicks outside. */
  onClose: () => void;
  /** Optional callback when a new key is created via the embedded
   *  Create button. Parent (LiveDeploymentTab) uses this to stash
   *  the plaintext in its session map. */
  onKeyCreated?: (token: string, apiKey: ApiKey) => void;
}

function relativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  try {
    const sec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    return `${Math.floor(hr / 24)}d ago`;
  } catch {
    return '';
  }
}

export default function ManageKeysModal({ onClose, onKeyCreated }: Props) {
  const [showRevoked, setShowRevoked] = useState(false);
  const [showCreate, setShowCreate] = useState(false);

  const keysQuery = useApiKeys({ includeRevoked: showRevoked });
  const revokeMut = useRevokeApiKey();

  // Esc closes the manage modal (but NOT if the create child modal is
  // open — that handles its own Escape).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showCreate) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showCreate, onClose]);

  const keys: ApiKey[] = useMemo(() => keysQuery.data ?? [], [keysQuery.data]);
  const activeCount = useMemo(() => keys.filter((k) => k.revokedAt === null).length, [keys]);
  const capReached = activeCount >= API_KEYS_PER_WORKSPACE_MAX;
  const capWarn = activeCount >= API_KEYS_PER_WORKSPACE_MAX - 3;

  if (typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div
        className={s.reviewModalOverlay}
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        <div className={a.manageCard} role="dialog" aria-modal="true">

          {/* Header */}
          <div className={s.promoteModalHeader}>
            <h3 className={s.promoteModalTitle}>API keys</h3>
            <button
              type="button"
              className={s.promoteModalCloseBtn}
              onClick={onClose}
              aria-label="Close"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>

          {/* Toolbar: cap + show-revoked toggle + create button */}
          <div className={a.manageToolbar}>
            <div className={a.manageToolbarLeft}>
              <span>
                <span className={`${a.manageCapBadge} ${capWarn ? a.manageCapBadgeWarn : ''}`}>
                  {activeCount}
                </span>{' '}
                of {API_KEYS_PER_WORKSPACE_MAX} active keys
              </span>
              <label className={a.manageToggle}>
                <input
                  type="checkbox"
                  checked={showRevoked}
                  onChange={(e) => setShowRevoked(e.target.checked)}
                />
                <span>Show revoked</span>
              </label>
            </div>
            <button
              type="button"
              className={a.manageCreateBtn}
              onClick={() => setShowCreate(true)}
              disabled={capReached}
              title={capReached
                ? `Active key cap reached (${API_KEYS_PER_WORKSPACE_MAX}). Revoke one to create another.`
                : ''}
            >
              + Create key
            </button>
          </div>

          {/* List */}
          <div className={a.manageList}>
            {keysQuery.isLoading && (
              <div className={a.manageEmpty}>Loading keys…</div>
            )}
            {!keysQuery.isLoading && keys.length === 0 && (
              <div className={a.manageEmpty}>
                {showRevoked
                  ? 'No keys at all yet. Click + Create key to make your first one.'
                  : 'No active keys. Click + Create key above.'}
              </div>
            )}
            {keys.map((k) => (
              <KeyRow
                key={k.id}
                apiKey={k}
                onRevoke={async () => {
                  try {
                    await revokeMut.mutateAsync(k.id);
                    toast.success(`Key "${k.name}" revoked`, {
                      description: 'Integrations using this key will get 401 immediately.',
                      duration: 3500,
                    });
                  } catch (err) {
                    toast.error('Revoke failed', {
                      description: err instanceof Error ? err.message : String(err),
                      duration: 5000,
                    });
                  }
                }}
              />
            ))}
          </div>
        </div>
      </div>

      {showCreate && (
        <CreateApiKeyModal
          onClose={() => setShowCreate(false)}
          onCreated={(token, apiKey) => {
            onKeyCreated?.(token, apiKey);
          }}
        />
      )}
    </>,
    document.body,
  );
}


// ─────────────────────────────────────────────────────────────────────
// Sub-component: per-row arm-then-confirm revoke
// ─────────────────────────────────────────────────────────────────────

function KeyRow({ apiKey, onRevoke }: { apiKey: ApiKey; onRevoke: () => Promise<void> }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const isRevoked = apiKey.revokedAt !== null;

  // Disarm after 2.2s so an accidentally-armed row recovers.
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 2200);
    return () => window.clearTimeout(t);
  }, [armed]);

  const handleClick = useCallback(async () => {
    if (busy || isRevoked) return;
    if (!armed) {
      setArmed(true);
      return;
    }
    setBusy(true);
    try { await onRevoke(); } finally { setBusy(false); setArmed(false); }
  }, [armed, busy, isRevoked, onRevoke]);

  return (
    <div className={`${a.manageRow} ${isRevoked ? a.manageRowRevoked : ''}`}>
      <div className={a.manageRowName} title={apiKey.name}>{apiKey.name}</div>
      <div className={a.manageRowToken} title={`${apiKey.prefix}…${apiKey.last4}`}>
        {apiKey.prefix}…{apiKey.last4}
      </div>
      <div
        className={`${a.manageRowMeta} ${apiKey.lastUsedAt ? '' : a.manageRowMetaNever}`}
        title={apiKey.lastUsedAt ?? 'Never used'}
      >
        Used {relativeTime(apiKey.lastUsedAt)}
      </div>
      <div className={a.manageRowMeta} title={apiKey.createdAt}>
        Created {relativeTime(apiKey.createdAt)}
      </div>
      {isRevoked ? (
        <span className={a.manageRowRevokedBadge}>Revoked</span>
      ) : (
        <button
          type="button"
          className={`${a.manageRowRevokeBtn} ${armed ? a.manageRowRevokeBtnArmed : ''}`}
          onClick={handleClick}
          disabled={busy}
          title={armed ? 'Click again to confirm' : 'Revoke this key'}
        >
          {busy ? 'Revoking…' : armed ? 'Confirm?' : 'Revoke'}
        </button>
      )}
    </div>
  );
}
