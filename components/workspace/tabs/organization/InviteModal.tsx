// components/workspace/tabs/organization/InviteModal.tsx
/**
 * Invitation-link generator.
 *
 * UX model: admins generate a personal, email-bound sign-up link for a
 * specific recipient + role, then share it out-of-band (Slack, WhatsApp,
 * corporate email). Email delivery still happens in the background via
 * Clerk, but we don't rely on it — dev-instance deliverability is
 * unreliable and corporate SMTP often blocks the `accounts.dev` sender.
 *
 * The modal is a two-state component:
 *   1. FORM   — email + role → click "Generate link"
 *   2. RESULT — the link is ready, displayed with a Copy button
 *
 * The link itself is the same JWT-ticket URL Clerk builds internally,
 * fetched from our server route once the invitation has been created.
 * Email binding is enforced at sign-up (see /sign-up/[[...rest]]/page.tsx)
 * and again in the webhook handler.
 */

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { X, Link as LinkIcon, Check, ExternalLink } from 'lucide-react';
import styles from './organization.module.css';

interface Props {
  organization: any;
  onClose: () => void;
  /** Called once an invitation has been created so the parent can revalidate. */
  onInvited: () => void;
}

interface RoleOption {
  id: string;
  key: string;
  name: string;
  description: string | null;
}

interface GeneratedLink {
  url: string;
  emailAddress: string;
  role: string;
}

const DEFAULT_ROLE_KEY = 'org:guest';
const FALLBACK_ROLE_KEY = 'org:member';

export default function InviteModal({ organization, onClose, onInvited }: Props) {
  // ── form state ─────────────────────────────────────────────────
  const [email, setEmail] = useState('');
  const [role, setRole] = useState(DEFAULT_ROLE_KEY);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [rolesLoading, setRolesLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── result state ──────────────────────────────────────────────
  const [generated, setGenerated] = useState<GeneratedLink | null>(null);
  const [copied, setCopied] = useState(false);

  // Load the role catalogue on mount.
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
  const roleLabel = selectedRole?.name ?? role;

  // Create the Clerk invitation, then fetch its signed URL.
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      const redirectUrl = `${window.location.origin}/sign-up`;
      const invitation = await organization.inviteMember({
        emailAddress: trimmed,
        role,
        redirectUrl,
      });
      // Fetch the link from our backend (Clerk's JS SDK doesn't expose url).
      const linkRes = await fetch(
        `/api/organization/invitations/${encodeURIComponent(invitation.id)}/link`,
        { cache: 'no-store' },
      );
      if (!linkRes.ok) {
        const body = await linkRes.json().catch(() => ({}));
        throw new Error(body.error || `Failed to fetch link (${linkRes.status})`);
      }
      const { url } = (await linkRes.json()) as { url: string };
      if (!url) throw new Error('No URL returned by Clerk');

      setGenerated({ url, emailAddress: trimmed, role });
      // Let the parent refresh its invitation list in the background.
      onInvited();
    } catch (err: any) {
      const msg = err?.errors?.[0]?.message || err?.message || 'Failed to generate invitation link';
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    if (!generated?.url) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(generated.url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = generated.url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      setError('Could not copy to clipboard — please select the link manually.');
    }
  };

  const resetForNext = () => {
    setEmail('');
    setGenerated(null);
    setCopied(false);
    setError(null);
  };

  // ── render ────────────────────────────────────────────────────

  return (
    <div className={styles.modalBackdrop} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        {/* ── STATE 1: FORM ─────────────────────────────────────── */}
        {!generated && (
          <form onSubmit={submit}>
            <div className={styles.modalHeader}>
              <div className={styles.modalTitle}>Generate invitation link</div>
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
                A unique invitation link will be generated for this email. The link is bound to the
                recipient — only they can use it to join the workspace. Share it via Slack, email, or
                whatever channel fits.
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.secondaryBtn} onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className={styles.primaryBtn} disabled={busy || rolesLoading || !email.trim() || !role}>
                {busy ? 'Generating…' : 'Generate link'}
              </button>
            </div>
          </form>
        )}

        {/* ── STATE 2: RESULT ──────────────────────────────────── */}
        {generated && (
          <>
            <div className={styles.modalHeader}>
              <div className={styles.modalTitle}>Invitation link ready</div>
              <button type="button" className={styles.modalClose} onClick={onClose} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className={styles.modalBody}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: 'rgba(35,133,81,.08)', border: '1px solid rgba(35,133,81,.25)', borderRadius: 4, color: '#238551', fontSize: 12.5, fontWeight: 500 }}>
                <Check size={15} />
                <span>Link generated for <strong>{generated.emailAddress}</strong> as <strong>{roleLabel}</strong></span>
              </div>

              <div>
                <div className={styles.formLabel}>Invitation link</div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'stretch' }}>
                  <input
                    className={styles.formInput}
                    value={generated.url}
                    readOnly
                    onFocus={(e) => e.currentTarget.select()}
                    style={{ flex: 1, fontFamily: 'monospace', fontSize: 11.5 }}
                  />
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={copyLink}
                    style={{ whiteSpace: 'nowrap', minWidth: 90 }}
                  >
                    {copied ? <Check size={13} /> : <LinkIcon size={13} />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', marginTop: 6, lineHeight: 1.5 }}>
                  Share this link via Slack, WhatsApp, or email. Valid for 30 days. Only{' '}
                  <strong style={{ color: 'var(--ws-text-secondary)' }}>{generated.emailAddress}</strong>{' '}
                  can use it — any other email is rejected at sign-up.
                </div>
              </div>

              <div style={{ fontSize: 11.5, color: 'var(--ws-text-tertiary)', lineHeight: 1.5, paddingTop: 4, borderTop: '1px solid var(--ws-border)', marginTop: 4 }}>
                <ExternalLink size={11} style={{ display: 'inline', marginRight: 4, verticalAlign: 'middle' }} />
                You can also find this link later in the Invitations tab.
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.secondaryBtn} onClick={resetForNext}>
                Generate another
              </button>
              <button type="button" className={styles.primaryBtn} onClick={onClose}>
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
