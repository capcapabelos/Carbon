'use client';

// components/workspace/shared/ShareResourceModal.tsx
// ═══════════════════════════════════════════════════════════════════
// Foundry-style resource-details panel opened from File ▸ Share. Two
// panes: a left tab rail (Overview · Access · Activity) and a right
// content area.
//
//   · Overview  — RID/Location/Space/dates (existing reads) + editable
//                 Description and a Documentation sub-view, both persisted
//                 to project_files.metadata and AUDITED (trigger →
//                 file_activity → Activity ▸ Feed).
//   · Access    — real: org + your role + member check (Clerk).
//   · Activity  — real: audit feed + contributors.
//
// All decorative icons come from the shared IconColorPicker catalogue
// (renderIconByName); the artifact's own icon stays FileTypeIcon.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useOrganization } from '@clerk/nextjs';
import { FileTypeIcon } from '@/components/workspace/tabs/projects/FileTypeIcon';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './ShareResourceModal.module.css';

type Tab = 'overview' | 'access' | 'activity';
type AccessSubTab = 'requirements' | 'check';

interface Member {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
}

interface ActivityEvent {
  id: string;
  actor_id: string | null;
  action: string;
  details: Record<string, any> | null;
  created_at: string;
}

function roleLabel(raw: string | null | undefined): string {
  const s = (raw ?? '').replace(/^org:/, '').toLowerCase();
  const known = ['owner', 'admin', 'editor', 'viewer', 'guest'];
  const norm = known.includes(s) ? s : (s === 'admin' ? 'admin' : 'editor');
  return norm.charAt(0).toUpperCase() + norm.slice(1);
}

// Role hierarchy — higher roles subsume lower ones, so "any of the granted
// roles" resolves to "your role level ≥ the lowest granted role".
const ROLE_LEVEL: Record<string, number> = { owner: 4, admin: 3, editor: 2, viewer: 1, guest: 0 };
function roleLevel(raw: string | null | undefined): number {
  return ROLE_LEVEL[(raw ?? '').replace(/^org:/, '').toLowerCase()] ?? 0;
}

interface Props {
  fileId: string;
  name: string;
  /** project_files type — drives the title icon + the RID prefix. */
  fileType: string;
  /** Which tab to open on. Defaults to 'overview'. */
  initialTab?: Tab;
  /** Which Access sub-tab to open on. Defaults to 'requirements'. */
  initialAccessSubTab?: AccessSubTab;
  onClose: () => void;
}

interface FileRow {
  created_at?: string;
  updated_at?: string;
  tags?: string[];
  metadata?: Record<string, any> | null;
}

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: 'info-sign' },
  { id: 'access', label: 'Access', icon: 'lock' },
  { id: 'activity', label: 'Activity', icon: 'feed' },
];

function formatStamp(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

function truncate(s: string, n = 100): string {
  return s.length > n ? `${s.slice(0, n).trimEnd()}…` : s;
}

export default function ShareResourceModal({ fileId, name, fileType, initialTab, initialAccessSubTab, onClose }: Props) {
  const [tab, setTab] = useState<Tab>(initialTab ?? 'overview');
  const [location, setLocation] = useState<string | null>(null);
  const [space, setSpace] = useState<string | null>(null);
  const [row, setRow] = useState<FileRow | null>(null);

  // ── Access (real Clerk data: org + your role + member list) ──
  const { organization, membership } = useOrganization();
  const orgName = organization?.name ?? 'Workspace';
  const myRole = roleLabel(membership?.role);
  const canWrite = ['Owner', 'Admin', 'Editor'].includes(myRole);
  const [accessSubTab, setAccessSubTab] = useState<AccessSubTab>(initialAccessSubTab ?? 'requirements');
  const [members, setMembers] = useState<Member[]>([]);
  const [membersLoaded, setMembersLoaded] = useState(false);
  // Check-access principal — prefixed 'user:<userId>' | 'group:<groupId>'.
  const [selectedMemberId, setSelectedMemberId] = useState('');
  // Workspace groups (/api/organization/groups) for the check-access
  // select and the Groups side of the point-of-contact picker.
  const [wsGroups, setWsGroups] = useState<Array<{ id: string; name: string; memberIds: string[] }>>([]);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  // Manage roles (per-file grants → /api/projects/access)
  const [manageRoles, setManageRoles] = useState(false);
  const [grants, setGrants] = useState<Array<{ id: string; principal_type: string; principal_id: string; principal_name: string | null; role: string }>>([]);
  const [grantsLoaded, setGrantsLoaded] = useState(false);
  // Grant-to-principal picker inside Manage roles
  const [grantKind, setGrantKind] = useState<'users' | 'groups'>('users');
  const [grantSearch, setGrantSearch] = useState('');

  // ── Activity (real audit log: /api/projects/activity) ──
  const [activitySubTab, setActivitySubTab] = useState<'feed' | 'contributors'>('feed');
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [folders, setFolders] = useState<Record<string, string>>({});
  const [activityLoaded, setActivityLoaded] = useState(false);

  // ── Overview editable fields (persist → project_files.metadata) ──
  const [descEditing, setDescEditing] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const [savingDesc, setSavingDesc] = useState(false);
  const [docOpen, setDocOpen] = useState(false);
  const [docEditing, setDocEditing] = useState(false);
  const [docDraft, setDocDraft] = useState('');
  const [savingDoc, setSavingDoc] = useState(false);
  // Project point of contact picker
  const [pocPicking, setPocPicking] = useState(false);
  const [pocKind, setPocKind] = useState<'users' | 'groups'>('users');
  const [pocSearch, setPocSearch] = useState('');

  const rid = `${fileType}.${fileId}`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [pathRes, rowRes] = await Promise.all([
          fetch(`/api/projects?scope=file_path&fileId=${encodeURIComponent(fileId)}`),
          fetch(`/api/projects?scope=files_by_ids&ids=${encodeURIComponent(fileId)}`),
        ]);
        if (pathRes.ok) {
          const d = await pathRes.json();
          if (!cancelled) { setLocation(d?.path ?? null); setSpace(d?.space ?? null); }
        }
        if (rowRes.ok) {
          const d = await rowRes.json();
          const f = Array.isArray(d?.files) ? d.files[0] : null;
          if (!cancelled && f) setRow(f);
        }
      } catch { /* UI stays in its empty/placeholder state */ }
    })();
    return () => { cancelled = true; };
  }, [fileId]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  // Lazy-load org members the first time they're needed: Access (check),
  // Activity (actor names) or the point-of-contact picker.
  useEffect(() => {
    if ((tab !== 'access' && tab !== 'activity' && !pocPicking) || membersLoaded || !organization) return;
    setMembersLoaded(true);
    organization.getMemberships({ pageSize: 100 } as any)
      .then((res: any) => {
        const list: Member[] = (res?.data ?? []).map((m: any) => {
          const pud = m.publicUserData ?? {};
          const nm = [pud.firstName, pud.lastName].filter(Boolean).join(' ').trim()
            || pud.identifier || 'Member';
          return { id: m.id, userId: pud.userId ?? m.id, name: nm, email: pud.identifier ?? '', role: m.role };
        });
        list.sort((a, b) => a.name.localeCompare(b.name));
        setMembers(list);
      })
      .catch(() => { /* dropdown stays empty; non-fatal */ });
  }, [tab, membersLoaded, organization, pocPicking]);

  // Lazy-load workspace groups alongside the member list (same triggers).
  useEffect(() => {
    if ((tab !== 'access' && !pocPicking) || groupsLoaded) return;
    setGroupsLoaded(true);
    fetch('/api/organization/groups', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setWsGroups((d.groups ?? []).map((g: any) => ({
          id: g.id,
          name: g.name,
          memberIds: (g.members ?? []).map((m: any) => m.userId),
        })));
      })
      .catch(() => { /* groups stay empty; non-fatal */ });
  }, [tab, pocPicking, groupsLoaded]);

  // Lazy-load the audit trail when Activity opens. Re-fetches whenever
  // `activityLoaded` is reset (after a description/documentation save).
  useEffect(() => {
    if (tab !== 'activity' || activityLoaded) return;
    setActivityLoaded(true);
    (async () => {
      try {
        const r = await fetch(`/api/projects/activity?fileId=${encodeURIComponent(fileId)}`, { cache: 'no-store' });
        if (!r.ok) return;
        const d = await r.json();
        setEvents(Array.isArray(d?.events) ? d.events : []);
        setFolders(d?.folders && typeof d.folders === 'object' ? d.folders : {});
      } catch { /* feed stays empty; non-fatal */ }
    })();
  }, [tab, activityLoaded, fileId]);

  const loadGrants = async () => {
    try {
      const r = await fetch(`/api/projects/access?fileId=${encodeURIComponent(fileId)}`, { cache: 'no-store' });
      if (r.ok) { const d = await r.json(); setGrants(Array.isArray(d?.grants) ? d.grants : []); }
    } catch { /* non-fatal */ }
  };

  // Load the per-file grants the first time the Access tab opens.
  useEffect(() => {
    if (tab !== 'access' || grantsLoaded) return;
    setGrantsLoaded(true);
    loadGrants();
  }, [tab, grantsLoaded, fileId]);

  // Grant a ROLE on the file (roles-only model: principal_type='role',
  // the role itself is the granted entity — no specific person).
  const addRole = async (roleValue: string, roleLabelText: string) => {
    try {
      const r = await fetch('/api/projects/access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId, principalType: 'role', principalId: roleValue, principalName: roleLabelText, role: roleValue }),
      });
      if (!r.ok) { toast.error('Could not add role'); return; }
      await loadGrants();
      setActivityLoaded(false);
    } catch { toast.error('Could not add role'); }
  };

  const revokeRole = async (roleValue: string) => {
    try {
      const r = await fetch('/api/projects/access', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId, principalType: 'role', principalId: roleValue }),
      });
      if (!r.ok) { toast.error('Could not remove role'); return; }
      await loadGrants();
      setActivityLoaded(false);
    } catch { toast.error('Could not remove role'); }
  };

  // Grant a role to a SPECIFIC user or group (principal-scoped; the API
  // upserts by principal, so this also serves role changes on a grant).
  const grantPrincipal = async (type: 'user' | 'group', id: string, name: string, role: string) => {
    try {
      const r = await fetch('/api/projects/access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId, principalType: type, principalId: id, principalName: name, role }),
      });
      if (!r.ok) { toast.error('Could not grant access'); return; }
      await loadGrants();
      setActivityLoaded(false);
    } catch { toast.error('Could not grant access'); }
  };

  const revokePrincipal = async (type: string, id: string) => {
    try {
      const r = await fetch('/api/projects/access', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId, principalType: type, principalId: id }),
      });
      if (!r.ok) { toast.error('Could not revoke access'); return; }
      await loadGrants();
      setActivityLoaded(false);
    } catch { toast.error('Could not revoke access'); }
  };

  const principalGrants = grants.filter((g) => g.principal_type === 'user' || g.principal_type === 'group');

  const copy = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => toast.success(`${label} copied to clipboard`),
      () => {},
    );
  };

  const tags = row?.tags ?? [];
  const views = typeof row?.metadata?.views === 'number' ? row.metadata.views : 0;
  const description = typeof row?.metadata?.description === 'string' ? row.metadata.description.trim() : '';
  const documentation = typeof row?.metadata?.documentation === 'string' ? row.metadata.documentation : '';
  const statusVal = typeof row?.metadata?.status === 'string' ? row.metadata.status : '';
  const portfolio = typeof row?.metadata?.portfolio === 'string' ? row.metadata.portfolio.trim() : '';
  const collections: string[] = Array.isArray(row?.metadata?.collections)
    ? row.metadata.collections.filter((x: unknown): x is string => typeof x === 'string')
    : [];

  const STATUS_OPTS = ['Experimental', 'Beta', 'Active', 'Deprecated'];

  // Merge one or more metadata fields and persist (PUT replaces metadata,
  // so we spread the current object). The trigger audits the change →
  // reset activityLoaded so the Feed re-fetches with the new event.
  const saveMetaField = async (patch: Record<string, any>): Promise<boolean> => {
    const meta = { ...(row?.metadata ?? {}), ...patch };
    try {
      const res = await fetch('/api/projects', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: fileId, type: 'file', updates: { metadata: meta } }),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => ({} as any));
        toast.error(b?.message || b?.error || 'Could not save');
        return false;
      }
      setRow((r) => ({ ...(r ?? {}), metadata: meta }));
      setActivityLoaded(false);
      return true;
    } catch {
      toast.error('Could not save');
      return false;
    }
  };

  const saveDescription = async () => {
    setSavingDesc(true);
    const ok = await saveMetaField({ description: descDraft.trim() });
    setSavingDesc(false);
    if (ok) { setDescEditing(false); toast.success('Description saved'); }
  };

  const saveDocumentation = async () => {
    setSavingDoc(true);
    const ok = await saveMetaField({ documentation: docDraft });
    setSavingDoc(false);
    if (ok) { setDocEditing(false); toast.success('Documentation saved'); }
  };

  // ── Project point of contact (users / groups → metadata.point_of_contact) ──
  type Contact = { type: 'user' | 'group'; id: string; name: string };
  const contacts: Contact[] = Array.isArray(row?.metadata?.point_of_contact)
    ? row!.metadata!.point_of_contact
    : [];

  const toggleContact = async (c: Contact) => {
    const exists = contacts.some((x) => x.type === c.type && x.id === c.id);
    const next = exists
      ? contacts.filter((x) => !(x.type === c.type && x.id === c.id))
      : [...contacts, c];
    await saveMetaField({ point_of_contact: next });
  };

  // Principal options shared by the point-of-contact + manage-roles pickers:
  // real Clerk members (users), or the workspace org + its groups.
  const principalOptions = (kind: 'users' | 'groups'): Array<Contact & { email?: string }> =>
    kind === 'users'
      ? members.map((m) => ({ type: 'user' as const, id: m.userId, name: m.name, email: m.email }))
      : [
          ...(organization ? [{ type: 'group' as const, id: organization.id, name: orgName }] : []),
          ...wsGroups.map((g) => ({ type: 'group' as const, id: g.id, name: g.name })),
        ];

  // The org renders as an office; workspace groups as people.
  const groupIcon = (id: string, size: number) =>
    renderIconByName(id === organization?.id ? 'office' : 'people', size, '#2d72d2');

  const matchesQuery = (o: { name: string; email?: string }, q: string) =>
    !q || o.name.toLowerCase().includes(q) || (o.email ?? '').toLowerCase().includes(q);

  const pocFiltered = principalOptions(pocKind).filter((o) => matchesQuery(o, pocSearch.trim().toLowerCase()));

  // ── Activity helpers (actor id → name/email via the Clerk member list) ──
  const actorName = (id: string | null) =>
    !id ? 'System' : (members.find((m) => m.userId === id)?.name ?? 'Someone');

  const contributors = (() => {
    const map = new Map<string, { actorId: string; name: string; email: string; lastAt: string }>();
    for (const e of events) {
      if (!e.actor_id || map.has(e.actor_id)) continue; // events are newest-first → first seen = latest
      const m = members.find((mm) => mm.userId === e.actor_id);
      map.set(e.actor_id, { actorId: e.actor_id, name: m?.name ?? 'Someone', email: m?.email ?? '', lastAt: e.created_at });
    }
    return Array.from(map.values());
  })();

  const folderRef = (id?: string | null): React.ReactNode => {
    const fname = id ? folders[id] : null;
    return fname
      ? <span className={styles.folderRef}>{renderIconByName('folder-open', 14, '#E8A838')} {fname}</span>
      : <span className={styles.muted}>the project root</span>;
  };

  const actionText = (e: ActivityEvent): React.ReactNode => {
    const d = e.details ?? {};
    const item = <span className={styles.feedLink}><FileTypeIcon type={fileType} /> {name}</span>;
    switch (e.action) {
      case 'created':
        return d.parent_id ? <>created {item} in {folderRef(d.parent_id)}.</> : <>created {item}.</>;
      case 'renamed':
        return <>renamed <span className={styles.feedStrong}>{d.old_name}</span> to <span className={styles.feedStrong}>{d.new_name}</span>.</>;
      case 'moved':
        return <>moved {item} to {folderRef(d.new_parent_id)}.</>;
      case 'trashed':
        return <>moved {item} to trash.</>;
      case 'restored':
        return <>restored {item}.</>;
      case 'shared':
        return d.shared_with ? <>shared {item} with {String(d.shared_with)}.</> : <>shared {item}.</>;
      case 'description_changed':
        return <>updated the description.</>;
      case 'description_cleared':
        return <>cleared the description.</>;
      case 'documentation_added':
        return <>added documentation.</>;
      case 'documentation_changed':
        return <>updated the documentation.</>;
      case 'documentation_removed':
        return <>removed the documentation.</>;
      case 'contact_added':
        return <>set the point of contact.</>;
      case 'contact_changed':
        return <>updated the point of contact.</>;
      case 'contact_removed':
        return <>removed the point of contact.</>;
      case 'access_granted':
        return d.principal_type === 'role'
          ? <>granted the <span className={styles.feedStrong}>{roleLabel(d.role)}</span> role on this file.</>
          : <>granted <span className={styles.feedStrong}>{d.principal_name || 'someone'}</span> {d.role} access.</>;
      case 'access_changed':
        return <>changed <span className={styles.feedStrong}>{d.principal_name || 'someone'}</span> to {d.role}.</>;
      case 'access_revoked':
        return d.principal_type === 'role'
          ? <>removed the <span className={styles.feedStrong}>{roleLabel(d.role)}</span> role from this file.</>
          : <>revoked <span className={styles.feedStrong}>{d.principal_name || 'someone'}</span>’s access.</>;
      default:
        return <>{e.action.replace(/_/g, ' ')} {item}.</>;
    }
  };

  // ── Documentation sub-view (replaces the Overview scroll body) ──
  const renderDocView = () => (
    <div className={styles.docView}>
      <button className={styles.backBar} onClick={() => { setDocOpen(false); setDocEditing(false); }}>
        <span className={styles.backIcon}>{renderIconByName('chevron-left', 14, 'currentColor')}</span>
        Back to overview
      </button>
      <div className={styles.docHeading}>Documentation</div>

      {docEditing ? (
        <>
          <textarea
            className={styles.docEditor}
            value={docDraft}
            onChange={(e) => setDocDraft(e.target.value)}
            placeholder="Write documentation…"
            autoFocus
          />
          <div className={styles.docFooter}>
            <span className={styles.docHelp} title="Plain text">{renderIconByName('help', 18, '#8a8a92')}</span>
            <div className={styles.docFooterRight}>
              <button className={styles.cancelBtn} onClick={() => { setDocEditing(false); setDocDraft(documentation); }} disabled={savingDoc}>Cancel</button>
              <button className={styles.saveBtn} onClick={saveDocumentation} disabled={savingDoc}>{savingDoc ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </>
      ) : documentation ? (
        <>
          <div className={styles.docContent}>{documentation}</div>
          {canWrite && (
            <div className={styles.docFooter}>
              <div className={styles.docFooterRight}>
                <button className={styles.linkBtn} onClick={() => { setDocDraft(documentation); setDocEditing(true); }}>Edit</button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className={styles.docEmpty}>
          <span className={styles.docEmptyIcon}>{renderIconByName('book', 40, '#c8c8cd')}</span>
          <div className={styles.docEmptyText}>There is no documentation yet</div>
          {canWrite && (
            <button className={styles.saveBtn} onClick={() => { setDocDraft(''); setDocEditing(true); }}>Add documentation</button>
          )}
        </div>
      )}
    </div>
  );

  // ── Manage roles sub-view (roles-only: the roles granted on this file) ──
  const ROLE_OPTS: Array<[string, string]> = [['owner', 'Owner'], ['editor', 'Editor'], ['viewer', 'Viewer']];
  const roleOnlyGrants = grants.filter((g) => g.principal_type === 'role');
  const grantedRoleValues = new Set(roleOnlyGrants.map((g) => g.role));
  const availableRoles = ROLE_OPTS.filter(([v]) => !grantedRoleValues.has(v));
  const renderManageRoles = () => (
    <div className={styles.docView}>
      <button className={styles.backBar} onClick={() => setManageRoles(false)}>
        <span className={styles.backIcon}>{renderIconByName('chevron-left', 14, 'currentColor')}</span>
        Back to access
      </button>
      <div className={styles.docHeading}>Manage roles</div>
      <div className={styles.manageBody}>
        <div className={styles.grantAddLabel}>Roles granted on this file</div>
        {roleOnlyGrants.length === 0 ? (
          <p className={`${styles.body} ${styles.muted}`}>No roles granted yet.</p>
        ) : (
          <div className={styles.grantList}>
            {roleOnlyGrants.map((g) => (
              <div key={g.id} className={styles.grantRow}>
                <span className={styles.grantIcon}>{renderIconByName('key', 15, '#2d72d2')}</span>
                <span className={styles.grantName}>{ROLE_OPTS.find(([v]) => v === g.role)?.[1] ?? roleLabel(g.role)}</span>
                {canWrite && (
                  <button className={styles.pocChipX} onClick={() => revokeRole(g.role)} aria-label="Remove role">
                    {renderIconByName('cross', 12, 'currentColor')}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {canWrite && availableRoles.length > 0 && (
          <>
            <div className={styles.grantAddLabel} style={{ marginTop: 18 }}>Add a role</div>
            <div className={styles.roleCatalog}>
              {availableRoles.map(([v, l]) => (
                <button key={v} type="button" className={styles.roleChip} onClick={() => addRole(v, l)}>
                  <span className={styles.roleChipIcon}>{renderIconByName('add', 13, 'currentColor')}</span>
                  {l}
                </button>
              ))}
            </div>
          </>
        )}

        <div className={styles.grantAddLabel} style={{ marginTop: 22 }}>Users and groups</div>
        {principalGrants.length === 0 ? (
          <p className={`${styles.body} ${styles.muted}`}>No users or groups granted yet.</p>
        ) : (
          <div className={styles.grantList}>
            {principalGrants.map((g) => (
              <div key={g.id} className={styles.grantRow}>
                <span className={styles.grantIcon}>
                  {g.principal_type === 'group'
                    ? groupIcon(g.principal_id, 15)
                    : <span className={styles.pocInitial}>{(g.principal_name ?? '?').charAt(0).toUpperCase()}</span>}
                </span>
                <span className={styles.grantName} style={{ flex: 1, minWidth: 0 }}>{g.principal_name || g.principal_id}</span>
                {canWrite ? (
                  <select
                    className={styles.checkSelect}
                    style={{ width: 110, padding: '3px 22px 3px 8px', fontSize: 12 }}
                    value={g.role}
                    onChange={(e) => grantPrincipal(g.principal_type as 'user' | 'group', g.principal_id, g.principal_name ?? '', e.target.value)}
                  >
                    {ROLE_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                ) : (
                  <span className={styles.roleStrong}>{roleLabel(g.role)}</span>
                )}
                {canWrite && (
                  <button className={styles.pocChipX} onClick={() => revokePrincipal(g.principal_type, g.principal_id)} aria-label="Revoke access">
                    {renderIconByName('cross', 12, 'currentColor')}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {canWrite && (
          <>
            <div className={styles.grantAddLabel} style={{ marginTop: 18 }}>Grant access to a user or group</div>
            <div className={styles.pocPicker}>
              <div className={styles.pocSegmented}>
                {([['users', 'Users'], ['groups', 'Groups']] as const).map(([k, label]) => (
                  <button key={k} type="button" className={`${styles.pocSeg} ${grantKind === k ? styles.pocSegActive : ''}`} onClick={() => setGrantKind(k)}>{label}</button>
                ))}
              </div>
              <input
                className={styles.pocSearchInput}
                placeholder={grantKind === 'users' ? 'Search users…' : 'Search groups…'}
                value={grantSearch}
                onChange={(e) => setGrantSearch(e.target.value)}
              />
              <div className={styles.pocList}>
                {(() => {
                  const grantedKeys = new Set(principalGrants.map((g) => `${g.principal_type}:${g.principal_id}`));
                  const opts = principalOptions(grantKind)
                    .filter((o) => !grantedKeys.has(`${o.type}:${o.id}`))
                    .filter((o) => matchesQuery(o, grantSearch.trim().toLowerCase()));
                  if (opts.length === 0) return <div className={styles.pocEmpty}>No {grantKind} found</div>;
                  return opts.map((o) => (
                    <button
                      key={`${o.type}-${o.id}`}
                      type="button"
                      className={styles.pocItem}
                      onClick={() => grantPrincipal(o.type, o.id, o.name, 'viewer')}
                    >
                      <span className={styles.pocItemIcon}>
                        {o.type === 'group'
                          ? groupIcon(o.id, 14)
                          : <span className={styles.pocInitial}>{o.name.charAt(0).toUpperCase()}</span>}
                      </span>
                      <span className={styles.pocItemBody}>
                        <span className={styles.pocItemName}>{o.name}</span>
                        {o.email && <span className={styles.pocItemEmail}>{o.email}</span>}
                      </span>
                      <span className={styles.checkHint}>Grant Viewer ›</span>
                    </button>
                  ));
                })()}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );

  return createPortal(
    <div className={styles.overlay} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label={`Share ${name}`}>
        {/* ── Left tab rail ── */}
        <nav className={styles.rail}>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`${styles.railItem} ${tab === t.id ? styles.railItemActive : ''}`}
              onClick={() => { setTab(t.id); }}
            >
              <span className={styles.railIcon}>{renderIconByName(t.icon, 15, 'currentColor')}</span>
              {t.label}
            </button>
          ))}
        </nav>

        {/* ── Content ── */}
        <div className={styles.content}>
          <div className={styles.contentHead}>
            <span className={styles.eyebrow}>{TABS.find((t) => t.id === tab)?.label}</span>
            <button className={styles.close} onClick={onClose} aria-label="Close">
              {renderIconByName('cross', 16, 'currentColor')}
            </button>
          </div>

          <div className={styles.titleRow}>
            <span className={styles.titleIcon}><FileTypeIcon type={fileType} /></span>
            <span className={styles.titleName} title={name}>{name}</span>
          </div>

          {tab === 'overview' && docOpen ? renderDocView()
            : tab === 'access' && manageRoles ? renderManageRoles()
            : (
            <div className={styles.scroll}>
              {tab === 'overview' && (
                <>
                  <Section
                    title="Description"
                    action={canWrite && !descEditing
                      ? <button className={styles.linkAction} onClick={() => { setDescDraft(description); setDescEditing(true); }}>{description ? 'Edit' : 'Add ›'}</button>
                      : undefined}
                  >
                    {descEditing ? (
                      <div className={styles.inlineEdit}>
                        <textarea
                          className={styles.inlineTextarea}
                          value={descDraft}
                          onChange={(e) => setDescDraft(e.target.value)}
                          placeholder="Enter description…"
                          rows={3}
                          autoFocus
                        />
                        <div className={styles.inlineFooter}>
                          <button className={styles.cancelBtn} onClick={() => setDescEditing(false)} disabled={savingDesc}>Cancel</button>
                          <button className={styles.saveBtn} onClick={saveDescription} disabled={savingDesc}>{savingDesc ? 'Saving…' : 'Save'}</button>
                        </div>
                      </div>
                    ) : (
                      <p className={`${styles.body} ${description ? '' : styles.muted}`}>{description || 'Enter description…'}</p>
                    )}
                  </Section>

                  <Section
                    title="Documentation"
                    action={<button className={styles.linkAction} onClick={() => setDocOpen(true)}>{documentation ? 'Open ›' : 'Add ›'}</button>}
                  >
                    <p className={`${styles.body} ${documentation ? '' : styles.muted}`}>
                      {documentation ? truncate(documentation) : 'No documentation'}
                    </p>
                  </Section>

                  <Section
                    title="Project point of contact"
                    action={canWrite
                      ? <button className={styles.addBtn} onClick={() => { setPocPicking((p) => !p); setPocSearch(''); }}>
                          {pocPicking ? 'Done' : <>{renderIconByName('add', 13, 'currentColor')}Add</>}
                        </button>
                      : undefined}
                  >
                    {contacts.length > 0 && (
                      <div className={styles.pocChips}>
                        {contacts.map((c) => (
                          <span key={`${c.type}-${c.id}`} className={styles.pocChip}>
                            <span className={styles.pocChipIcon}>
                              {c.type === 'group'
                                ? groupIcon(c.id, 13)
                                : <span className={styles.pocInitial}>{c.name.charAt(0).toUpperCase()}</span>}
                            </span>
                            {c.name}
                            {canWrite && (
                              <button className={styles.pocChipX} onClick={() => toggleContact(c)} aria-label={`Remove ${c.name}`}>
                                {renderIconByName('cross', 11, 'currentColor')}
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                    )}

                    {pocPicking ? (
                      <div className={styles.pocPicker}>
                        <div className={styles.pocSegmented}>
                          {([['users', 'Users'], ['groups', 'Groups']] as const).map(([k, label]) => (
                            <button key={k} type="button" className={`${styles.pocSeg} ${pocKind === k ? styles.pocSegActive : ''}`} onClick={() => setPocKind(k)}>{label}</button>
                          ))}
                        </div>
                        <input
                          className={styles.pocSearchInput}
                          placeholder={pocKind === 'users' ? 'Search users…' : 'Search groups…'}
                          value={pocSearch}
                          onChange={(e) => setPocSearch(e.target.value)}
                        />
                        <div className={styles.pocList}>
                          {pocFiltered.length === 0 ? (
                            <div className={styles.pocEmpty}>No {pocKind} found</div>
                          ) : pocFiltered.map((o) => {
                            const sel = contacts.some((c) => c.type === o.type && c.id === o.id);
                            return (
                              <button
                                key={`${o.type}-${o.id}`}
                                type="button"
                                className={`${styles.pocItem} ${sel ? styles.pocItemSel : ''}`}
                                onClick={() => toggleContact({ type: o.type, id: o.id, name: o.name })}
                              >
                                <span className={styles.pocItemIcon}>
                                  {o.type === 'group'
                                    ? groupIcon(o.id, 14)
                                    : <span className={styles.pocInitial}>{o.name.charAt(0).toUpperCase()}</span>}
                                </span>
                                <span className={styles.pocItemBody}>
                                  <span className={styles.pocItemName}>{o.name}</span>
                                  {o.email && <span className={styles.pocItemEmail}>{o.email}</span>}
                                </span>
                                {sel && <span className={styles.pocCheck}>{renderIconByName('tick', 14, '#2d72d2')}</span>}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : contacts.length === 0 ? (
                      <p className={`${styles.body} ${styles.muted}`}>
                        Add a user or group to act as the point of contact for issues or questions regarding this file.
                      </p>
                    ) : null}
                  </Section>

                  <div className={styles.metaHeading}>Metadata</div>
                  <dl className={styles.meta}>
                    <Row label="RID" value={
                      <span className={styles.ridRow}>
                        <span className={styles.ridText} title={rid}>{rid}</span>
                        <button className={styles.iconBtn} onClick={() => copy(rid, 'RID')} aria-label="Copy RID">
                          {renderIconByName('duplicate', 13, 'currentColor')}
                        </button>
                      </span>
                    } />
                    <Row label="Location" value={
                      location ? (
                        <span className={styles.locRow}>
                          <span className={styles.locText} title={location}>{location}</span>
                          <button className={styles.linkAction} onClick={() => copy(location, 'Location')}>Copy</button>
                        </span>
                      ) : <span className={styles.muted}>—</span>
                    } />
                    <Row label="Space" value={space || <span className={styles.muted}>—</span>} />
                    <Row label="Tags" value={
                      tags.length
                        ? <span className={styles.tags}>{tags.map((t) => <span key={t} className={styles.tag}>{t}</span>)}</span>
                        : <span className={styles.muted}>No tags</span>
                    } />
                    <Row label="Portfolio" value={
                      <InlineMetaText
                        value={portfolio}
                        placeholder="No portfolio"
                        canWrite={canWrite}
                        onSave={(v) => saveMetaField({ portfolio: v })}
                      />
                    } />
                    <Row label="Status" value={
                      canWrite ? (
                        <select
                          className={styles.checkSelect}
                          style={{ width: 'auto', minWidth: 140, padding: '3px 24px 3px 8px', fontSize: 12 }}
                          value={statusVal}
                          onChange={(e) => saveMetaField({ status: e.target.value })}
                        >
                          <option value="">No status</option>
                          {STATUS_OPTS.map((s) => <option key={s} value={s}>{s}</option>)}
                        </select>
                      ) : (statusVal || <span className={styles.muted}>No status</span>)
                    } />
                    <Row label="Collections" value={
                      <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                        {collections.map((c) => (
                          <span key={c} className={styles.tag}>
                            {c}
                            {canWrite && (
                              <button
                                className={styles.pocChipX}
                                onClick={() => saveMetaField({ collections: collections.filter((x) => x !== c) })}
                                aria-label={`Remove ${c}`}
                              >
                                {renderIconByName('cross', 10, 'currentColor')}
                              </button>
                            )}
                          </span>
                        ))}
                        {collections.length === 0 && !canWrite && <span className={styles.muted}>No collections</span>}
                        {canWrite && (
                          <CollectionAdder
                            existing={collections}
                            onAdd={(name) => saveMetaField({ collections: [...collections, name] })}
                          />
                        )}
                      </span>
                    } />
                    <Row label="Created" value={formatStamp(row?.created_at)} />
                    <Row label="Last modified" value={formatStamp(row?.updated_at)} />
                    <Row label="Views" value={String(views)} />
                  </dl>
                </>
              )}

              {tab === 'access' && (
                <div className={styles.access}>
                  <div className={styles.subTabs}>
                    {([['requirements', 'Requirements'], ['check', 'Check access']] as const).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`${styles.subTab} ${accessSubTab === id ? styles.subTabActive : ''}`}
                        onClick={() => setAccessSubTab(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {accessSubTab === 'requirements' ? (
                    <div className={styles.requirements}>
                      <p className={styles.reqIntro}>
                        Users must meet <strong>all</strong> of the following requirements to access this file
                      </p>

                      <ReqCard title="Roles" info action={<button className={styles.linkAction} onClick={() => setManageRoles(true)}>Manage ›</button>}>
                        <div className={styles.reqRow}>Your role: <span className={styles.roleStrong}>{myRole}</span></div>
                        {grants.some((g) => g.principal_type === 'role') && (
                          <div className={styles.reqRow}>Granted: <span className={styles.roleStrong}>{grants.filter((g) => g.principal_type === 'role').map((g) => roleLabel(g.role)).join(', ')}</span></div>
                        )}
                        {principalGrants.length > 0 && (
                          <div className={styles.reqRow}>
                            Users &amp; groups:{' '}
                            <span className={styles.roleStrong}>
                              {principalGrants.map((g) => `${g.principal_name || g.principal_id} (${roleLabel(g.role)})`).join(', ')}
                            </span>
                          </div>
                        )}
                        <div className={styles.reqRowMuted}><InfoDot /> Showing roles granted directly on this file.</div>
                      </ReqCard>

                      <AndSep />

                      <ReqCard title="Organizations · Any of" info>
                        <div className={styles.orgRow}>
                          {renderIconByName('office', 15, '#2d72d2')}
                          <span>{orgName}</span>
                        </div>
                      </ReqCard>
                    </div>
                  ) : (
                    <div className={styles.checkAccess}>
                      <select
                        className={styles.checkSelect}
                        value={selectedMemberId}
                        onChange={(e) => setSelectedMemberId(e.target.value)}
                      >
                        <option value="">Select a user or group…</option>
                        {wsGroups.length > 0 && (
                          <optgroup label="Groups">
                            {wsGroups.map((g) => (
                              <option key={g.id} value={`group:${g.id}`}>{g.name}</option>
                            ))}
                          </optgroup>
                        )}
                        <optgroup label="Users">
                          {members.map((m) => (
                            <option key={m.id} value={`user:${m.userId}`}>{m.name}</option>
                          ))}
                        </optgroup>
                      </select>

                      {(() => {
                        const sep = selectedMemberId.indexOf(':');
                        const selKind = sep > 0 ? selectedMemberId.slice(0, sep) : 'user';
                        const selId = sep > 0 ? selectedMemberId.slice(sep + 1) : selectedMemberId;
                        const emptyHint = (
                          <div className={styles.checkEmpty}>
                            Select a user or group to check if they meet access requirements for this file.
                          </div>
                        );

                        // Roles requirement: owner/admin always pass; otherwise the
                        // user's workspace role must clear the lowest granted role.
                        // Only role-type grants set the generic bar — principal
                        // grants are direct access, evaluated separately below.
                        const roleGrants = grants.filter((g) => g.principal_type === 'role');
                        const grantedLevels = roleGrants.map((g) => roleLevel(g.role));
                        const bar = grantedLevels.length ? Math.min(...grantedLevels) : 0;
                        const userMeetsRoles = (raw: string) => {
                          const lvl = roleLevel(raw);
                          return lvl >= ROLE_LEVEL.admin || grantedLevels.length === 0 || lvl >= bar;
                        };
                        const lowestGranted = roleGrants.length
                          ? roleGrants.reduce((lo, g) => (roleLevel(g.role) < roleLevel(lo.role) ? g : lo)).role
                          : null;

                        if (selKind === 'group') {
                          const g = wsGroups.find((x) => x.id === selId);
                          if (!g) return emptyHint;
                          // A group passes when every member individually clears the
                          // roles requirement, or when the group holds a direct grant.
                          const resolved = g.memberIds
                            .map((id) => members.find((m) => m.userId === id))
                            .filter((m): m is Member => !!m);
                          const passing = resolved.filter((m) => userMeetsRoles(m.role));
                          const total = g.memberIds.length;
                          const meetsRoles = total > 0 && passing.length === total;
                          const directGrant = grants.find((gr) => gr.principal_type === 'group' && gr.principal_id === selId);
                          const hasAccess = meetsRoles || !!directGrant;
                          return (
                            <div className={styles.checkResult}>
                              <div className={styles.checkResultHead}>
                                <span className={styles.avatar}>{renderIconByName('people', 14, 'currentColor')}</span>
                                <div className={styles.checkResultWho}>
                                  <span className={styles.checkResultName}>{g.name}</span>
                                  <span className={hasAccess ? styles.checkBadgeOk : styles.checkBadgeNo}>
                                    {hasAccess ? 'Has access' : 'No access'}
                                  </span>
                                </div>
                              </div>
                              <ul className={styles.checkList}>
                                <li className={styles.checkItem}>
                                  <CheckDot ok={meetsRoles} bad={!meetsRoles && !directGrant} /> Roles ·{' '}
                                  <span className={styles.roleStrong}>
                                    {total === 0
                                      ? 'No members in this group'
                                      : `${passing.length} of ${total} member${total === 1 ? '' : 's'} meet the requirement`}
                                  </span>
                                  {!hasAccess && total > 0 && lowestGranted && (
                                    <span className={styles.checkHint}>— requires {roleLabel(lowestGranted)} or higher</span>
                                  )}
                                </li>
                                {directGrant && (
                                  <li className={styles.checkItem}>
                                    <CheckDot ok /> Granted · <span className={styles.roleStrong}>{roleLabel(directGrant.role)}</span> on this file
                                  </li>
                                )}
                                <li className={styles.checkItem}><CheckDot ok /> Organization · {orgName}</li>
                              </ul>
                            </div>
                          );
                        }

                        const sel = members.find((m) => m.userId === selId);
                        if (!sel) return emptyHint;
                        const meetsRoles = userMeetsRoles(sel.role);
                        // Direct user grant, or a grant held by a group they belong to.
                        const directGrant = grants.find((g) => g.principal_type === 'user' && g.principal_id === selId);
                        const groupGrant = grants.find((g) =>
                          g.principal_type === 'group' &&
                          (g.principal_id === organization?.id ||
                            (wsGroups.find((w) => w.id === g.principal_id)?.memberIds.includes(selId) ?? false)));
                        const hasAccess = meetsRoles || !!directGrant || !!groupGrant;
                        return (
                          <div className={styles.checkResult}>
                            <div className={styles.checkResultHead}>
                              <span className={styles.avatar}>{sel.name.charAt(0).toUpperCase()}</span>
                              <div className={styles.checkResultWho}>
                                <span className={styles.checkResultName}>{sel.name}</span>
                                <span className={hasAccess ? styles.checkBadgeOk : styles.checkBadgeNo}>
                                  {hasAccess ? 'Has access' : 'No access'}
                                </span>
                              </div>
                            </div>
                            <ul className={styles.checkList}>
                              <li className={styles.checkItem}>
                                <CheckDot ok={meetsRoles} bad={!hasAccess} /> Role · <span className={styles.roleStrong}>{roleLabel(sel.role)}</span>
                                {!hasAccess && lowestGranted && (
                                  <span className={styles.checkHint}>— requires {roleLabel(lowestGranted)} or higher</span>
                                )}
                              </li>
                              {directGrant && (
                                <li className={styles.checkItem}>
                                  <CheckDot ok /> Granted · <span className={styles.roleStrong}>{roleLabel(directGrant.role)}</span> on this file
                                </li>
                              )}
                              {!directGrant && groupGrant && (
                                <li className={styles.checkItem}>
                                  <CheckDot ok /> Granted · <span className={styles.roleStrong}>{roleLabel(groupGrant.role)}</span> via {groupGrant.principal_name || 'a group'}
                                </li>
                              )}
                              <li className={styles.checkItem}><CheckDot ok /> Organization · {orgName}</li>
                            </ul>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              )}

              {tab === 'activity' && (
                <div className={styles.access}>
                  <div className={styles.subTabs}>
                    {([['feed', 'Feed'], ['contributors', 'Contributors']] as const).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`${styles.subTab} ${activitySubTab === id ? styles.subTabActive : ''}`}
                        onClick={() => setActivitySubTab(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {activitySubTab === 'feed' ? (
                    events.length === 0 ? (
                      <div className={styles.checkEmpty}>No activity recorded yet.</div>
                    ) : (
                      <ul className={styles.feed}>
                        {events.map((e) => (
                          <li key={e.id} className={styles.feedItem}>
                            <span className={styles.feedAvatar}>{actorName(e.actor_id).charAt(0).toUpperCase()}</span>
                            <div className={styles.feedBody}>
                              <div className={styles.feedText}>
                                <span className={styles.feedActor}>{actorName(e.actor_id)}</span>{' '}
                                {actionText(e)}
                              </div>
                              <div className={styles.feedTime}>{formatStamp(e.created_at)}</div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )
                  ) : (
                    contributors.length === 0 ? (
                      <div className={styles.checkEmpty}>No contributors yet.</div>
                    ) : (
                      <ul className={styles.contribList}>
                        {contributors.map((c) => (
                          <li key={c.actorId} className={styles.contribItem}>
                            <span className={styles.contribAvatar}>{renderIconByName('person', 15, 'currentColor')}</span>
                            <span className={styles.contribName}>{c.name}</span>
                            <span className={styles.contribEmail}>{c.email}</span>
                            <span className={styles.contribTime}>{formatStamp(c.lastAt)}</span>
                          </li>
                        ))}
                      </ul>
                    )
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={styles.section}>
      <div className={styles.sectionHead}>
        <span className={styles.sectionTitle}>{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className={styles.metaRow}>
      <dt className={styles.metaLabel}>{label}</dt>
      <dd className={styles.metaValue}>{value}</dd>
    </div>
  );
}

function ReqCard({ title, info, action, children }: { title: string; info?: boolean; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={styles.reqCard}>
      <div className={styles.reqCardHead}>
        <span className={styles.reqCardTitle}>
          {title}{info && <InfoDot />}
        </span>
        {action}
      </div>
      <div className={styles.reqCardBody}>{children}</div>
    </div>
  );
}

function AndSep() {
  return <div className={styles.andSep}><span>AND</span></div>;
}

function InfoDot() {
  return <span className={styles.infoDot}>{renderIconByName('info-sign', 13, 'currentColor')}</span>;
}

function CheckDot({ ok, bad }: { ok?: boolean; bad?: boolean }) {
  if (bad) return <>{renderIconByName('error', 15, '#cd4246')}</>;
  return ok
    ? <>{renderIconByName('tick-circle', 15, '#238551')}</>
    : <>{renderIconByName('circle', 14, '#a0a0a8')}</>;
}

// Single-value metadata field: text + Edit link → input; Enter/blur saves.
function InlineMetaText({
  value, placeholder, canWrite, onSave,
}: {
  value: string;
  placeholder: string;
  canWrite: boolean;
  onSave: (v: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  if (!canWrite) return value ? <>{value}</> : <span className={styles.muted}>{placeholder}</span>;

  if (!editing) {
    return (
      <span className={styles.locRow}>
        <span className={value ? '' : styles.muted}>{value || placeholder}</span>
        <button className={styles.linkAction} onClick={() => { setDraft(value); setEditing(true); }}>
          {value ? 'Edit' : 'Add ›'}
        </button>
      </span>
    );
  }

  const commit = async () => {
    await onSave(draft.trim());
    setEditing(false);
  };
  return (
    <input
      className={styles.pocSearchInput}
      style={{ maxWidth: 220 }}
      value={draft}
      autoFocus
      maxLength={120}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        else if (e.key === 'Escape') { setDraft(value); setEditing(false); }
      }}
    />
  );
}

// Adds a collection chip on Enter; dedupes case-insensitively.
function CollectionAdder({ existing, onAdd }: { existing: string[]; onAdd: (name: string) => void }) {
  const [draft, setDraft] = useState('');
  const commit = () => {
    const name = draft.trim();
    if (!name) return;
    if (existing.some((c) => c.toLowerCase() === name.toLowerCase())) { setDraft(''); return; }
    onAdd(name);
    setDraft('');
  };
  return (
    <input
      className={styles.pocSearchInput}
      style={{ maxWidth: 160 }}
      placeholder="Add collection…"
      value={draft}
      maxLength={60}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
    />
  );
}
