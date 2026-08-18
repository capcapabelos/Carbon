// app/(app)/[slug]/catalog/governance/users/UsersClient.tsx
// Governance › Users & Roles — who has access to this workspace, what they
// can do, and inviting new people. Same chrome as ApiTokensClient.tsx
// (PlatformSidebar + AppTopBar, catalog.module.css) and the same real-data
// discipline: the Members tab is React Query over GET /api/organization/
// members (lib/query/members.ts), role-change/remove PATCH/DELETE
// /api/organization/members/[userId] (already shipped, backed by Clerk +
// workspace_members write-through). The Invitations tab rides Clerk's
// reactive useOrganization({ invitations }) hook directly, same pattern as
// components/workspace/tabs/organization/InvitationsSection.tsx — no
// backend route needed there, Clerk IS the source of truth for pending
// invites.
'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useOrganization, useUser } from '@clerk/nextjs';
import { toast } from 'sonner';
import {
  Button,
  Tag,
  Modal,
  Search,
  Select,
  SelectItem,
  Tabs,
  TabList,
  Tab,
  DataTable,
  DataTableSkeleton,
  Table,
  TableContainer,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
  OverflowMenu,
  OverflowMenuItem,
  InlineNotification,
} from '@carbon/react';
import { Add, UserFollow, UserMultiple, Email as EmailIcon } from '@carbon/icons-react';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import AppTopBar from '@/components/workspace-carbon/shared/AppTopBar';
import PlatformSidebar, { PLATFORM_SIDEBAR_WIDTH, PLATFORM_SIDEBAR_WIDTH_COLLAPSED } from '@/components/platform-shell/PlatformSidebar';
import { usePersistedSidebarExpanded } from '@/components/platform-shell/usePersistedSidebarExpanded';
import { platformNavHref } from '@/lib/workspace/openInWorkspaceShell';
import { useWorkspaceRole } from '@/lib/hooks/useWorkspaceRole';
import { useMembers, useUpdateMemberRole, useRemoveMember } from '@/lib/query/members';
import { formatMemberName, formatRoleLabel, type PlatformMember } from '@/lib/organization/members/types';
import { useOrgRoles } from './useOrgRoles';
import InviteUserModal from './InviteUserModal';
import CreateUserModal from './CreateUserModal';
import catalogStyles from '../../catalog.module.css';
import styles from './users.module.css';

const TOPBAR_ICON_COLOR = '#6929C4';
const TOPBAR_ICON_BG = '#F6F2FF';

const MEMBERS_HEADERS = [
  { key: 'user', header: 'User' },
  { key: 'role', header: 'Role' },
  { key: 'status', header: 'Status' },
  { key: 'lastLogin', header: 'Last login' },
  { key: 'joined', header: 'Joined' },
  { key: 'actions', header: '' },
];

const INVITES_HEADERS = [
  { key: 'email', header: 'Email' },
  { key: 'role', header: 'Role' },
  { key: 'status', header: 'Status' },
  { key: 'invited', header: 'Invited' },
  { key: 'actions', header: '' },
];

type TabId = 'members' | 'invitations';

function relativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const sec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return 'Just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function isAdminRole(role: string): boolean {
  return role === 'org:admin' || role === 'admin';
}

export default function UsersClient() {
  const router = useRouter();
  const slug = useWorkspaceSlug();
  const [sidebarExpanded, setSidebarExpanded] = usePersistedSidebarExpanded();
  const { canAdmin } = useWorkspaceRole();

  const { organization, invitations } = useOrganization({
    invitations: { pageSize: 100, status: ['pending'], keepPreviousData: true },
  });
  const { user } = useUser();

  const [tab, setTab] = useState<TabId>('members');
  const [search, setSearch] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<PlatformMember | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<any | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const { roles, loading: rolesLoading } = useOrgRoles(canAdmin);

  const membersQuery = useMembers();
  const updateRoleMut = useUpdateMemberRole();
  const removeMut = useRemoveMember();

  const members = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);
  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) => formatMemberName(m).toLowerCase().includes(q) || (m.email ?? '').toLowerCase().includes(q));
  }, [members, search]);

  const pendingInvites = invitations?.data ?? [];
  const invitesLoading = !!invitations && invitations.isLoading;

  const TABS: Array<{ id: TabId; label: string }> = [
    { id: 'members', label: `Members (${members.length})` },
    { id: 'invitations', label: pendingInvites.length > 0 ? `Invitations (${pendingInvites.length})` : 'Invitations' },
  ];
  const selectedTabIndex = TABS.findIndex((t) => t.id === tab);

  const handleRoleChange = async (m: PlatformMember, newRole: string) => {
    if (newRole === m.role) return;
    setBusyUserId(m.userId);
    try {
      await updateRoleMut.mutateAsync({ userId: m.userId, role: newRole });
      toast.success(`${formatMemberName(m)}'s role updated to ${formatRoleLabel(newRole)}`);
    } catch (err) {
      toast.error('Could not update role', { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRemove = async () => {
    if (!removeTarget) return;
    const target = removeTarget;
    setRemoveTarget(null);
    setBusyUserId(target.userId);
    try {
      await removeMut.mutateAsync(target.userId);
      toast.success(`${formatMemberName(target)} removed from the workspace`);
    } catch (err) {
      toast.error('Could not remove member', { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleCopyInviteLink = async (invitation: any) => {
    try {
      const res = await fetch(`/api/organization/invitations/${encodeURIComponent(invitation.id)}/link`, { cache: 'no-store' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Failed to fetch link (${res.status})`);
      }
      const { url } = (await res.json()) as { url: string };
      if (!url) throw new Error('No URL returned for this invitation');
      await navigator.clipboard.writeText(url);
      toast.success('Invite link copied to clipboard');
    } catch (err) {
      toast.error('Could not copy invite link', { description: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    const target = revokeTarget;
    setRevokeTarget(null);
    try {
      await target.revoke();
      await invitations?.revalidate?.();
      toast.success(`Invitation for ${target.emailAddress} revoked`);
    } catch (err) {
      toast.error('Could not revoke invitation', { description: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleInvited = async () => {
    await new Promise((r) => setTimeout(r, 250));
    await invitations?.revalidate?.();
  };

  return (
    <>
      <PlatformSidebar
        activeId="catalog.governance.users"
        expanded={sidebarExpanded}
        onExpandedChange={setSidebarExpanded}
        onNavigate={(id) => {
          const href = platformNavHref(id, slug);
          if (href) router.push(href);
        }}
      />
      <div
        className={catalogStyles.shell}
        style={{ marginInlineStart: sidebarExpanded ? PLATFORM_SIDEBAR_WIDTH : PLATFORM_SIDEBAR_WIDTH_COLLAPSED }}
      >
        <div className={catalogStyles.topBarTint}>
          <AppTopBar
            iconNode={<UserMultiple size={24} style={{ color: TOPBAR_ICON_COLOR }} />}
            iconColor={TOPBAR_ICON_COLOR}
            iconBg={TOPBAR_ICON_BG}
            onIconClick={() => router.push(buildWorkspacePath(slug, '/catalog'))}
            content={<span className={catalogStyles.breadcrumb}>Governance / Users</span>}
          />
        </div>

        <div className={catalogStyles.body}>
          <div className={catalogStyles.content}>
            <div className={styles.sections}>
              <div className={styles.header}>
                <div>
                  <div className={styles.titleRow}>
                    <h1 className={styles.title}>Users</h1>
                    <span className={styles.catalogKicker}>
                      <img src="/logos/emerald.svg" alt="" width={24} height={24} className={styles.catalogIcon} />
                      Emerald Catalog
                    </span>
                  </div>
                  <p className={styles.subtitle}>
                    People with access to this workspace. Invite new users by email, assign
                    roles, and review who signed in last.
                  </p>
                </div>
                {canAdmin && (
                  <div style={{ display: 'flex', gap: 'var(--cds-spacing-03)', flexShrink: 0 }}>
                    <Button kind="tertiary" size="sm" renderIcon={UserFollow} onClick={() => setCreateOpen(true)}>
                      Create user
                    </Button>
                    <Button kind="primary" size="sm" renderIcon={Add} onClick={() => setInviteOpen(true)}>
                      Invite user
                    </Button>
                  </div>
                )}
              </div>

              {membersQuery.isError && (
                <InlineNotification
                  kind="error"
                  lowContrast
                  className={styles.errorBanner}
                  title="Couldn't load members"
                  subtitle={membersQuery.error instanceof Error ? membersQuery.error.message : String(membersQuery.error)}
                />
              )}

              <div className={styles.tabsBar}>
                <Tabs selectedIndex={selectedTabIndex} onChange={({ selectedIndex }: { selectedIndex: number }) => setTab(TABS[selectedIndex].id)}>
                  <TabList aria-label="Users sections">
                    {TABS.map((t) => (
                      <Tab key={t.id}>{t.label}</Tab>
                    ))}
                  </TabList>
                </Tabs>
              </div>

              {tab === 'members' ? (
                <>
                  <div className={styles.toolbar}>
                    <Search
                      size="sm"
                      className={styles.search}
                      labelText="Search members"
                      placeholder="Search by name or email"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    <span className={styles.countLabel}>
                      {filteredMembers.length} of {members.length} member{members.length === 1 ? '' : 's'}
                    </span>
                  </div>

                  {membersQuery.isLoading ? (
                    <DataTableSkeleton headers={MEMBERS_HEADERS} rowCount={5} showToolbar={false} />
                  ) : filteredMembers.length === 0 ? (
                    members.length === 0 ? (
                      <div className={styles.emptyState}>
                        <UserMultiple size={32} className={styles.emptyStateIcon} />
                        <h3 className={styles.emptyStateTitle}>No members yet</h3>
                        <p className={styles.emptyStateDesc}>Invite someone to get this workspace started.</p>
                        {canAdmin && (
                          <Button kind="primary" size="sm" renderIcon={Add} onClick={() => setInviteOpen(true)}>
                            Invite user
                          </Button>
                        )}
                      </div>
                    ) : (
                      <p className={styles.noResults}>No members match &quot;{search}&quot;.</p>
                    )
                  ) : (
                    <DataTable
                      rows={filteredMembers.map((m) => ({
                        id: m.membershipId, user: '', role: '', status: '', lastLogin: '', joined: '', actions: '',
                      }))}
                      headers={MEMBERS_HEADERS}
                      size="lg"
                      useZebraStyles
                      isSortable={false}
                    >
                      {({ rows, headers, getHeaderProps, getRowProps, getTableProps }) => (
                        <TableContainer>
                          <Table {...getTableProps()}>
                            <TableHead>
                              <TableRow>
                                {headers.map((header) => (
                                  <TableHeader {...getHeaderProps({ header })} key={header.key}>
                                    {header.header}
                                  </TableHeader>
                                ))}
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {rows.map((row) => {
                                const m = filteredMembers.find((x) => x.membershipId === row.id);
                                if (!m) return null;
                                const isSelf = m.userId === user?.id;
                                const busy = busyUserId === m.userId;
                                const name = formatMemberName(m);
                                const initials = (m.firstName?.[0] ?? m.email?.[0] ?? '?').toUpperCase();

                                return (
                                  <TableRow {...getRowProps({ row })} key={row.id}>
                                    <TableCell key={`${row.id}-user`}>
                                      <div className={styles.userCell}>
                                        <div className={styles.avatar}>
                                          {m.imageUrl ? (
                                            <img src={m.imageUrl} alt="" className={styles.avatarImg} />
                                          ) : (
                                            initials
                                          )}
                                        </div>
                                        <div>
                                          <div className={styles.userName}>
                                            {name}
                                            {isSelf && <span className={styles.youTag}>(you)</span>}
                                          </div>
                                          {m.email && <div className={styles.userEmail}>{m.email}</div>}
                                        </div>
                                      </div>
                                    </TableCell>
                                    <TableCell key={`${row.id}-role`} className={styles.roleSelectCell}>
                                      {canAdmin && !isSelf ? (
                                        <Select
                                          id={`role-${m.userId}`}
                                          size="sm"
                                          hideLabel
                                          labelText="Role"
                                          value={m.role}
                                          disabled={busy || rolesLoading}
                                          onChange={(e) => handleRoleChange(m, e.target.value)}
                                        >
                                          {roles.length === 0 && <SelectItem value={m.role} text={formatRoleLabel(m.role)} />}
                                          {roles.map((r) => (
                                            <SelectItem key={r.id} value={r.key} text={r.name} />
                                          ))}
                                        </Select>
                                      ) : (
                                        <Tag type={isAdminRole(m.role) ? 'purple' : 'gray'} size="sm">
                                          {formatRoleLabel(m.role)}
                                        </Tag>
                                      )}
                                    </TableCell>
                                    <TableCell key={`${row.id}-status`}>
                                      <Tag type="green" size="sm">Active</Tag>
                                    </TableCell>
                                    <TableCell
                                      key={`${row.id}-lastLogin`}
                                      className={m.lastSignInAt ? styles.metaCell : styles.metaCellNever}
                                    >
                                      {relativeTime(m.lastSignInAt)}
                                    </TableCell>
                                    <TableCell key={`${row.id}-joined`} className={styles.metaCell}>
                                      {relativeTime(m.joinedAt)}
                                    </TableCell>
                                    <TableCell key={`${row.id}-actions`}>
                                      {canAdmin && !isSelf && (
                                        <OverflowMenu size="sm" aria-label={`Actions for ${name}`} flipped>
                                          <OverflowMenuItem
                                            itemText="Remove from workspace"
                                            isDelete
                                            hasDivider
                                            disabled={busy}
                                            onClick={() => setRemoveTarget(m)}
                                          />
                                        </OverflowMenu>
                                      )}
                                    </TableCell>
                                  </TableRow>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      )}
                    </DataTable>
                  )}
                </>
              ) : (
                <>
                  <div className={styles.toolbar}>
                    <span className={styles.countLabel}>
                      {pendingInvites.length} pending invitation{pendingInvites.length === 1 ? '' : 's'}
                    </span>
                  </div>

                  {invitesLoading && pendingInvites.length === 0 ? (
                    <DataTableSkeleton headers={INVITES_HEADERS} rowCount={3} showToolbar={false} />
                  ) : pendingInvites.length === 0 ? (
                    <div className={styles.emptyState}>
                      <EmailIcon size={32} className={styles.emptyStateIcon} />
                      <h3 className={styles.emptyStateTitle}>No pending invitations</h3>
                      <p className={styles.emptyStateDesc}>Everyone you&apos;ve invited has already joined.</p>
                    </div>
                  ) : (
                    <DataTable
                      rows={pendingInvites.map((inv: any) => ({
                        id: inv.id, email: '', role: '', status: '', invited: '', actions: '',
                      }))}
                      headers={INVITES_HEADERS}
                      size="lg"
                      useZebraStyles
                      isSortable={false}
                    >
                      {({ rows, headers, getHeaderProps, getRowProps, getTableProps }) => (
                        <TableContainer>
                          <Table {...getTableProps()}>
                            <TableHead>
                              <TableRow>
                                {headers.map((header) => (
                                  <TableHeader {...getHeaderProps({ header })} key={header.key}>
                                    {header.header}
                                  </TableHeader>
                                ))}
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {rows.map((row) => {
                                const inv = pendingInvites.find((x: any) => x.id === row.id);
                                if (!inv) return null;
                                return (
                                  <TableRow {...getRowProps({ row })} key={row.id}>
                                    <TableCell key={`${row.id}-email`}>
                                      <div className={styles.userCell}>
                                        <div className={`${styles.avatar} ${styles.avatarPending}`}>
                                          <EmailIcon size={14} />
                                        </div>
                                        <div className={styles.userName}>{inv.emailAddress}</div>
                                      </div>
                                    </TableCell>
                                    <TableCell key={`${row.id}-role`}>
                                      <Tag type={isAdminRole(inv.role) ? 'purple' : 'gray'} size="sm">
                                        {formatRoleLabel(inv.role)}
                                      </Tag>
                                    </TableCell>
                                    <TableCell key={`${row.id}-status`}>
                                      <Tag type="cyan" size="sm">Pending</Tag>
                                    </TableCell>
                                    <TableCell key={`${row.id}-invited`} className={styles.metaCell}>
                                      {inv.createdAt ? relativeTime(new Date(inv.createdAt).toISOString()) : '—'}
                                    </TableCell>
                                    <TableCell key={`${row.id}-actions`}>
                                      {canAdmin && (
                                        <OverflowMenu size="sm" aria-label={`Actions for ${inv.emailAddress}`} flipped>
                                          <OverflowMenuItem itemText="Copy invite link" onClick={() => handleCopyInviteLink(inv)} />
                                          <OverflowMenuItem itemText="Revoke" isDelete hasDivider onClick={() => setRevokeTarget(inv)} />
                                        </OverflowMenu>
                                      )}
                                    </TableCell>
                                  </TableRow>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      )}
                    </DataTable>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {inviteOpen && organization && (
        <InviteUserModal
          organization={organization}
          roles={roles}
          rolesLoading={rolesLoading}
          onClose={() => setInviteOpen(false)}
          onInvited={handleInvited}
        />
      )}

      {createOpen && (
        <CreateUserModal
          roles={roles}
          rolesLoading={rolesLoading}
          onClose={() => setCreateOpen(false)}
        />
      )}

      {removeTarget && (
        <Modal
          open
          danger
          modalHeading={`Remove ${formatMemberName(removeTarget)} from the workspace?`}
          primaryButtonText="Remove"
          secondaryButtonText="Cancel"
          onRequestClose={() => setRemoveTarget(null)}
          onRequestSubmit={handleRemove}
          onSecondarySubmit={() => setRemoveTarget(null)}
        >
          <p>
            <strong>{formatMemberName(removeTarget)}</strong> will immediately lose access to this
            workspace. This can&apos;t be undone — you&apos;d need to invite them again.
          </p>
        </Modal>
      )}

      {revokeTarget && (
        <Modal
          open
          danger
          modalHeading={`Revoke invitation for ${revokeTarget.emailAddress}?`}
          primaryButtonText="Revoke"
          secondaryButtonText="Cancel"
          onRequestClose={() => setRevokeTarget(null)}
          onRequestSubmit={handleRevoke}
          onSecondarySubmit={() => setRevokeTarget(null)}
        >
          <p>
            The invite link sent to <strong>{revokeTarget.emailAddress}</strong> will stop working
            immediately. This can&apos;t be undone — you&apos;d need to send a new invitation.
          </p>
        </Modal>
      )}
    </>
  );
}
