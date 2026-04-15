// components/workspace/tabs/organization/InviteModal.tsx
/**
 * Invitation modal — email-first model.
 *
 * With production Clerk + proper deliverability, the default admin flow
 * is: type email + role → click "Send invitation" → Clerk dispatches the
 * invitation email with a signed ticket. The recipient clicks the link
 * in their inbox and lands on /sign-up (or /sign-in) where the ticket is
 * consumed and they join the workspace with the assigned role.
 *
 * When email delivery fails (rare in prod, common in dev due to the
 * .accounts.dev sender being filtered by corporate SMTP), every pending
 * invitation still exposes a "Copy link" button in the Invitations tab
 * — that's the fallback, not the primary path.
 */

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { X, Check } from 'lucide-react';
import styles from './organization.module.css';

interface Props {
  organization: any;
  onClose: () => void;
  /** Called after a successful invitation so the parent can revalidate. */
  onInvited: () => void;
}

interface RoleOption {
  id: string;
  key: string;
  name: string;
  description: string | null;
}

const DEFAULT_ROLE_KEY = 'org:guest';
const FALLBACK_ROLE_KEY = 'org:member';

export default function InviteModal({ organization, onClose, onInvited }: Props) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState(DEFAULT_ROLE_KEY);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [rolesLoading, setRolesLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/organization/roles', { cache: 'no-store' });
        if (!res.ok) throw new Error(`Failed to load roles (${res.status})`);
        const body = await res.json();
        if (cancelled) return;
        const list: RoleOption[] = (body.roles ?? []).map((r: any) => ({
          id: r.id, key: r.key, name: r.name, description: r.description ?? null,
        }));
        setRoles(list);
        const keys = new Set(list.map((r) => r.key));
        if (keys.has(DEFAULT_ROLE_KEY)) setRole(DEFAULT_ROLE_KEY);
        else if (keys.has(FALLBACK_ROLE_KEY)) setRole(FALLBACK_ROLE_KEY);
        else if (list[0]) setRole(list[0].key);
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Failed to load roles');
      } finally {
        if (!cancelled) setRolesLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const selectedRole = useMemo(
    () => roles.find((r) => r.key === role),
    [roles, role],
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      // Clerk infers the sign-up path from the Paths configuration in the
      // Dashboard, but passing redirectUrl explicitly removes any ambiguity
      // about where the invite link should land (and quietly nudges Clerk
      // to actually dispatch the email instead of silently skipping it).
      const redirectUrl = `${window.location.origin}/sign-up`;
      await organization.inviteMember({
        emailAddress: trimmed,
        role,
        redirectUrl,
      });

      // Success: tell the parent to revalidate the pending-invites list
      // and show a brief confirmation before closing. Slightly longer
      // delay so the spam-folder hint stays visible long enough to read.
      onInvited();
      setSentTo(trimmed);
      setTimeout(() => {
        onClose();
      }, 3500);
    } catch (err: any) {
      const msg = err?.errors?.[0]?.message || err?.message || 'Failed to send invitation';
      setError(msg);
      setBusy(false);
    }
  };

  // ── render ──

  return (
    <div className={styles.modalBackdrop} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        {sentTo ? (
          // Brief success state — modal auto-closes after ~3s. Slightly longer
          // than before so the spam-folder hint has time to register.
          <div className={styles.modalBody} style={{ padding: '32px 24px', textAlign: 'center' }}>
            <div
              style={{
                width: 48, height: 48, borderRadius: '50%',
                background: 'rgba(35,133,81,.12)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                margin: '0 auto 14px', color: '#238551',
              }}
            >
              <Check size={24} />
            </div>
            <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--ws-text)', marginBottom: 4 }}>
              Invitation sent
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--ws-text-tertiary)', marginBottom: 12 }}>
              An email with the invite link is on its way to <strong>{sentTo}</strong>.
            </div>
            <div
              style={{
                fontSize: 11.5, color: 'var(--ws-text-tertiary)', lineHeight: 1.55,
                padding: '10px 12px', background: 'var(--ws-bg-subtle)',
                border: '1px solid var(--ws-border)', borderRadius: 4, textAlign: 'left',
              }}
            >
              <strong style={{ color: 'var(--ws-text-secondary)' }}>Doesn't see it?</strong> Ask
              them to check Spam / Promotions. If still missing, copy the link manually from the
              <strong> Invitations</strong> tab.
            </div>
          </div>
        ) : (
          <form onSubmit={submit}>
            <div className={styles.modalHeader}>
              <div className={styles.modalTitle}>Invite a new member</div>
              <button type="button" className={styles.modalClose} onClick={onClose} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className={styles.modalBody}>
              {error && <div className={styles.errorMsg}>{error}</div>}
              <div>
                <div className={styles.formLabel}>Email address</div>
                <input
                  type="email"
                  className={styles.formInput}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="person@company.com"
                  required
                  autoFocus
                  disabled={busy}
                />
              </div>
              <div>
                <div className={styles.formLabel}>Role</div>
                <select
                  className={styles.formSelect}
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  disabled={busy || rolesLoading || roles.length === 0}
                >
                  {rolesLoading && <option>Loading roles…</option>}
                  {!rolesLoading && roles.length === 0 && <option value="">No roles available</option>}
                  {roles.map((r) => (
                    <option key={r.id} value={r.key}>
                      {r.name}
                    </option>
                  ))}
                </select>
                {selectedRole?.description && (
                  <div style={{ fontSize: 11.5, color: 'var(--ws-text-tertiary)', marginTop: 6, lineHeight: 1.5 }}>
                    {selectedRole.description}
                  </div>
                )}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ws-text-tertiary)', lineHeight: 1.5 }}>
                Clerk will email the invitee a personal sign-up link bound to this email and role.
                If the email doesn't arrive you can copy the link manually from the Invitations tab.
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.secondaryBtn} onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className={styles.primaryBtn} disabled={busy || rolesLoading || !email.trim() || !role}>
                {busy ? 'Sending…' : 'Send invitation'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
