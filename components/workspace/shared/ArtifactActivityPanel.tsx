// components/workspace/shared/ArtifactActivityPanel.tsx
// ═══════════════════════════════════════════════════════════════════
// Artifact Activity — the inherent audit trail of a single artifact,
// surfaced as a property of the item in the Project & Files Overview rail.
//
// Entangled with the Share modal's Activity tab: same backend
// (/api/projects/activity?fileId), same event vocabulary, same Feed +
// Contributors split. Whatever the Share modal shows for an item, this shows
// too — they read one source of truth.
//
// Read-only: actor identity is resolved against the Clerk member list; rows
// older than the cached window simply read "Someone".
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useState } from 'react';
import { useOrganization } from '@clerk/nextjs';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { FileTypeIcon } from '@/components/workspace/tabs/projects/FileTypeIcon';
import styles from './ShareResourceModal.module.css';

interface ActivityEvent {
  id: string;
  actor_id: string | null;
  action: string;
  details: Record<string, any> | null;
  created_at: string;
}
type Member = { userId: string; name: string; email: string };

function roleLabel(raw: string | null | undefined): string {
  const s = (raw ?? '').replace(/^org:/, '').toLowerCase();
  const known = ['owner', 'admin', 'editor', 'viewer', 'guest'];
  const norm = known.includes(s) ? s : (s === 'admin' ? 'admin' : 'editor');
  return norm.charAt(0).toUpperCase() + norm.slice(1);
}

function formatStamp(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export default function ArtifactActivityPanel({
  fileId, fileType, name,
}: {
  fileId: string;
  fileType: string;
  name: string;
}) {
  const { organization } = useOrganization();
  const [subTab, setSubTab] = useState<'feed' | 'contributors'>('feed');
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [folders, setFolders] = useState<Record<string, string>>({});
  const [members, setMembers] = useState<Member[]>([]);

  // Audit trail — the same endpoint the Share modal reads.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/projects/activity?fileId=${encodeURIComponent(fileId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d) return;
        setEvents(Array.isArray(d.events) ? d.events : []);
        setFolders(d.folders && typeof d.folders === 'object' ? d.folders : {});
      })
      .catch(() => { /* feed stays empty; non-fatal */ });
    return () => { cancelled = true; };
  }, [fileId]);

  // Clerk members resolve actor ids → names/emails.
  useEffect(() => {
    if (!organization) return;
    let cancelled = false;
    organization.getMemberships({ pageSize: 100 } as any)
      .then((res: any) => {
        if (cancelled) return;
        const list: Member[] = (res?.data ?? []).map((m: any) => {
          const pud = m.publicUserData ?? {};
          const nm = [pud.firstName, pud.lastName].filter(Boolean).join(' ').trim() || pud.identifier || 'Member';
          return { userId: pud.userId ?? m.id, name: nm, email: pud.identifier ?? '' };
        });
        setMembers(list);
      })
      .catch(() => { /* names fall back to "Someone"; non-fatal */ });
    return () => { cancelled = true; };
  }, [organization]);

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

  return (
    <div className={styles.access}>
      <div className={styles.subTabs}>
        {([['feed', 'Feed'], ['contributors', 'Contributors']] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`${styles.subTab} ${subTab === id ? styles.subTabActive : ''}`}
            onClick={() => setSubTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'feed' ? (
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
  );
}
