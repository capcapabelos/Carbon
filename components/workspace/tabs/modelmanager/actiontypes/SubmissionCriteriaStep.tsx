// ═══════════════════════════════════════════════════════════════════
// SubmissionCriteriaStep.tsx
// Pick who can execute the action: Organization (everyone), Roles
// (a subset by workspace role), or Users (specific members).
// Bound to the workspace paradigm:
//   - Organization → current workspace (Clerk org)
//   - Roles        → workspace_members.role enum
//   - Users        → organization.getMemberships() (Clerk)
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect } from 'react';
import { useOrganization } from '@clerk/nextjs';
import wz from '../modelmanager.module.css';
import s from './actionwizard.module.css';
import type { ActionTypeStep1Value } from './ActionTypeStep';

// ============================================================================
// TYPES
// ============================================================================

export type SubmissionMode = 'organization' | 'roles' | 'users';

export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'viewer' | 'guest';
/** Subset of workspace roles with write permission — only these can submit actions. */
export type SubmittableRole = 'owner' | 'admin' | 'editor';

export interface SubmissionCriteria {
  mode: SubmissionMode;
  roles: SubmittableRole[];
  userIds: string[];
}

interface RoleDef {
  id: SubmittableRole;
  label: string;
  description: string;
  badgeBg: string;
  badgeColor: string;
}

const ROLES: RoleDef[] = [
  { id: 'owner',  label: 'Owner',  description: 'Full control; can manage members and billing.', badgeBg: 'rgba(128, 92, 227, 0.12)', badgeColor: '#6A46C7' },
  { id: 'admin',  label: 'Admin',  description: 'Manage the workspace and all resources.',        badgeBg: 'rgba(45, 114, 210, 0.12)', badgeColor: '#2d72d2' },
  { id: 'editor', label: 'Editor', description: 'Create and edit ontology resources.',            badgeBg: 'rgba(26, 127, 55, 0.12)',  badgeColor: '#1A7F37' },
];

interface Member {
  id: string;
  userId: string;
  name: string;
  email: string;
  imageUrl: string | null;
  role: string;
}

// ============================================================================
// COMPONENT
// ============================================================================

interface Props {
  step1: ActionTypeStep1Value;
  value: SubmissionCriteria;
  onChange: (v: SubmissionCriteria) => void;
}

export default function SubmissionCriteriaStep({ step1, value, onChange }: Props) {
  const isDelete = step1.kind === 'object' && step1.objectOperation === 'delete';
  const stepNumber = isDelete ? 3 : 4;

  const { organization, isLoaded } = useOrganization();

  // ── Members (only loaded when 'users' mode is selected) ──
  const [members, setMembers] = useState<Member[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);

  useEffect(() => {
    if (value.mode !== 'users' || !organization) return;
    let cancelled = false;
    setMembersLoading(true);
    setMembersError(null);
    organization.getMemberships({ pageSize: 100 } as any)
      .then((res: any) => {
        if (cancelled) return;
        const list: Member[] = (res.data || []).map((m: any) => {
          const u = m.publicUserData || {};
          const first = u.firstName || '';
          const last = u.lastName || '';
          const full = `${first} ${last}`.trim();
          return {
            id: m.id,
            userId: u.userId || m.id,
            name: full || u.identifier || 'Unknown',
            email: u.identifier || '',
            imageUrl: u.imageUrl || null,
            role: (m.role || '').replace(/^org:/, ''),
          };
        });
        setMembers(list);
      })
      .catch((err: any) => { if (!cancelled) setMembersError(err?.message || 'Failed to load members'); })
      .finally(() => { if (!cancelled) setMembersLoading(false); });
    return () => { cancelled = true; };
  }, [value.mode, organization]);

  // ── Mutators ──
  const setMode = (mode: SubmissionMode) => {
    onChange({ ...value, mode });
  };

  const toggleRole = (role: SubmittableRole) => {
    const has = value.roles.includes(role);
    onChange({ ...value, roles: has ? value.roles.filter(r => r !== role) : [...value.roles, role] });
  };

  const toggleUser = (userId: string) => {
    const has = value.userIds.includes(userId);
    onChange({ ...value, userIds: has ? value.userIds.filter(u => u !== userId) : [...value.userIds, userId] });
  };

  // ────────────────────────────────────────────────────────────────────
  // Render
  // ────────────────────────────────────────────────────────────────────

  return (
    <div>
      <div className={wz.wizStepLabel}>STEP {stepNumber}</div>
      <h2 className={wz.wizStepTitle}>Configure who can execute this action type</h2>
      <p className={wz.wizStepDesc}>Choose who can submit this action type</p>

      {/* Mode radio cards */}
      <div className={s.modeCards}>
        <ModeCard
          selected={value.mode === 'organization'}
          label="Organization"
          icon={<OrgIcon />}
          onClick={() => setMode('organization')}
        />
        <ModeCard
          selected={value.mode === 'roles'}
          label="Roles"
          icon={<RolesIcon />}
          onClick={() => setMode('roles')}
        />
        <ModeCard
          selected={value.mode === 'users'}
          label="Users"
          icon={<UserIcon />}
          onClick={() => setMode('users')}
        />
      </div>

      {/* Organization panel */}
      {value.mode === 'organization' && (
        <div className={s.criteriaPanel}>
          <span className={s.criteriaPanelText}>Everyone in this organization can submit</span>
          <div className={s.orgPill}>
            <OrgIcon size={14} color="#2d72d2" />
            <span>{isLoaded ? (organization?.name || 'No workspace') : 'Loading…'}</span>
          </div>
        </div>
      )}

      {/* Roles panel */}
      {value.mode === 'roles' && (
        <div className={s.rolesList}>
          {ROLES.map(r => {
            const checked = value.roles.includes(r.id);
            return (
              <div key={r.id} className={[s.roleRow, checked ? s.roleRowSelected : ''].join(' ')} onClick={() => toggleRole(r.id)}>
                <span className={[s.checkboxBox, checked ? s.checkboxChecked : ''].join(' ')}>
                  {checked && (
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>
                  )}
                </span>
                <span className={s.roleBadge} style={{ background: r.badgeBg, color: r.badgeColor }}>{r.label}</span>
                <span className={s.roleDesc}>{r.description}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Users panel */}
      {value.mode === 'users' && (
        <div className={s.usersList}>
          {!organization && isLoaded && (
            <div className={s.criteriaEmpty}>Join a workspace to list members.</div>
          )}
          {membersLoading && <div className={s.criteriaEmpty}>Loading members…</div>}
          {membersError && <div className={s.criteriaEmpty}>{membersError}</div>}
          {!membersLoading && !membersError && members.map(m => {
            const checked = value.userIds.includes(m.userId);
            return (
              <div key={m.id} className={[s.userRow, checked ? s.userRowSelected : ''].join(' ')} onClick={() => toggleUser(m.userId)}>
                <span className={[s.checkboxBox, checked ? s.checkboxChecked : ''].join(' ')}>
                  {checked && (
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>
                  )}
                </span>
                {m.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={m.imageUrl} alt={m.name} className={s.userAvatar} />
                ) : (
                  <div className={s.userAvatarFallback}>{initialsOf(m.name)}</div>
                )}
                <div className={s.userInfo}>
                  <span className={s.userName}>{m.name}</span>
                  <span className={s.userEmail}>{m.email}</span>
                </div>
                {m.role && <span className={s.userRoleBadge}>{m.role}</span>}
              </div>
            );
          })}
          {!membersLoading && !membersError && organization && members.length === 0 && (
            <div className={s.criteriaEmpty}>No members found.</div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Mode card
// ============================================================================

function ModeCard({
  selected, label, icon, onClick,
}: { selected: boolean; label: string; icon: React.ReactNode; onClick: () => void }) {
  return (
    <div className={[s.modeCard, selected ? s.modeCardSelected : ''].join(' ')} onClick={onClick}>
      <span className={[s.cardRadio, selected ? s.cardRadioSelected : ''].join(' ')} />
      <span className={s.modeCardIcon}>{icon}</span>
      <span className={s.modeCardLabel}>{label}</span>
    </div>
  );
}

// ============================================================================
// Icons
// ============================================================================

function OrgIcon({ size = 18, color }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color || 'currentColor'} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 21h18" /><path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" />
      <path d="M9 9h.01" /><path d="M15 9h.01" /><path d="M9 13h.01" /><path d="M15 13h.01" /><path d="M9 17h6" />
    </svg>
  );
}

function RolesIcon({ size = 18, color }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color || 'currentColor'} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function UserIcon({ size = 18, color }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color || 'currentColor'} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function initialsOf(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase() || '').join('') || '?';
}
