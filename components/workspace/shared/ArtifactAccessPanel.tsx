// components/workspace/shared/ArtifactAccessPanel.tsx
// ═══════════════════════════════════════════════════════════════════
// Artifact Access — the inherent access surface of a single artifact,
// fostering traceability + auditability within the org and project.
//
// It mirrors the Share modal's Access tab (same backend: per-file grants
// at /api/projects/access, the org from Clerk, workspace groups), but
// surfaced as a property of the item in the Project & Files Overview rail.
//
// Type-aware, "con cabeza":
//   · Settings — never shown here (managed from the Share modal).
//   · Check access — only for file-backed artifacts. Ontology resources
//     (object types, objects, link types, action types, shared properties)
//     are definition-scoped, not row-access-scoped, so they show Requirements
//     only and read "Viewer permissions" / "view the definition" instead of
//     "Roles" / "access this file". (Note: 'link' is the external-URL bookmark
//     type, NOT ontology — that's 'link_type'.)
//
// Editing (grant/revoke roles & principals) is delegated to the Share modal
// via `onManageRoles`, keeping this panel a read/audit view with no
// duplicated mutation surface.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useState } from 'react';
import { useOrganization } from '@clerk/nextjs';
import { toast } from 'sonner';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './ShareResourceModal.module.css';

type Grant = {
  id: string;
  principal_type: 'role' | 'user' | 'group';
  principal_id: string;
  principal_name: string | null;
  role: string;
};
type Member = { id: string; userId: string; name: string; email: string; role: string };
type WsGroup = { id: string; name: string; memberIds: string[] };
type AccessSubTab = 'requirements' | 'check';

// Ontology resources are definition-scoped: they have no per-row access and
// therefore no "Check access" evaluation.
const ONTOLOGY_TYPES = new Set([
  'object_type', 'object', 'link_type', 'action_type', 'shared_property',
]);

const ROLE_LEVEL: Record<string, number> = { owner: 4, admin: 3, editor: 2, viewer: 1, guest: 0 };
function roleLevel(raw: string | null | undefined): number {
  return ROLE_LEVEL[(raw ?? '').replace(/^org:/, '').toLowerCase()] ?? 0;
}
function roleLabel(raw: string | null | undefined): string {
  const s = (raw ?? '').replace(/^org:/, '').toLowerCase();
  const known = ['owner', 'admin', 'editor', 'viewer', 'guest'];
  const norm = known.includes(s) ? s : (s === 'admin' ? 'admin' : 'editor');
  return norm.charAt(0).toUpperCase() + norm.slice(1);
}

export default function ArtifactAccessPanel({
  fileId, fileType, onManageRoles,
}: {
  fileId: string;
  fileType: string;
  /** Opens the full Share modal (Access tab) for editing grants. */
  onManageRoles?: () => void;
}) {
  const { organization, membership } = useOrganization();
  const orgName = organization?.name ?? 'Workspace';
  const myRole = roleLabel(membership?.role);
  const isOntology = ONTOLOGY_TYPES.has(fileType);

  const [subTab, setSubTab] = useState<AccessSubTab>('requirements');
  const [grants, setGrants] = useState<Grant[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [wsGroups, setWsGroups] = useState<WsGroup[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState('');

  // Per-artifact grants — the same store the Share modal reads, so the access
  // shown here is always consistent with what's granted elsewhere.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/projects/access?fileId=${encodeURIComponent(fileId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d) setGrants(Array.isArray(d.grants) ? d.grants : []); })
      .catch(() => { /* non-fatal */ });
    return () => { cancelled = true; };
  }, [fileId]);

  // Members + workspace groups feed the Check-access evaluation — only needed
  // for file-backed artifacts (ontology resources have no Check access).
  useEffect(() => {
    if (isOntology) return;
    let cancelled = false;
    if (organization) {
      organization.getMemberships({ pageSize: 100 } as any)
        .then((res: any) => {
          if (cancelled) return;
          const list: Member[] = (res?.data ?? []).map((m: any) => {
            const pud = m.publicUserData ?? {};
            const name = [pud.firstName, pud.lastName].filter(Boolean).join(' ').trim() || pud.identifier || 'Member';
            return { id: m.id, userId: pud.userId ?? m.id, name, email: pud.identifier ?? '', role: m.role };
          });
          list.sort((a, b) => a.name.localeCompare(b.name));
          setMembers(list);
        })
        .catch(() => { /* dropdown stays empty; non-fatal */ });
    }
    fetch('/api/organization/groups', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d) return;
        setWsGroups((d.groups ?? []).map((g: any) => ({ id: g.id, name: g.name, memberIds: (g.members ?? []).map((m: any) => m.userId) })));
      })
      .catch(() => { /* groups stay empty; non-fatal */ });
    return () => { cancelled = true; };
  }, [organization, isOntology]);

  const roleGrants = grants.filter((g) => g.principal_type === 'role');
  const principalGrants = grants.filter((g) => g.principal_type === 'user' || g.principal_type === 'group');

  return (
    <div className={styles.access}>
      <div className={styles.subTabs}>
        <button
          type="button"
          className={`${styles.subTab} ${subTab === 'requirements' ? styles.subTabActive : ''}`}
          onClick={() => setSubTab('requirements')}
        >
          Requirements
        </button>
        {!isOntology && (
          <button
            type="button"
            className={`${styles.subTab} ${subTab === 'check' ? styles.subTabActive : ''}`}
            onClick={() => setSubTab('check')}
          >
            Check access
          </button>
        )}
      </div>

      {subTab === 'requirements' || isOntology ? (
        <div className={styles.requirements}>
          <p className={styles.reqIntro}>
            {isOntology
              ? <>A user must meet <strong>all</strong> of the following requirements to view the definition of this resource.</>
              : <>Users must meet <strong>all</strong> of the following requirements to access this file.</>}
          </p>

          <ReqCard
            title={isOntology ? 'Viewer permissions' : 'Roles'}
            info
            action={onManageRoles ? <button className={styles.linkAction} onClick={onManageRoles}>Manage ›</button> : undefined}
          >
            <div className={styles.reqRow}>Your role: <span className={styles.roleStrong}>{myRole}</span></div>
            {roleGrants.length > 0 && (
              <div className={styles.reqRow}>Granted: <span className={styles.roleStrong}>{roleGrants.map((g) => roleLabel(g.role)).join(', ')}</span></div>
            )}
            {principalGrants.length > 0 && (
              <div className={styles.reqRow}>
                Users &amp; groups:{' '}
                <span className={styles.roleStrong}>
                  {principalGrants.map((g) => `${g.principal_name || g.principal_id} (${roleLabel(g.role)})`).join(', ')}
                </span>
              </div>
            )}
            <div className={styles.reqRowMuted}><InfoDot /> Showing roles granted directly on this {isOntology ? 'resource' : 'file'}.</div>
          </ReqCard>

          <AndSep />

          <ReqCard title="Organizations · Any of" info>
            <div className={styles.orgRow}>
              {renderIconByName('office', 15, '#2d72d2')}
              <span>{orgName}</span>
            </div>
          </ReqCard>

          <AndSep />

          <ReqCard
            title={isOntology ? 'Markings' : 'File markings'}
            info
            action={<button className={styles.linkAction} onClick={() => toast('Markings are coming soon')}>Add ›</button>}
          >
            <div className={styles.reqRowMuted}>None</div>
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
                {wsGroups.map((g) => <option key={g.id} value={`group:${g.id}`}>{g.name}</option>)}
              </optgroup>
            )}
            <optgroup label="Users">
              {members.map((m) => <option key={m.id} value={`user:${m.userId}`}>{m.name}</option>)}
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
            if (!selId) return emptyHint;

            // Owner/admin always pass; otherwise the workspace role must clear
            // the lowest granted role. Only role-type grants set the generic
            // bar — principal grants are direct access, evaluated separately.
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
                      <span className={hasAccess ? styles.checkBadgeOk : styles.checkBadgeNo}>{hasAccess ? 'Has access' : 'No access'}</span>
                    </div>
                  </div>
                  <ul className={styles.checkList}>
                    <li className={styles.checkItem}>
                      <CheckDot ok={meetsRoles} bad={!meetsRoles && !directGrant} /> Roles ·{' '}
                      <span className={styles.roleStrong}>
                        {total === 0 ? 'No members in this group' : `${passing.length} of ${total} member${total === 1 ? '' : 's'} meet the requirement`}
                      </span>
                      {!hasAccess && total > 0 && lowestGranted && (
                        <span className={styles.checkHint}>— requires {roleLabel(lowestGranted)} or higher</span>
                      )}
                    </li>
                    {directGrant && (
                      <li className={styles.checkItem}><CheckDot ok /> Granted · <span className={styles.roleStrong}>{roleLabel(directGrant.role)}</span> on this file</li>
                    )}
                    <li className={styles.checkItem}><CheckDot ok /> Organization · {orgName}</li>
                  </ul>
                </div>
              );
            }

            const sel = members.find((m) => m.userId === selId);
            if (!sel) return emptyHint;
            const meetsRoles = userMeetsRoles(sel.role);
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
                    <span className={hasAccess ? styles.checkBadgeOk : styles.checkBadgeNo}>{hasAccess ? 'Has access' : 'No access'}</span>
                  </div>
                </div>
                <ul className={styles.checkList}>
                  <li className={styles.checkItem}>
                    <CheckDot ok={meetsRoles} bad={!hasAccess} /> Role · <span className={styles.roleStrong}>{roleLabel(sel.role)}</span>
                    {!hasAccess && lowestGranted && <span className={styles.checkHint}>— requires {roleLabel(lowestGranted)} or higher</span>}
                  </li>
                  {directGrant && (
                    <li className={styles.checkItem}><CheckDot ok /> Granted · <span className={styles.roleStrong}>{roleLabel(directGrant.role)}</span> on this file</li>
                  )}
                  {!directGrant && groupGrant && (
                    <li className={styles.checkItem}><CheckDot ok /> Granted · <span className={styles.roleStrong}>{roleLabel(groupGrant.role)}</span> via {groupGrant.principal_name || 'a group'}</li>
                  )}
                  <li className={styles.checkItem}><CheckDot ok /> Organization · {orgName}</li>
                </ul>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}

function ReqCard({ title, info, action, children }: { title: string; info?: boolean; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={styles.reqCard}>
      <div className={styles.reqCardHead}>
        <span className={styles.reqCardTitle}>{title}{info && <InfoDot />}</span>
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
