// app/(app)/[slug]/catalog/governance/users/InviteUserModal.tsx
// Carbon rebuild of components/workspace/tabs/organization/InviteModal.tsx —
// same email-first invite flow and role default (org:guest falling back to
// org:member), rebuilt on @carbon/react. `roles` is fetched once by the
// parent (UsersClient) and shared with the Members table's inline role
// picker, so this modal doesn't run its own duplicate fetch.
// Invites go straight through the Clerk browser SDK (organization.inviteMember)
// — only role-change/remove proxy through our backend (see lib/query/members.ts).
'use client';

import { useEffect, useMemo, useState } from 'react';
import { Modal, TextInput, Select, SelectItem, InlineNotification } from '@carbon/react';
import { toast } from 'sonner';
import { getAppRootUrl } from '@/lib/workspace/url';
import type { RoleOption } from './useOrgRoles';
import styles from './users.module.css';

const DEFAULT_ROLE_KEY = 'org:guest';
const FALLBACK_ROLE_KEY = 'org:member';

interface Props {
  organization: any; // Clerk OrganizationResource
  roles: RoleOption[];
  rolesLoading: boolean;
  onClose: () => void;
  /** Called after a successful invite so the parent can refresh the roster. */
  onInvited: () => void;
}

export default function InviteUserModal({ organization, roles, rolesLoading, onClose, onInvited }: Props) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState(() => {
    const keys = new Set(roles.map((r) => r.key));
    if (keys.has(DEFAULT_ROLE_KEY)) return DEFAULT_ROLE_KEY;
    if (keys.has(FALLBACK_ROLE_KEY)) return FALLBACK_ROLE_KEY;
    return roles[0]?.key ?? '';
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The modal can mount before the parent's role fetch resolves (fast
  // click after page load) — `role` starts empty in that case, so once
  // `roles` arrives, fill in the same default/fallback the initializer
  // above tries first. No-ops once the user has picked something themselves
  // (their choice is always a member of `roles`, so this only fires while
  // `role` is still unset).
  useEffect(() => {
    if (role || roles.length === 0) return;
    const keys = new Set(roles.map((r) => r.key));
    if (keys.has(DEFAULT_ROLE_KEY)) setRole(DEFAULT_ROLE_KEY);
    else if (keys.has(FALLBACK_ROLE_KEY)) setRole(FALLBACK_ROLE_KEY);
    else setRole(roles[0].key);
  }, [roles, role]);

  const selectedRole = useMemo(() => roles.find((r) => r.key === role), [roles, role]);
  const trimmed = email.trim();
  const canInvite = trimmed.length > 0 && !!role && !busy && !rolesLoading;

  const handleInvite = async () => {
    if (!canInvite) return;
    setBusy(true);
    setError(null);
    try {
      await organization.inviteMember({
        emailAddress: trimmed,
        role,
        redirectUrl: getAppRootUrl('/sign-up'),
      });
      toast.success(`Invitation sent to ${trimmed}`, {
        description: "If it doesn't arrive, check the Invitations tab to copy the link manually.",
        duration: 4000,
      });
      onInvited();
      onClose();
    } catch (err: any) {
      const msg = err?.errors?.[0]?.message || err?.message || 'Failed to send invitation';
      setError(msg);
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      modalHeading="Invite a new user"
      primaryButtonText={busy ? 'Sending…' : 'Send invitation'}
      secondaryButtonText="Cancel"
      primaryButtonDisabled={!canInvite}
      onRequestClose={() => { if (!busy) onClose(); }}
      onRequestSubmit={handleInvite}
      onSecondarySubmit={() => { if (!busy) onClose(); }}
    >
      <div className={styles.inviteForm}>
        {error && (
          <InlineNotification kind="error" lowContrast hideCloseButton title="Couldn't send invitation" subtitle={error} />
        )}

        <TextInput
          id="invite-user-email"
          labelText="Email address"
          placeholder="person@company.com"
          type="email"
          value={email}
          disabled={busy}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && canInvite) handleInvite(); }}
        />

        <div>
          <Select
            id="invite-user-role"
            labelText="Role"
            value={role}
            disabled={busy || rolesLoading || roles.length === 0}
            onChange={(e) => setRole(e.target.value)}
          >
            {rolesLoading && <SelectItem value="" text="Loading roles…" />}
            {!rolesLoading && roles.length === 0 && <SelectItem value="" text="No roles available" />}
            {roles.map((r) => (
              <SelectItem key={r.id} value={r.key} text={r.name} />
            ))}
          </Select>
          {selectedRole?.description && (
            <p className={styles.roleDesc}>{selectedRole.description}</p>
          )}
        </div>

        <p className={styles.usageHint}>
          Clerk emails the invitee a personal sign-up link bound to this email and role. If it
          doesn&apos;t arrive, copy the link manually from the Invitations tab.
        </p>
      </div>
    </Modal>
  );
}
