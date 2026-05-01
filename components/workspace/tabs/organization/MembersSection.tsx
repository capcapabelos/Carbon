// components/workspace/tabs/organization/MembersSection.tsx
'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './organization.module.css';
import InviteModal from './InviteModal';

function Ico({ name, size = 14, color }: { name: string; size?: number; color?: string }) {
  return renderIconByName(name, size, color ?? 'currentColor') ?? <span style={{ width: size, height: size }} />;
}

interface Props {
  organization: any; // Clerk OrganizationResource
  isAdmin: boolean;
  currentUserId: string | null;
}

export default function MembersSection({ organization, isAdmin, currentUserId }: Props) {
  const [members, setMembers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showInvite, setShowInvite] = useState(false);

  const refresh = useCallback(async () => {
    if (!organization) return;
    setLoading(true);
    setError(null);
    try {
      const res = await organization.getMemberships({ pageSize: 100 });
      setMembers(res?.data ?? []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load members');
    } finally {
      setLoading(false);
    }
  }, [organization]);

  useEffect(() => { refresh(); }, [refresh]);

  // Role edits and removals go through our backend (see
  // /api/organization/members/[userId]). The Clerk browser SDK's
  // `membership.update()` / `membership.destroy()` can resolve "success"
  // without emitting the underlying request on this Dev instance, which
  // leaves Clerk and Supabase silently unsynced. The backend path uses
  // CLERK_SECRET_KEY and also write-throughs to workspace_members.
  const handleRoleChange = async (membership: any, newRole: string) => {
    if (!isAdmin) return;
    const targetUserId = membership.publicUserData?.userId;
    if (!targetUserId) return;
    setBusyId(membership.id);
    setError(null);
    try {
      const res = await fetch(`/api/organization/members/${encodeURIComponent(targetUserId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: newRole }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || body?.error || `Failed (${res.status})`);
      await refresh();
    } catch (e: any) {
      setError(e?.message || 'Failed to update role');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (membership: any) => {
    if (!isAdmin) return;
    const targetUserId = membership.publicUserData?.userId;
    if (!targetUserId) return;
    const name = membership.publicUserData?.firstName || membership.publicUserData?.identifier || 'this member';
    if (!confirm(`Remove ${name} from the organization?`)) return;
    setBusyId(membership.id);
    setError(null);
    try {
      const res = await fetch(`/api/organization/members/${encodeURIComponent(targetUserId)}`, {
        method: 'DELETE',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || body?.error || `Failed (${res.status})`);
      await refresh();
    } catch (e: any) {
      setError(e?.message || 'Failed to remove member');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <div className={styles.sectionHeader}>
        <div>
          <div className={styles.sectionTitle}>Members</div>
          <div className={styles.sectionSubtitle}>
            People with access to this organization. Admins can invite members by email, change roles, and remove members.
          </div>
        </div>
        {isAdmin && (
          <button className={styles.primaryBtn} onClick={() => setShowInvite(true)}>
            <Ico name="new-person" size={13} color="currentColor" />
            Invite member
          </button>
        )}
      </div>

      {error && <div className={styles.errorMsg} style={{ marginBottom: 12 }}>{error}</div>}

      {loading ? (
        <div className={styles.loader}><div className={styles.spinner} /><span>Loading members…</span></div>
      ) : members.length === 0 ? (
        <div className={styles.emptyState}>No members yet.</div>
      ) : (
        <div className={styles.table}>
          <div className={`${styles.tHead} ${styles.membersHead}`}>
            <div className={styles.tHeadCell}>User</div>
            <div className={styles.tHeadCell}>Role</div>
            <div className={styles.tHeadCell}>Joined</div>
            <div className={styles.tHeadCell} style={{ textAlign: 'right' }}>Actions</div>
          </div>
          {members.map((m) => {
            const pud = m.publicUserData || {};
            const name = [pud.firstName, pud.lastName].filter(Boolean).join(' ') || pud.identifier || 'Unknown';
            const email = pud.identifier || '';
            const initials = (pud.firstName?.[0] || pud.identifier?.[0] || '?').toUpperCase();
            const isSelf = pud.userId === currentUserId;
            const roleLabel = m.role === 'org:admin' || m.role === 'admin' ? 'Admin' : 'Member';
            const roleClass = m.role === 'org:admin' || m.role === 'admin' ? styles.roleAdmin : styles.roleMember;

            return (
              <div key={m.id} className={`${styles.tRow} ${styles.membersRow}`}>
                <div className={styles.userCell}>
                  {pud.imageUrl ? (
                    <img src={pud.imageUrl} alt={name} className={styles.avatar} style={{ objectFit: 'cover' }} />
                  ) : (
                    <div className={styles.avatar}>{initials}</div>
                  )}
                  <div className={styles.userInfo}>
                    <div className={styles.userName}>
                      {name}{isSelf && <span style={{ fontWeight: 400, color: 'var(--ws-text-tertiary)', marginLeft: 6 }}>(you)</span>}
                    </div>
                    {email && <div className={styles.userEmail}>{email}</div>}
                  </div>
                </div>

                <div>
                  {isAdmin && !isSelf ? (
                    <select
                      className={styles.formSelect}
                      value={m.role}
                      disabled={busyId === m.id}
                      onChange={(e) => handleRoleChange(m, e.target.value)}
                      style={{ minWidth: 130, padding: '5px 26px 5px 10px', fontSize: 12 }}
                    >
                      <option value="org:admin">Admin</option>
                      <option value="org:member">Member</option>
                    </select>
                  ) : (
                    <span className={`${styles.roleBadge} ${roleClass}`}>{roleLabel}</span>
                  )}
                </div>

                <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>
                  {m.createdAt ? new Date(m.createdAt).toLocaleDateString() : '—'}
                </div>

                <div className={styles.rowActions}>
                  {isAdmin && !isSelf && (
                    <button
                      className={styles.dangerBtn}
                      onClick={() => handleRemove(m)}
                      disabled={busyId === m.id}
                    >
                      Remove
                    </button>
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
          onInvited={() => { setShowInvite(false); refresh(); }}
        />
      )}
    </>
  );
}
