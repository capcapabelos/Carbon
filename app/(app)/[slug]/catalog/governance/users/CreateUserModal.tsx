// app/(app)/[slug]/catalog/governance/users/CreateUserModal.tsx
// "Create user" — the direct-creation counterpart to InviteUserModal's
// email-first invite. No email is sent: the admin sets the person up with
// a generated password and hands it over out of band (useful for
// offline-onboarded people, service-style accounts, or when Clerk's invite
// email isn't reaching an inbox). Same two-pane show-once state machine as
// ../api-tokens/CreateApiTokenModal.tsx:
//
//   Pane 'form':    First name / Last name / Email / Role + Create/Cancel.
//   Pane 'created':  warning + CodeSnippet (read-only, copy built in) +
//                    a single Done button, disabled for 3s so the
//                    show-once warning can't be skipped by a reflex click.
//
// Security contract (do NOT regress) — mirrors CreateApiTokenModal.tsx:
//   - The plaintext password lives in component-local state ONLY while
//     this modal is mounted, and only in the 'created' pane. Cleared on
//     unmount so it can't linger in React DevTools after close.
//   - Never logged, never toasted, never passed to a parent. Copy goes
//     through CodeSnippet's built-in clipboard handling.
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, TextInput, Select, SelectItem, CodeSnippet, InlineNotification } from '@carbon/react';
import { toast } from 'sonner';
import { useCreateMember } from '@/lib/query/members';
import type { RoleOption } from './useOrgRoles';
import styles from './users.module.css';

const MIN_DISMISS_MS = 3000;
const DEFAULT_ROLE_KEY = 'org:member';
const FALLBACK_ROLE_KEY = 'org:guest';

interface Props {
  roles: RoleOption[];
  rolesLoading: boolean;
  onClose: () => void;
}

export default function CreateUserModal({ roles, rolesLoading, onClose }: Props) {
  const [pane, setPane] = useState<'form' | 'created'>('form');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  const [password, setPassword] = useState<string | null>(null);
  const [createdEmail, setCreatedEmail] = useState('');
  const [dismissUnlocked, setDismissUnlocked] = useState(false);
  const dismissTimer = useRef<number | null>(null);

  const createMut = useCreateMember();

  // Fill the default role once the shared fetch (owned by UsersClient)
  // resolves — same "arrive late" handling as InviteUserModal.
  useEffect(() => {
    if (role || roles.length === 0) return;
    const keys = new Set(roles.map((r) => r.key));
    if (keys.has(DEFAULT_ROLE_KEY)) setRole(DEFAULT_ROLE_KEY);
    else if (keys.has(FALLBACK_ROLE_KEY)) setRole(FALLBACK_ROLE_KEY);
    else setRole(roles[0].key);
  }, [roles, role]);

  useEffect(() => {
    if (pane !== 'created') return;
    setDismissUnlocked(false);
    dismissTimer.current = window.setTimeout(() => setDismissUnlocked(true), MIN_DISMISS_MS);
    return () => {
      if (dismissTimer.current) window.clearTimeout(dismissTimer.current);
    };
  }, [pane]);

  // Belt-and-braces: drop the plaintext password from state on unmount.
  useEffect(() => () => setPassword(null), []);

  const trimmedEmail = email.trim();
  const canCreate = trimmedEmail.length > 0 && trimmedEmail.includes('@') && !!role && !createMut.isPending && !rolesLoading;

  const handleCreate = useCallback(async () => {
    if (!canCreate) return;
    try {
      const result = await createMut.mutateAsync({
        email: trimmedEmail,
        firstName: firstName.trim() || undefined,
        lastName: lastName.trim() || undefined,
        role,
      });
      setPassword(result.temporaryPassword);
      setCreatedEmail(trimmedEmail);
      setPane('created');
    } catch (err) {
      toast.error('Could not create user', {
        description: err instanceof Error ? err.message : String(err),
        duration: 5000,
      });
    }
  }, [canCreate, trimmedEmail, firstName, lastName, role, createMut]);

  const handleDone = useCallback(() => {
    if (!dismissUnlocked) return;
    setPassword(null);
    onClose();
  }, [dismissUnlocked, onClose]);

  const handleFormClose = useCallback(() => {
    if (!createMut.isPending) onClose();
  }, [createMut.isPending, onClose]);

  if (pane === 'created') {
    return (
      <Modal
        open
        modalHeading="User created"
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
          subtitle="Share it with the user through a channel other than email (Slack, in person, etc). They can change it after signing in."
        />

        <p className={styles.tokenSnippetLabel}>Temporary password</p>
        {password && (
          <CodeSnippet type="single" feedback="Copied to clipboard" wrapText>
            {password}
          </CodeSnippet>
        )}

        <p className={styles.usageHint}>
          <strong>{createdEmail}</strong> now has active access to this workspace — no
          invitation to accept, no email sent.
        </p>

        {!dismissUnlocked && (
          <p className={styles.dismissHint}>Read the warning above — Done unlocks in a moment.</p>
        )}
      </Modal>
    );
  }

  return (
    <Modal
      open
      modalHeading="Create user"
      primaryButtonText={createMut.isPending ? 'Creating…' : 'Create user'}
      secondaryButtonText="Cancel"
      primaryButtonDisabled={!canCreate}
      onRequestClose={handleFormClose}
      onRequestSubmit={handleCreate}
      onSecondarySubmit={handleFormClose}
    >
      <div className={styles.inviteForm}>
        <div className={styles.nameRow}>
          <TextInput
            id="create-user-first-name"
            labelText="First name"
            placeholder="Jane"
            value={firstName}
            disabled={createMut.isPending}
            onChange={(e) => setFirstName(e.target.value)}
          />
          <TextInput
            id="create-user-last-name"
            labelText="Last name"
            placeholder="Doe"
            value={lastName}
            disabled={createMut.isPending}
            onChange={(e) => setLastName(e.target.value)}
          />
        </div>

        <TextInput
          id="create-user-email"
          labelText="Email address"
          placeholder="person@company.com"
          type="email"
          value={email}
          disabled={createMut.isPending}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && canCreate) handleCreate(); }}
        />

        <Select
          id="create-user-role"
          labelText="Role"
          value={role}
          disabled={createMut.isPending || rolesLoading || roles.length === 0}
          onChange={(e) => setRole(e.target.value)}
        >
          {rolesLoading && <SelectItem value="" text="Loading roles…" />}
          {!rolesLoading && roles.length === 0 && <SelectItem value="" text="No roles available" />}
          {roles.map((r) => (
            <SelectItem key={r.id} value={r.key} text={r.name} />
          ))}
        </Select>

        <p className={styles.usageHint}>
          Creates the user immediately with a generated password — no invitation email. You&apos;ll
          see the password once, right after creating the account.
        </p>
      </div>
    </Modal>
  );
}
