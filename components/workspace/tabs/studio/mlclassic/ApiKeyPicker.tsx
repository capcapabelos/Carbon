'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import { useApiKeys } from '@/lib/query/apiKeys';
import type { ApiKey } from '@/lib/api-keys/types';
import CreateApiKeyModal from './CreateApiKeyModal';
import ManageKeysModal from './ManageKeysModal';
import a from './apiKeys.module.css';

// ─────────────────────────────────────────────────────────────────────
// ApiKeyPicker — elegant card replacing the original single-row picker.
//
// Three visual states:
//   1. EMPTY  → no keys exist. Dashed-border card with centered CTA
//               "Create your first key".
//   2. LINKED → a key is picked but we don't have its plaintext in this
//               session. Shows prefix…last4 + hint to paste the stored
//               secret. Switch + Manage actions in footer.
//   3. READY  → key is picked AND plaintext is in session memory (the
//               user just created it). Card tints green, shows the
//               full token in an isolated copyable row, with a Copy
//               button for the token alone (separate from the snippet
//               Copy below).
//
// Security: this component receives `realToken` as a prop. It is used
// to render an <input readOnly value={token}> and to feed
// navigator.clipboard.writeText(token) on Copy. No other code path
// touches it. When the parent's session map is cleared, the prop
// becomes null and this component automatically reverts to the
// LINKED state without rendering the token anywhere.
// ─────────────────────────────────────────────────────────────────────

interface Props {
  selectedKeyId: string | null;
  /** Plaintext for the picked key if available in this session
   *  (just-created path). null = render LINKED state. */
  realToken: string | null;
  onSelect: (keyId: string | null, key: ApiKey | null) => void;
  /** Called by the embedded create flow so the parent can stash
   *  plaintext for the just-created key in its session map. */
  onKeyCreated?: (token: string, apiKey: ApiKey) => void;
}

export default function ApiKeyPicker({
  selectedKeyId, realToken, onSelect, onKeyCreated,
}: Props) {
  const [showCreate, setShowCreate] = useState(false);
  const [showManage, setShowManage] = useState(false);

  // Picker only ever shows active keys — revoked ones would be
  // confusing in the curl context. ManageKeysModal handles revoked
  // visibility separately.
  const keysQuery = useApiKeys({ includeRevoked: false });
  const keys = keysQuery.data ?? [];

  // Auto-clear selection if the chosen key disappears (e.g. revoked
  // from another tab). Must be a side-effect — calling onSelect during
  // render would setState on the parent and React (correctly) yells.
  useEffect(() => {
    if (keysQuery.isLoading) return;
    if (selectedKeyId === null) return;
    const stillExists = keys.some((k) => k.id === selectedKeyId);
    if (!stillExists) onSelect(null, null);
  }, [keys, keysQuery.isLoading, selectedKeyId, onSelect]);

  const selectedKey = selectedKeyId
    ? keys.find((k) => k.id === selectedKeyId) ?? null
    : null;

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const id = e.target.value || null;
      if (id === null) { onSelect(null, null); return; }
      const k = keys.find((row) => row.id === id) ?? null;
      onSelect(id, k);
    },
    [keys, onSelect],
  );

  // ── Loading: same shell as the empty card so layout doesn't jump.
  if (keysQuery.isLoading) {
    return (
      <div className={`${a.card} ${a.cardEmpty}`}>
        <div className={a.cardIconWrap}><LockIcon /></div>
        <div className={a.cardBody}>
          <div className={a.cardEmptyName}>Loading API keys…</div>
        </div>
      </div>
    );
  }

  // ── EMPTY state ───────────────────────────────────────────────
  if (keys.length === 0) {
    return (
      <>
        <div className={`${a.card} ${a.cardEmpty}`}>
          <div className={a.cardIconWrap}><LockIcon /></div>
          <div className={a.cardBody}>
            <div className={a.cardTopRow}>
              <span className={a.cardEmptyName}>No API key yet</span>
              <button
                type="button"
                className={a.cardEmptyCta}
                onClick={() => setShowCreate(true)}
              >
                + Create your first key
              </button>
            </div>
            <div className={a.cardSubtle}>
              Calls to <code>/api/ml/predict/…</code> from outside the browser need
              one to authenticate. Keys are workspace-scoped and revocable.
            </div>
          </div>
        </div>

        {showCreate && (
          <CreateApiKeyModal
            onClose={() => setShowCreate(false)}
            onCreated={(token, key) => {
              onKeyCreated?.(token, key);
              onSelect(key.id, key);
            }}
          />
        )}
      </>
    );
  }

  // ── Has keys but NONE selected yet ────────────────────────────
  if (!selectedKey) {
    return (
      <>
        <div className={a.card}>
          <div className={a.cardIconWrap}><LockIcon /></div>
          <div className={a.cardBody}>
            <div className={a.cardTopRow}>
              <span className={a.cardEmptyName}>Pick a key to authenticate</span>
              <span className={`${a.cardBadge} ${a.cardBadgeLinked}`}>
                <span className={a.cardBadgeDot} />
                {keys.length} available
              </span>
            </div>
            <div className={a.cardActions}>
              <div className={a.cardActionsLeft}>
                <KeySwitcher
                  keys={keys}
                  selectedKeyId={null}
                  onChange={handleChange}
                />
              </div>
              <button
                type="button"
                className={a.cardActionLink}
                onClick={() => setShowManage(true)}
              >
                Manage all keys
              </button>
            </div>
          </div>
        </div>

        {showManage && (
          <ManageKeysModal
            onClose={() => setShowManage(false)}
            onKeyCreated={(token, key) => {
              onKeyCreated?.(token, key);
              onSelect(key.id, key);
            }}
          />
        )}
      </>
    );
  }

  // ── READY (realToken present) or LINKED (no realToken) ───────
  const isReady = realToken !== null;
  return (
    <>
      <div className={`${a.card} ${isReady ? a.cardReady : ''}`}>
        <div className={a.cardIconWrap}><LockIcon /></div>
        <div className={a.cardBody}>
          <div className={a.cardTopRow}>
            <span className={a.cardName}>{selectedKey.name}</span>
            {isReady ? (
              <span className={`${a.cardBadge} ${a.cardBadgeReady}`}>
                <CheckIcon /> Ready
              </span>
            ) : (
              <span className={`${a.cardBadge} ${a.cardBadgeLinked}`}>
                <span className={a.cardBadgeDot} />
                Linked
              </span>
            )}
          </div>

          {isReady && realToken ? (
            <TokenRow token={realToken} />
          ) : (
            <div className={a.cardPrefix}>
              {selectedKey.prefix}…{selectedKey.last4}
            </div>
          )}

          <div className={a.cardSubtle}>
            {isReady
              ? <>In browser memory until you reload — the dashboard won&apos;t be able to show it again.</>
              : <>The dashboard doesn&apos;t store the full secret. Paste your saved value in the snippet below.</>
            }
          </div>

          <div className={a.cardActions}>
            <div className={a.cardActionsLeft}>
              <KeySwitcher
                keys={keys}
                selectedKeyId={selectedKey.id}
                onChange={handleChange}
              />
            </div>
            <button
              type="button"
              className={a.cardActionLink}
              onClick={() => setShowManage(true)}
            >
              Manage all keys
            </button>
          </div>
        </div>
      </div>

      {showManage && (
        <ManageKeysModal
          onClose={() => setShowManage(false)}
          onKeyCreated={(token, key) => {
            onKeyCreated?.(token, key);
            onSelect(key.id, key);
          }}
        />
      )}
    </>
  );
}


// ─────────────────────────────────────────────────────────────────────
// Sub-components
// ─────────────────────────────────────────────────────────────────────

function KeySwitcher({
  keys, selectedKeyId, onChange,
}: {
  keys: ApiKey[];
  selectedKeyId: string | null;
  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void;
}) {
  return (
    <div className={a.cardSwitchWrap}>
      <select
        className={a.cardSwitchSelect}
        value={selectedKeyId ?? ''}
        onChange={onChange}
        aria-label="Switch API key"
      >
        <option value="">— Select a key —</option>
        {keys.map((k) => (
          <option key={k.id} value={k.id}>
            {k.name} · {k.prefix}…{k.last4}
          </option>
        ))}
      </select>
      <span className={a.cardSwitchCaret} aria-hidden="true">▾</span>
    </div>
  );
}

function TokenRow({ token }: { token: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = useCallback(async () => {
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

  return (
    <div className={a.cardTokenRow}>
      <input
        type="text"
        className={a.cardTokenMono}
        value={token}
        readOnly
        onFocus={(e) => e.currentTarget.select()}
        aria-label="API token (read-only)"
      />
      <button
        type="button"
        className={`${a.cardTokenCopyBtn} ${copied ? a.cardTokenCopyBtnCopied : ''}`}
        onClick={handleCopy}
      >
        {copied ? '✓ Copied' : 'Copy token'}
      </button>
    </div>
  );
}

function LockIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M6 9V7a4 4 0 0 1 8 0v2M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z"
        stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
      />
      <circle cx="10" cy="13" r="1.1" fill="currentColor" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M2 6.5l2.5 2.5L10 3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
