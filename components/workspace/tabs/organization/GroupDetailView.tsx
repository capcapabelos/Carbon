// components/workspace/tabs/organization/GroupDetailView.tsx
/**
 * Detail view for a single group — rendered in place of the groups list
 * (Organization Center → Groups → click a group). UI only, like the rest
 * of the Groups surface: edits mutate the parent section's local state
 * until the groups API lands.
 *
 * Layout mirrors the list-detail pattern: header card (avatar, name,
 * inline description, Actions), Details / Project access tabs, and a
 * Details body split into a left rail of sections with a right pane
 * that renders whichever section is selected.
 */

'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './organization.module.css';
import { useOrgCandidates, type Group, type GroupChange, type GroupMemberRef, type GroupPermissionRole } from './GroupsSection';

function Ico({ name, size = 14, color }: { name: string; size?: number; color?: string }) {
  return renderIconByName(name, size, color ?? 'currentColor') ?? <span style={{ width: size, height: size }} />;
}

type DetailTab = 'details' | 'access';
type RailSection = 'members' | 'permissions';

const PERMISSION_ROLES: Array<{ key: GroupPermissionRole; label: string; description: string }> = [
  {
    key: 'manage_permissions',
    label: 'Manage permissions',
    description: 'People who can add and remove group members, and who can grant Manage permissions to others.',
  },
  {
    key: 'manage_membership',
    label: 'Manage membership',
    description: 'People who can add and remove group members.',
  },
];

interface Props {
  group: Group;
  organization: any;
  isAdmin: boolean;
  currentUserId: string | null;
  onBack: () => void;
  onUpdate: (group: Group, changed?: GroupChange[]) => void;
  onDelete: (group: Group) => void;
}

/**
 * Resolve what the current user may do on this group. Foundry-style
 * delegation: a member holding manage_permissions / manage_membership can
 * administer the group without being a workspace admin. `group.viewerRoles`
 * is the server's authoritative answer (admin-elevated); we OR in `isAdmin`
 * so a freshly-created group (no viewerRoles yet) still unlocks for admins.
 */
function useGroupCapabilities(group: Group, isAdmin: boolean) {
  return useMemo(() => {
    const roles = group.viewerRoles ?? [];
    const canManagePermissions = isAdmin || roles.includes('manage_permissions');
    const canManageMembers = canManagePermissions || roles.includes('manage_membership');
    return { canManagePermissions, canManageMembers };
  }, [group.viewerRoles, isAdmin]);
}

export default function GroupDetailView({ group, organization, isAdmin, currentUserId, onBack, onUpdate, onDelete }: Props) {
  const [tab, setTab] = useState<DetailTab>('details');
  const [section, setSection] = useState<RailSection | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const { canManagePermissions, canManageMembers } = useGroupCapabilities(group, isAdmin);

  useEffect(() => {
    if (!actionsOpen) return;
    const close = (e: MouseEvent) => {
      if (!actionsRef.current?.contains(e.target as Node)) setActionsOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [actionsOpen]);

  return (
    <>
      <button className={styles.backBtn} onClick={onBack}>
        <Ico name="arrow-left" size={13} color="currentColor" />
        Back to all groups
      </button>

      <div className={styles.detailCard}>
        {/* ── Header ── */}
        <div className={styles.detailHeader}>
          <div className={styles.groupAvatar}>
            <Ico name="people" size={15} color="currentColor" />
          </div>
          <div className={styles.detailHeaderInfo}>
            <div className={styles.detailName}>{group.name}</div>
            <DescriptionEditor group={group} canEdit={canManagePermissions} onUpdate={onUpdate} />
          </div>
          <div ref={actionsRef} className={styles.actionsWrap}>
            <button className={styles.secondaryBtn} onClick={() => setActionsOpen((v) => !v)}>
              Actions
              <Ico name="caret-down" size={13} color="currentColor" />
            </button>
            {actionsOpen && (
              <div className={styles.actionsMenu}>
                <button
                  className={styles.actionsMenuItem}
                  disabled={!isAdmin}
                  onClick={() => {
                    setActionsOpen(false);
                    if (confirm(`Delete group "${group.name}"?`)) onDelete(group);
                  }}
                  style={{ color: '#d11919' }}
                >
                  Delete group
                </button>
              </div>
            )}
          </div>
        </div>

        {/* ── Tabs ── */}
        <div className={styles.detailTabs}>
          {(['details', 'access'] as DetailTab[]).map((t) => (
            <button
              key={t}
              className={`${styles.detailTab} ${tab === t ? styles.detailTabActive : ''}`}
              onClick={() => setTab(t)}
            >
              {t === 'details' ? 'Details' : 'Project access'}
            </button>
          ))}
        </div>

        {/* ── Body ── */}
        {tab === 'access' ? (
          <div className={styles.detailPaneEmpty}>
            <Ico name="folder-shared" size={28} color="var(--ws-text-quaternary)" />
            <span>This group has not been granted access to any projects yet.</span>
          </div>
        ) : (
          <div className={styles.detailLayout}>
            <div className={styles.detailRail}>
              <div className={styles.railSection}>
                <div className={styles.railTitle}>Group ID</div>
                <CopyableValue value={group.id} />
              </div>

              <div className={styles.railSection}>
                <div className={styles.railTitle}>Realm</div>
                <CopyableValue value={group.realm} />
              </div>

              <RailEntry
                title="Members"
                active={section === 'members'}
                onManage={() => setSection('members')}
              >
                People who are members of this group.
                <MemberChips members={group.members} />
              </RailEntry>

              <RailEntry
                title="Group permissions"
                active={section === 'permissions'}
                onManage={() => setSection('permissions')}
              >
                Grant people administrative permissions to manage aspects of this group.
                <MemberChips members={group.permissions.map((p) => p.member)} />
              </RailEntry>
            </div>

            <div className={styles.detailPane}>
              {section === null && (
                <div className={styles.detailPaneEmpty}>
                  <Ico name="panel-table" size={30} color="var(--ws-text-quaternary)" />
                  <span>Select a section on the left</span>
                </div>
              )}
              {section === 'members' && (
                <MembersPanel group={group} organization={organization} canManage={canManageMembers} onUpdate={onUpdate} />
              )}
              {section === 'permissions' && (
                <PermissionsPanel
                  group={group}
                  organization={organization}
                  canManage={canManagePermissions}
                  currentUserId={currentUserId}
                  onUpdate={onUpdate}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

// ============================================================================
// HEADER PIECES
// ============================================================================

function DescriptionEditor({ group, canEdit, onUpdate }: { group: Group; canEdit: boolean; onUpdate: (g: Group, changed?: GroupChange[]) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(group.description);

  if (editing) {
    const commit = () => {
      onUpdate({ ...group, description: draft.trim() }, ['description']);
      setEditing(false);
    };
    return (
      <input
        type="text"
        className={styles.formInput}
        style={{ marginTop: 4, maxWidth: 480, padding: '5px 9px', fontSize: 12.5 }}
        value={draft}
        autoFocus
        maxLength={300}
        placeholder="Add description…"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') { setDraft(group.description); setEditing(false); }
        }}
      />
    );
  }

  return (
    <button
      className={styles.descriptionLine}
      onClick={() => { if (canEdit) { setDraft(group.description); setEditing(true); } }}
      disabled={!canEdit}
      style={group.description ? undefined : { fontStyle: 'normal' }}
    >
      {group.description || 'Add description…'}
    </button>
  );
}

// ============================================================================
// RAIL PIECES
// ============================================================================

function RailEntry({
  title,
  active,
  onManage,
  children,
}: {
  title: string;
  active: boolean;
  onManage: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className={`${styles.railSection} ${active ? styles.railSectionActive : ''}`}>
      <div className={styles.railManageRow}>
        <div className={styles.railTitle} style={{ marginBottom: 0 }}>{title}</div>
        <button className={styles.manageLink} onClick={onManage}>
          Manage
          <Ico name="chevron-right" size={12} color="currentColor" />
        </button>
      </div>
      <div className={styles.railBody}>{children}</div>
    </div>
  );
}

function CopyableValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable — nothing to surface */ }
  };
  return (
    <div className={styles.copyRow}>
      <span className={styles.copyValue} title={value}>{value}</span>
      <button className={styles.iconBtn} onClick={copy} title={copied ? 'Copied' : 'Copy'} aria-label="Copy">
        <Ico name={copied ? 'tick' : 'clipboard'} size={13} color={copied ? '#238551' : 'currentColor'} />
      </button>
    </div>
  );
}

function MemberChips({ members }: { members: GroupMemberRef[] }) {
  if (members.length === 0) return null;
  return (
    <div className={styles.memberChipRow}>
      {members.slice(0, 6).map((m) =>
        m.imageUrl ? (
          <img key={m.userId} src={m.imageUrl} alt={m.name} title={m.name} className={styles.memberAvatar} style={{ objectFit: 'cover' }} />
        ) : (
          <div key={m.userId} className={styles.memberAvatar} title={m.name}>
            {(m.name[0] ?? '?').toUpperCase()}
          </div>
        ),
      )}
      {members.length > 6 && <span className={styles.memberChipMore}>+{members.length - 6}</span>}
    </div>
  );
}

// ============================================================================
// RIGHT PANE PANELS
// ============================================================================

function PermissionsPanel({
  group,
  organization,
  canManage,
  currentUserId,
  onUpdate,
}: {
  group: Group;
  organization: any;
  canManage: boolean;
  currentUserId: string | null;
  onUpdate: (g: Group, changed?: GroupChange[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const { candidates, loading } = useOrgCandidates(organization);

  // Every group member is listed (default "No roles"), overlaid with any
  // explicit grant — including grantees who aren't members (rare, but the
  // schema allows a manager who isn't a member). Each row is toggled in
  // place; the search only adds users who aren't already shown.
  const rows = useMemo(() => {
    const byId = new Map<string, { member: GroupMemberRef; roles: GroupPermissionRole[] }>();
    for (const m of group.members) byId.set(m.userId, { member: m, roles: [] });
    for (const p of group.permissions) byId.set(p.member.userId, { member: p.member, roles: p.roles });
    return Array.from(byId.values());
  }, [group.members, group.permissions]);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q && !focused) return [];
    const shown = new Set(rows.map((r) => r.member.userId));
    const pool = candidates.filter((c) => !shown.has(c.userId));
    if (!q) return pool.slice(0, 8);
    return pool
      .filter((c) => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q))
      .slice(0, 8);
  }, [query, focused, candidates, rows]);

  const showPanel = canManage && (focused || query.trim().length > 0);

  // Upsert/clear a user's grant. Empty roles → drop the grant row (the
  // member stays listed); a brand-new grantee is appended with its ref.
  const setRoles = (member: GroupMemberRef, roles: GroupPermissionRole[]) => {
    const userId = member.userId;
    let permissions: Group['permissions'];
    if (roles.length === 0) {
      permissions = group.permissions.filter((p) => p.member.userId !== userId);
    } else if (group.permissions.some((p) => p.member.userId === userId)) {
      permissions = group.permissions.map((p) => (p.member.userId === userId ? { ...p, roles } : p));
    } else {
      permissions = [...group.permissions, { member, roles }];
    }
    onUpdate({ ...group, permissions }, ['permissions']);
  };

  return (
    <div className={styles.panelInner}>
      <div className={styles.panelTitle}>Group permissions</div>
      <div className={styles.panelHint}>Grant people administrative permissions to manage aspects of this group.</div>

      <div className={styles.infoBanner}>
        <Ico name="info-sign" size={14} color="var(--ws-text-secondary)" />
        <span>
          People who can <strong>Manage membership</strong> for <strong>{organization?.name ?? group.realm}</strong> can
          also manage this group.
        </span>
      </div>

      <div className={styles.memberBox} style={{ marginTop: 12 }}>
        {canManage && (
          <div className={styles.memberSearchRow}>
            <Ico name="search" size={14} color="var(--ws-text-tertiary)" />
            <input
              type="text"
              className={styles.memberSearchInput}
              placeholder="Add a user or group…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
            />
          </div>
        )}
        {showPanel && (
          <div className={styles.suggestList}>
            {loading ? (
              <div className={styles.suggestStatus}>Loading users…</div>
            ) : suggestions.length === 0 ? (
              <div className={styles.suggestStatus}>
                {query.trim() ? `No users match "${query.trim()}".` : 'Everyone in the organization is already listed here.'}
              </div>
            ) : (
              suggestions.map((s) => (
                <button
                  key={s.userId}
                  className={styles.suggestItem}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onUpdate({ ...group, permissions: [...group.permissions, { member: s, roles: ['manage_membership'] }] }, ['permissions']);
                    setQuery('');
                  }}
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
          {rows.length === 0 ? (
            <div className={styles.memberEmpty}>This group has no members yet.</div>
          ) : (
            rows.map((r) => (
              <div key={r.member.userId} className={styles.memberRow}>
                {r.member.imageUrl ? (
                  <img src={r.member.imageUrl} alt={r.member.name} className={styles.memberAvatar} style={{ objectFit: 'cover' }} />
                ) : (
                  <div className={styles.memberAvatar}>{(r.member.name[0] ?? '?').toUpperCase()}</div>
                )}
                <div className={styles.memberRowInfo} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <span className={styles.suggestName}>{r.member.name}</span>
                  {r.member.email && <span className={styles.suggestEmail}>{r.member.email}</span>}
                  {r.member.userId === currentUserId && <span className={styles.youBadge}>You</span>}
                </div>
                {canManage ? (
                  <RoleDropdown
                    roles={r.roles}
                    onChange={(roles) => setRoles(r.member, roles)}
                    onRemove={() => setRoles(r.member, [])}
                  />
                ) : (
                  <span className={styles.roleReadonly}>{roleLabel(r.roles)}</span>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function roleLabel(roles: GroupPermissionRole[]): string {
  if (roles.includes('manage_permissions')) return 'Manage permissions';
  if (roles.includes('manage_membership')) return 'Manage membership';
  return 'No roles';
}

function RoleDropdown({
  roles,
  onChange,
  onRemove,
}: {
  roles: GroupPermissionRole[];
  onChange: (roles: GroupPermissionRole[]) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  // The menu is portaled to <body> so it escapes the detail card / member
  // list's overflow:hidden|auto clipping (which kept it hidden before).
  // Position is computed from the trigger rect each time it opens or the
  // viewport moves.
  const place = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = 280;
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
    const menuH = menuRef.current?.offsetHeight ?? 240;
    const top = r.bottom + 4 + menuH > window.innerHeight - 8
      ? Math.max(8, r.top - menuH - 4)
      : r.bottom + 4;
    setPos({ top, left });
  }, []);

  useLayoutEffect(() => { if (open) place(); }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const reflow = () => place();
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    window.addEventListener('scroll', reflow, true);
    window.addEventListener('resize', reflow);
    document.addEventListener('mousedown', onPointer);
    return () => {
      window.removeEventListener('scroll', reflow, true);
      window.removeEventListener('resize', reflow);
      document.removeEventListener('mousedown', onPointer);
    };
  }, [open, place]);

  const toggle = (role: GroupPermissionRole) => {
    onChange(roles.includes(role) ? roles.filter((r) => r !== role) : [...roles, role]);
  };

  return (
    <div className={styles.actionsWrap}>
      <button ref={btnRef} className={styles.secondaryBtn} onClick={() => setOpen((v) => !v)}>
        {roleLabel(roles)}
        <Ico name="caret-down" size={13} color="currentColor" />
      </button>
      {open && pos && createPortal(
        <div
          ref={menuRef}
          className={styles.roleMenu}
          style={{ position: 'fixed', top: pos.top, left: pos.left, right: 'auto' }}
        >
          {PERMISSION_ROLES.map((r) => (
            <label key={r.key} className={styles.roleOption}>
              <input
                type="checkbox"
                checked={roles.includes(r.key)}
                onChange={() => toggle(r.key)}
              />
              <span className={styles.roleOptionBody}>
                <span className={styles.roleOptionLabel}>{r.label}</span>
                <span className={styles.roleOptionDesc}>{r.description}</span>
              </span>
            </label>
          ))}
          <div className={styles.roleMenuFooter}>
            <span>{roles.length} role{roles.length === 1 ? '' : 's'} selected</span>
            <button
              className={styles.roleRemoveBtn}
              onClick={() => { setOpen(false); onRemove(); }}
            >
              Remove
            </button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

function MembersPanel({
  group,
  organization,
  canManage,
  onUpdate,
}: {
  group: Group;
  organization: any;
  canManage: boolean;
  onUpdate: (g: Group, changed?: GroupChange[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const { candidates, loading } = useOrgCandidates(organization);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q && !focused) return [];
    const added = new Set(group.members.map((m) => m.userId));
    const pool = candidates.filter((c) => !added.has(c.userId));
    if (!q) return pool.slice(0, 8);
    return pool
      .filter((c) => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q))
      .slice(0, 8);
  }, [query, focused, candidates, group.members]);

  const showPanel = canManage && (focused || query.trim().length > 0);

  return (
    <div className={styles.panelInner}>
      <div className={styles.panelTitle}>Members</div>
      <div className={styles.panelHint}>People who are members of this group.</div>
      <div className={styles.memberBox} style={{ marginTop: 10 }}>
        {canManage && (
          <div className={styles.memberSearchRow}>
            <Ico name="search" size={14} color="var(--ws-text-tertiary)" />
            <input
              type="text"
              className={styles.memberSearchInput}
              placeholder="Add a user or group…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
            />
          </div>
        )}
        {showPanel && (
          <div className={styles.suggestList}>
            {loading ? (
              <div className={styles.suggestStatus}>Loading users…</div>
            ) : suggestions.length === 0 ? (
              <div className={styles.suggestStatus}>
                {query.trim() ? `No users match "${query.trim()}".` : 'All organization members are already in this group.'}
              </div>
            ) : (
              suggestions.map((s) => (
                <button
                  key={s.userId}
                  className={styles.suggestItem}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onUpdate({ ...group, members: [...group.members, s] }, ['memberIds']);
                    setQuery('');
                  }}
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
          {group.members.length === 0 ? (
            <div className={styles.memberEmpty}>No members belong to this group.</div>
          ) : (
            group.members.map((m) => (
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
                {canManage && (
                  <button
                    className={styles.modalClose}
                    onClick={() => onUpdate({ ...group, members: group.members.filter((x) => x.userId !== m.userId) }, ['memberIds'])}
                    aria-label={`Remove ${m.name}`}
                    title="Remove"
                  >
                    <Ico name="cross" size={14} color="currentColor" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
