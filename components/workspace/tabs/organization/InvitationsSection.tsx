// components/workspace/tabs/organization/InvitationsSection.tsx
/**
 * Pending invitations for the active Clerk organization.
 *
 * Uses the reactive `useOrganization({ invitations })` hook instead of the
 * imperative `organization.getInvitations()` call — the hook auto-revalidates
 * when the organization changes and handles pagination/loading state.
 *
 * Each pending invitation carries a "Copy link" action alongside "Revoke".
 * The copied URL is the same JWT-ticket link Clerk would have emailed —
 * useful when dev-instance email delivery silently drops (a well-known
 * Clerk quirk on `.accounts.dev` senders). The ticket binds to the
 * recipient's email + role, so copying the link is NOT a broader
 * security surface than the email itself.
 */

'use client';

import React, { useState } from 'react';
import { useOrganization } from '@clerk/nextjs';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './organization.module.css';
import InviteModal from './InviteModal';

function Ico({ name, size = 14, color }: { name: string; size?: number; color?: string }) {
  return renderIconByName(name, size, color ?? 'currentColor') ?? <span style={{ width: size, height: size }} />;
}

interface Props {
  organization: any;
  isAdmin: boolean;
}

export default function InvitationsSection({ organization, isAdmin }: Props) {
  const { invitations } = useOrganization({
    invitations: {
      pageSize: 100,
      status: ['pending'],
      keepPreviousData: true,
    },
  });

  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Which invitation id is currently being copied (for button state) and
  // which just got copied (for the transient "Copied!" label).
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showInvite, setShowInvite] = useState(false);

  const list = invitations?.data ?? [];
  const loading = !!invitations && invitations.isLoading;

  const handleRevoke = async (invitation: any) => {
    if (!isAdmin) return;
    if (!confirm(`Revoke invitation for ${invitation.emailAddress}?`)) return;
    setBusyId(invitation.id);
    setError(null);
    try {
      await invitation.revoke();
      await invitations?.revalidate?.();
    } catch (e: any) {
      setError(e?.errors?.[0]?.message || e?.message || 'Failed to revoke invitation');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyLink = async (invitation: any) => {
    if (!isAdmin) return;
    setCopyingId(invitation.id);
    setError(null);
    try {
      const res = await fetch(`/api/organization/invitations/${encodeURIComponent(invitation.id)}/link`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Failed to fetch link (${res.status})`);
      }
      const { url } = (await res.json()) as { url: string };
      if (!url) throw new Error('No URL returned for this invitation');

      // Clipboard API needs a secure context (HTTPS or localhost) — both of
      // which apply in production and dev. Fallback to textarea trick for
      // older browsers / embedded webviews.
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }

      setCopiedId(invitation.id);
      setTimeout(() => {
        // Only clear if still showing THIS invite — otherwise a fast second
        // click would blow away a fresher "Copied!" label.
        setCopiedId((cur) => (cur === invitation.id ? null : cur));
      }, 1800);
    } catch (e: any) {
      setError(e?.message || 'Failed to copy invitation link');
    } finally {
      setCopyingId(null);
    }
  };

  const handleInvited = async () => {
    setShowInvite(false);
    // Give Clerk a beat so the new invitation propagates, then refresh.
    await new Promise((r) => setTimeout(r, 250));
    await invitations?.revalidate?.();
  };

  return (
    <>
      <div className={styles.sectionHeader}>
        <div>
          <div className={styles.sectionTitle}>Pending invitations</div>
          <div className={styles.sectionSubtitle}>
            Invitations that have been sent but not yet redeemed. Each link is bound to
            one email + role. Links expire after 30 days. If an invitee says they never
            received the email, use <strong>Copy link</strong> to share it manually.
          </div>
        </div>
        {isAdmin && (
          <button className={styles.primaryBtn} onClick={() => setShowInvite(true)}>
            <Ico name="envelope" size={13} color="currentColor" />
            Send invitation
          </button>
        )}
      </div>

      {error && <div className={styles.errorMsg} style={{ marginBottom: 12 }}>{error}</div>}

      {loading && list.length === 0 ? (
        <div className={styles.loader}><div className={styles.spinner} /><span>Loading invitations…</span></div>
      ) : list.length === 0 ? (
        <div className={styles.emptyState}>No pending invitations.</div>
      ) : (
        <div className={styles.table}>
          <div className={`${styles.tHead} ${styles.invitesHead}`}>
            <div className={styles.tHeadCell}>Email</div>
            <div className={styles.tHeadCell}>Role</div>
            <div className={styles.tHeadCell}>Invited</div>
            <div className={styles.tHeadCell} style={{ textAlign: 'right' }}>Actions</div>
          </div>
          {list.map((inv: any) => {
            const isAdminRole = inv.role === 'org:admin' || inv.role === 'admin';
            const roleLabel = clerkRoleLabel(inv.role);
            const roleClass = isAdminRole ? styles.roleAdmin : styles.roleMember;
            const isCopying = copyingId === inv.id;
            const justCopied = copiedId === inv.id;
            return (
              <div key={inv.id} className={`${styles.tRow} ${styles.invitesRow}`}>
                <div className={styles.userCell}>
                  <div className={styles.avatar} style={{ background: 'var(--ws-bg-subtle)', color: 'var(--ws-text-tertiary)' }}>
                    <Ico name="envelope" size={14} color="currentColor" />
                  </div>
                  <div className={styles.userInfo}>
                    <div className={styles.userName}>{inv.emailAddress}</div>
                    <div className={styles.statusPending}>Pending</div>
                  </div>
                </div>
                <div>
                  <span className={`${styles.roleBadge} ${roleClass}`}>{roleLabel}</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>
                  {inv.createdAt ? new Date(inv.createdAt).toLocaleDateString() : '—'}
                </div>
                <div className={styles.rowActions}>
                  {isAdmin && (
                    <>
                      <button
                        className={styles.secondaryBtn}
                        onClick={() => handleCopyLink(inv)}
                        disabled={isCopying || busyId === inv.id}
                        title="Copy the personal sign-up link so you can share it via Slack, WhatsApp, etc."
                      >
                        <Ico name={justCopied ? 'tick' : 'link'} size={12} color="currentColor" />
                        {justCopied ? 'Copied' : isCopying ? 'Copying…' : 'Copy link'}
                      </button>
                      <button
                        className={styles.dangerBtn}
                        onClick={() => handleRevoke(inv)}
                        disabled={busyId === inv.id || isCopying}
                      >
                        Revoke
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showInvite && (
        <InviteModal
          organization={organization}
          onClose={() => setShowInvite(false)}
          onInvited={handleInvited}
        />
      )}
    </>
  );
}

// Clerk roles come back as `org:<key>` — strip the prefix and title-case.
function clerkRoleLabel(role: string): string {
  if (!role) return '—';
  const bare = role.startsWith('org:') ? role.slice(4) : role;
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}
