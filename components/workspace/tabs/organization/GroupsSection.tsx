// components/workspace/tabs/organization/GroupsSection.tsx
/**
 * Groups for the active organization.
 *
 * Groups are named collections of members used to grant access in bulk
 * (project shares, role assignment). Persisted in Supabase
 * (workspace_groups / _members / _permissions, migrations 20261204-05)
 * via /api/organization/groups; the API stores Clerk user_ids only, so
 * member identities are hydrated client-side from the org memberships
 * Clerk already gives us (useOrgCandidates).
 *
 * Mutations are optimistic: local state updates immediately, the API
 * call runs behind it, and a failure surfaces the error + reloads.
 */

'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './organization.module.css';
import GroupDetailView from './GroupDetailView';

function Ico({ name, size = 14, color }: { name: string; size?: number; color?: string }) {
  return renderIconByName(name, size, color ?? 'currentColor') ?? <span style={{ width: size, height: size }} />;
}

export interface GroupMemberRef {
  userId: string;
  name: string;
  email: string;
  imageUrl?: string;
}

export type GroupPermissionRole = 'manage_permissions' | 'manage_membership';

export interface GroupPermissionGrant {
  member: GroupMemberRef;
  roles: GroupPermissionRole[];
}

export interface Group {
  id: string;
  name: string;
  description: string;
  type: string;
  realm: string;
  members: GroupMemberRef[];
  permissions: GroupPermissionGrant[];
  /** The current user's effective grant roles on this group
   *  (admin-elevated, from the API) — drives which controls are enabled. */
  viewerRoles: GroupPermissionRole[];
  createdAt: number;
}

/** Fields the detail view can change, so we PATCH only what moved —
 *  the API gates each field by a different group grant. */
export type GroupChange = 'name' | 'description' | 'memberIds' | 'permissions';

// Server shape from /api/organization/groups (user_ids only).
interface ApiGroup {
  id: string;
  name: string;
  description: string;
  groupType: string;
  createdBy: string;
  createdAt: string;
  members: Array<{ userId: string }>;
  permissions: Array<{ userId: string; roles: string[] }>;
  viewerRoles?: string[];
}

// Org members for the "Add a user or group…" pickers and for hydrating
// stored user_ids into names/emails. A failed fetch leaves it empty —
// unknown ids render as a fallback ref.
export function useOrgCandidates(organization: any) {
  const [candidates, setCandidates] = useState<GroupMemberRef[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await organization?.getMemberships?.({ pageSize: 100 });
        if (cancelled) return;
        setCandidates((res?.data ?? []).map((m: any) => {
          const pud = m.publicUserData || {};
          return {
            userId: pud.userId ?? m.id,
            name: [pud.firstName, pud.lastName].filter(Boolean).join(' ') || pud.identifier || 'Unknown',
            email: pud.identifier || '',
            imageUrl: pud.imageUrl,
          };
        }));
      } catch {
        /* suggestions stay empty */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [organization]);

  return { candidates, loading };
}

const VALID_ROLES = new Set<GroupPermissionRole>(['manage_permissions', 'manage_membership']);

interface Props {
  organization: any;
  isAdmin: boolean;
  currentUser: GroupMemberRef | null;
}

export default function GroupsSection({ organization, isAdmin, currentUser }: Props) {
  const [apiGroups, setApiGroups] = useState<ApiGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sortAsc, setSortAsc] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { candidates } = useOrgCandidates(organization);

  const reload = useCallback(async () => {
    try {
      const res = await fetch('/api/organization/groups', { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || `Failed to load groups (${res.status})`);
      setApiGroups(body.groups ?? []);
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'Failed to load groups');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { setLoading(true); reload(); }, [reload, organization?.id]);

  // ── Hydration: user_ids → member refs ──
  const resolveRef = useCallback((userId: string): GroupMemberRef => {
    if (currentUser && userId === currentUser.userId) return currentUser;
    return (
      candidates.find((c) => c.userId === userId) ??
      { userId, name: 'Unknown user', email: '' }
    );
  }, [candidates, currentUser]);

  const groups = useMemo<Group[]>(() => apiGroups.map((g) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    type: g.groupType === 'synced' ? 'Synced' : 'Manual',
    realm: organization?.name ?? 'Internal',
    members: g.members.map((m) => resolveRef(m.userId)),
    permissions: g.permissions.map((p) => ({
      member: resolveRef(p.userId),
      roles: p.roles.filter((r): r is GroupPermissionRole => VALID_ROLES.has(r as GroupPermissionRole)),
    })),
    viewerRoles: (g.viewerRoles ?? []).filter((r): r is GroupPermissionRole => VALID_ROLES.has(r as GroupPermissionRole)),
    createdAt: Date.parse(g.createdAt) || 0,
  })), [apiGroups, organization?.name, resolveRef]);

  const selected = useMemo(
    () => groups.find((g) => g.id === selectedId) ?? null,
    [groups, selectedId],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? groups.filter((g) => g.name.toLowerCase().includes(q) || g.description.toLowerCase().includes(q))
      : groups;
    return [...filtered].sort((a, b) =>
      sortAsc ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name),
    );
  }, [groups, query, sortAsc]);

  // ── Mutations ──
  const handleCreate = async (draft: { name: string; description: string; members: GroupMemberRef[] }): Promise<string | null> => {
    try {
      const res = await fetch('/api/organization/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: draft.name,
          description: draft.description,
          memberIds: draft.members.map((m) => m.userId),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return body?.error || `Failed to create group (${res.status})`;
      setApiGroups((prev) => [...prev, body.group]);
      setShowCreate(false);
      setSelectedId(body.group.id);
      return null;
    } catch (e: any) {
      return e?.message || 'Failed to create group';
    }
  };

  const patchGroup = async (id: string, payload: Record<string, unknown>) => {
    try {
      const res = await fetch(`/api/organization/groups/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `Failed to update group (${res.status})`);
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to update group');
      await reload();
    }
  };

  const handleUpdate = (updated: Group, changed?: GroupChange[]) => {
    // Optimistic: reflect the whole group locally (viewerRoles unchanged).
    setApiGroups((prev) => prev.map((g) => (g.id === updated.id ? {
      ...g,
      name: updated.name,
      description: updated.description,
      members: updated.members.map((m) => ({ userId: m.userId })),
      permissions: updated.permissions.map((p) => ({ userId: p.member.userId, roles: p.roles })),
    } : g)));

    // PATCH only the fields that moved — the API gates each by a distinct
    // group grant (metadata/permissions need manage_permissions, members
    // need manage_membership), so sending unchanged fields would demand a
    // capability the caller may not have.
    const fields = changed ?? (['name', 'description', 'memberIds', 'permissions'] as GroupChange[]);
    const payload: Record<string, unknown> = {};
    if (fields.includes('name')) payload.name = updated.name;
    if (fields.includes('description')) payload.description = updated.description;
    if (fields.includes('memberIds')) payload.memberIds = updated.members.map((m) => m.userId);
    if (fields.includes('permissions')) payload.permissions = updated.permissions.map((p) => ({ userId: p.member.userId, roles: p.roles }));
    if (Object.keys(payload).length > 0) void patchGroup(updated.id, payload);
  };

  const handleDelete = async (group: Group) => {
    setApiGroups((prev) => prev.filter((g) => g.id !== group.id));
    setSelectedId((cur) => (cur === group.id ? null : cur));
    try {
      const res = await fetch(`/api/organization/groups/${encodeURIComponent(group.id)}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `Failed to delete group (${res.status})`);
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to delete group');
      await reload();
    }
  };

  const handleRemoveFromList = (group: Group) => {
    if (!isAdmin) return;
    if (!confirm(`Delete group "${group.name}"?`)) return;
    void handleDelete(group);
  };

  return (
    <>
      <div className={styles.sectionHeader}>
        <div>
          <div className={styles.sectionTitle}>
            {selected ? `Manage groups (${groups.length} group${groups.length === 1 ? '' : 's'})` : 'Manage groups'}
          </div>
          {!selected && (
            <div className={styles.sectionSubtitle}>
              Create and manage groups. Groups let you grant access and assign roles to many members at once.
            </div>
          )}
        </div>
        <div className={styles.sectionHeaderActions}>
          <div className={styles.searchBox}>
            <Ico name="search" size={13} color="var(--ws-text-tertiary)" />
            <input
              type="text"
              className={styles.searchInput}
              placeholder="Search groups…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <span className={styles.searchCount}>{visible.length}</span>
          </div>
          {isAdmin && (
            <button className={styles.primaryBtn} onClick={() => setShowCreate(true)}>
              <Ico name="people" size={13} color="currentColor" />
              Create group
            </button>
          )}
        </div>
      </div>

      {error && <div className={styles.errorMsg} style={{ marginBottom: 12 }}>{error}</div>}

      {selected ? (
        <GroupDetailView
          group={selected}
          organization={organization}
          isAdmin={isAdmin}
          currentUserId={currentUser?.userId ?? null}
          onBack={() => setSelectedId(null)}
          onUpdate={handleUpdate}
          onDelete={(g) => void handleDelete(g)}
        />
      ) : loading ? (
        <div className={styles.loader}><div className={styles.spinner} /><span>Loading groups…</span></div>
      ) : groups.length === 0 ? (
        <div className={styles.emptyState}>
          No groups yet. Create your first group to organize members.
        </div>
      ) : (
        <div className={styles.table}>
          <div className={`${styles.tHead} ${styles.groupsHead}`}>
            <button className={styles.tHeadSort} onClick={() => setSortAsc((v) => !v)}>
              Name
              <Ico name={sortAsc ? 'caret-up' : 'caret-down'} size={12} color="currentColor" />
            </button>
            <div className={styles.tHeadCell}>Type</div>
            <div className={styles.tHeadCell}>Realm</div>
            <div className={styles.tHeadCell} style={{ textAlign: 'right' }}>Actions</div>
          </div>
          {visible.length === 0 ? (
            <div className={styles.tableEmptyRow}>No groups match “{query.trim()}”.</div>
          ) : (
            visible.map((g) => (
              <div
                key={g.id}
                className={`${styles.tRow} ${styles.groupsRow}`}
                style={{ cursor: 'pointer' }}
                onClick={() => setSelectedId(g.id)}
              >
                <div className={styles.userCell}>
                  <div className={styles.groupAvatar}>
                    <Ico name="people" size={15} color="currentColor" />
                  </div>
                  <div className={styles.userInfo}>
                    <div className={styles.userName}>{g.name}</div>
                    <div className={styles.userEmail}>
                      {g.description || `${g.members.length} member${g.members.length === 1 ? '' : 's'}`}
                    </div>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ws-text-secondary)' }}>{g.type}</div>
                <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>{g.realm}</div>
                <div className={styles.rowActions}>
                  {isAdmin && (
                    <button
                      className={styles.dangerBtn}
                      onClick={(e) => { e.stopPropagation(); handleRemoveFromList(g); }}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {showCreate && (
        <CreateGroupModal
          organization={organization}
          existingNames={groups.map((g) => g.name.toLowerCase())}
          onClose={() => setShowCreate(false)}
          onCreate={handleCreate}
        />
      )}
    </>
  );
}

// ============================================================================
// CREATE GROUP MODAL
// ============================================================================

function CreateGroupModal({
  organization,
  existingNames,
  onClose,
  onCreate,
}: {
  organization: any;
  existingNames: string[];
  onClose: () => void;
  onCreate: (draft: { name: string; description: string; members: GroupMemberRef[] }) => Promise<string | null>;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [members, setMembers] = useState<GroupMemberRef[]>([]);
  const [memberQuery, setMemberQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const { candidates, loading: candidatesLoading } = useOrgCandidates(organization);

  // Focused with no query → browse all addable members; typing narrows.
  const suggestions = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    if (!q && !searchFocused) return [];
    const added = new Set(members.map((m) => m.userId));
    const pool = candidates.filter((c) => !added.has(c.userId));
    if (!q) return pool.slice(0, 8);
    return pool
      .filter((c) => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q))
      .slice(0, 8);
  }, [memberQuery, searchFocused, candidates, members]);

  const showSuggestPanel = searchFocused || memberQuery.trim().length > 0;

  const addMember = (m: GroupMemberRef) => {
    setMembers((prev) => [...prev, m]);
    setMemberQuery('');
  };

  const removeMember = (userId: string) => {
    setMembers((prev) => prev.filter((m) => m.userId !== userId));
  };

  const submit = async () => {
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) { setError('Group name is required'); return; }
    if (existingNames.includes(trimmed.toLowerCase())) {
      setError('A group with this name already exists');
      return;
    }
    setBusy(true);
    setError(null);
    const err = await onCreate({ name: trimmed, description: description.trim(), members });
    if (err) {
      setError(err);
      setBusy(false);
    }
    // On success the parent closes the modal.
  };

  return (
    <div className={styles.modalBackdrop} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className={styles.modal} style={{ maxWidth: 520 }}>
        <div className={styles.modalHeader}>
          <div className={styles.modalTitle}>New group</div>
          <button className={styles.modalClose} onClick={onClose} aria-label="Close" disabled={busy}>
            <Ico name="cross" size={16} color="currentColor" />
          </button>
        </div>
        <div className={styles.modalBody}>
          {error && <div className={styles.errorMsg}>{error}</div>}

          <div>
            <div className={styles.formLabel}>Name</div>
            <input
              type="text"
              className={styles.formInput}
              placeholder="Group name…"
              value={name}
              autoFocus
              maxLength={80}
              disabled={busy}
              onChange={(e) => { setName(e.target.value); setError(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
            />
          </div>

          <div>
            <div className={styles.formLabel}>Description <span className={styles.formLabelHint}>(optional)</span></div>
            <textarea
              className={`${styles.formInput} ${styles.formTextarea}`}
              value={description}
              maxLength={300}
              rows={3}
              disabled={busy}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div>
            <div className={styles.formLabel}>Organization</div>
            <select className={styles.formSelect} value={organization?.id ?? ''} disabled>
              <option value={organization?.id ?? ''}>{organization?.name ?? '—'}</option>
            </select>
          </div>

          <div>
            <div className={styles.formLabel}>Members</div>
            <div className={styles.memberBox}>
              <div className={styles.memberSearchRow}>
                <Ico name="search" size={14} color="var(--ws-text-tertiary)" />
                <input
                  type="text"
                  className={styles.memberSearchInput}
                  placeholder="Add a user or group…"
                  value={memberQuery}
                  disabled={busy}
                  onChange={(e) => setMemberQuery(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setSearchFocused(false)}
                />
              </div>
              {showSuggestPanel && (
                <div className={styles.suggestList}>
                  {candidatesLoading ? (
                    <div className={styles.suggestStatus}>Loading users…</div>
                  ) : suggestions.length === 0 ? (
                    <div className={styles.suggestStatus}>
                      {memberQuery.trim() ? `No users match “${memberQuery.trim()}”.` : 'All organization members are already in this group.'}
                    </div>
                  ) : (
                    suggestions.map((s) => (
                      <button
                        key={s.userId}
                        className={styles.suggestItem}
                        onMouseDown={(e) => { e.preventDefault(); addMember(s); }}
                      >
                        {s.imageUrl ? (
                          <img src={s.imageUrl} alt={s.name} className={styles.memberAvatar} style={{ objectFit: 'cover' }} />
                        ) : (
                          <div className={styles.memberAvatar}>{(s.name[0] ?? '?').toUpperCase()}</div>
                        )}
                        <span className={styles.suggestName}>{s.name}</span>
                        {s.email && <span className={styles.suggestEmail}>{s.email}</span>}
                      </button>
                    ))
                  )}
                </div>
              )}
              <div className={styles.memberList}>
                {members.length === 0 ? (
                  <div className={styles.memberEmpty}>No members belong to this group.</div>
                ) : (
                  members.map((m) => (
                    <div key={m.userId} className={styles.memberRow}>
                      {m.imageUrl ? (
                        <img src={m.imageUrl} alt={m.name} className={styles.memberAvatar} style={{ objectFit: 'cover' }} />
                      ) : (
                        <div className={styles.memberAvatar}>{(m.name[0] ?? '?').toUpperCase()}</div>
                      )}
                      <div className={styles.memberRowInfo}>
                        <span className={styles.suggestName}>{m.name}</span>
                        {m.email && <span className={styles.suggestEmail}>{m.email}</span>}
                      </div>
                      <button
                        className={styles.modalClose}
                        onClick={() => removeMember(m.userId)}
                        aria-label={`Remove ${m.name}`}
                        title="Remove"
                        disabled={busy}
                      >
                        <Ico name="cross" size={14} color="currentColor" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
        <div className={styles.modalFooter}>
          <button className={styles.secondaryBtn} onClick={onClose} disabled={busy}>Cancel</button>
          <button className={styles.primaryBtn} onClick={submit} disabled={busy || !name.trim()}>
            {busy ? 'Creating…' : 'Create group'}
          </button>
        </div>
      </div>
    </div>
  );
}
