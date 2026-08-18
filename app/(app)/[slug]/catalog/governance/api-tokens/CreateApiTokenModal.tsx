// app/(app)/[slug]/catalog/governance/api-tokens/CreateApiTokenModal.tsx
// Two-pane Carbon Modal, same state machine as the ML surface's
// CreateApiKeyModal.tsx (components/workspace/tabs/studio/mlclassic) but
// rebuilt on real @carbon/react — this feature doesn't share CSS/logic
// with that one, same isolation discipline as the rest of this route.
//
//   Pane 'name':    TextInput + Create/Cancel.
//   Pane 'created':  warning + CodeSnippet (read-only, copy built in) +
//                    a single Done button, disabled for 3s so the
//                    show-once warning can't be skipped by a reflex click.
//
// Security contract (do NOT regress) — same as the ML modal this is
// modeled on:
//   - The plaintext token lives in component-local state ONLY while this
//     modal is mounted, and only in the 'created' pane. Cleared on
//     unmount so it can't linger in React DevTools after close.
//   - Never logged, never toasted, never passed to a parent. Copy goes
//     through CodeSnippet's built-in clipboard handling.
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, TextInput, CodeSnippet, InlineNotification } from '@carbon/react';
import { toast } from 'sonner';
import { useCreateApiKey } from '@/lib/query/apiKeys';
import styles from './apiTokens.module.css';

const MIN_DISMISS_MS = 3000;
const MAX_NAME_LEN = 100;

interface Props {
  onClose: () => void;
}

export default function CreateApiTokenModal({ onClose }: Props) {
  const [pane, setPane] = useState<'name' | 'created'>('name');
  const [name, setName] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [prefix, setPrefix] = useState('');
  const [last4, setLast4] = useState('');
  const [dismissUnlocked, setDismissUnlocked] = useState(false);
  const dismissTimer = useRef<number | null>(null);

  const createMut = useCreateApiKey();

  // 3s dismiss lock once the token is showing.
  useEffect(() => {
    if (pane !== 'created') return;
    setDismissUnlocked(false);
    dismissTimer.current = window.setTimeout(() => setDismissUnlocked(true), MIN_DISMISS_MS);
    return () => {
      if (dismissTimer.current) window.clearTimeout(dismissTimer.current);
    };
  }, [pane]);

  // Belt-and-braces: drop the plaintext token from state on unmount.
  useEffect(() => () => setToken(null), []);

  const trimmed = name.trim();
  const canCreate = trimmed.length > 0 && trimmed.length <= MAX_NAME_LEN && !createMut.isPending;

  const handleCreate = useCallback(async () => {
    if (!canCreate) return;
    try {
      const result = await createMut.mutateAsync(trimmed);
      setToken(result.token);
      setPrefix(result.apiKey.prefix);
      setLast4(result.apiKey.last4);
      setPane('created');
    } catch (err) {
      toast.error('Could not create API token', {
        description: err instanceof Error ? err.message : String(err),
        duration: 5000,
      });
    }
  }, [canCreate, trimmed, createMut]);

  const handleDone = useCallback(() => {
    if (!dismissUnlocked) return;
    setToken(null);
    onClose();
  }, [dismissUnlocked, onClose]);

  const handleNameClose = useCallback(() => {
    if (!createMut.isPending) onClose();
  }, [createMut.isPending, onClose]);

  if (pane === 'name') {
    return (
      <Modal
        open
        modalHeading="Create API token"
        primaryButtonText={createMut.isPending ? 'Creating…' : 'Create token'}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={!canCreate}
        onRequestClose={handleNameClose}
        onRequestSubmit={handleCreate}
        onSecondarySubmit={handleNameClose}
      >
        <TextInput
          id="api-token-name"
          labelText="Name"
          placeholder="e.g. Production backend"
          value={name}
          maxLength={MAX_NAME_LEN}
          disabled={createMut.isPending}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canCreate) handleCreate();
          }}
        />
        <p className={styles.usageHint}>
          Tokens authenticate requests to the platform API on behalf of this workspace. They
          can&apos;t manage members, billing, or other tokens.
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      open
      modalHeading="API token created"
      primaryButtonText="Done"
      primaryButtonDisabled={!dismissUnlocked}
      preventCloseOnClickOutside
      onRequestClose={handleDone}
      onRequestSubmit={handleDone}
    >
      <InlineNotification
        kind="warning"
        lowContrast
        hideCloseButton
        title="Copy this now — you won't see it again."
        subtitle="Store it in your password manager or backend secret store. If you lose it, revoke it and create a new one."
      />

      <p className={styles.tokenSnippetLabel}>Token</p>
      {token && (
        <CodeSnippet type="single" feedback="Copied to clipboard" wrapText>
          {token}
        </CodeSnippet>
      )}

      <p className={styles.usageHint}>
        Use it as <code>Authorization: Bearer &lt;token&gt;</code>. From now on the dashboard
        shows this token as <code>{prefix}…{last4}</code>.
      </p>

      {!dismissUnlocked && (
        <p className={styles.dismissHint}>Read the warning above — Done unlocks in a moment.</p>
      )}
    </Modal>
  );
}
