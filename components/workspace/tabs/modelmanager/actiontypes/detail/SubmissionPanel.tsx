// ═══════════════════════════════════════════════════════════════════
// SubmissionPanel.tsx
//
// Fase 4.7 — Panel del tab "Submission" en ActionTypeDetailView.
//
// Tres secciones compuestas con la DNA visual del wizard y el resto
// de panels del detail view:
//
//   1. "Policy"          — resumen current + inline edit (owner/admin)
//   2. "Permission preview" — eval cliente en vivo sobre cada miembro
//   3. "Advanced"        — conditions / requireApproval (stub Fase 4.5+)
//
// El editor hereda del lenguaje visual de SubmissionCriteriaStep
// (actionwizard.module.css) para que el usuario lo reconozca
// inmediatamente — misma jerarquía, misma paleta, mismas primitives.
//
// Todas las evaluaciones del Preview son CLIENT-SIDE (mirror de la
// SQL function), usadas SOLO para UI. El gate real vive en el wrapper
// executor + SQL function (Fase 4.5). Este panel es un mapa de la
// policy, no un reemplazo del enforcement.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useOrganization, useUser } from '@clerk/nextjs';
import s from '../actionwizard.module.css';
import { renderIconByName } from '../../objecttype/IconColorPicker';
import DenialBadge from './DenialBadge';

// ────────────────────────────────────────────────────────────────────
// TYPES
// ────────────────────────────────────────────────────────────────────

type SubmissionMode = 'organization' | 'roles' | 'users';
type SubmittableRole = 'owner' | 'admin' | 'editor';
type WorkspaceRole   = 'owner' | 'admin' | 'editor' | 'viewer' | 'guest';

interface SubmissionConfig {
  mode:            SubmissionMode;
  roles:           SubmittableRole[];
  userIds:         string[];
  conditions?:     any[];
  requireApproval?: boolean;
}

interface Member {
  id:       string;
  userId:   string;
  name:     string;
  email:    string;
  imageUrl: string | null;
  role:     WorkspaceRole;
}

interface Props {
  actionTypeId: string;
  actionTypeName: string;
  /** Submission del server (source of truth). */
  initialSubmission: SubmissionConfig;
  /** Callback tras guardar cambios (refresca detail view). */
  onSaved?: (next: SubmissionConfig) => void;
}

// ────────────────────────────────────────────────────────────────────
// ROLE METADATA (espejo de SubmissionCriteriaStep)
// ────────────────────────────────────────────────────────────────────

const ROLES: ReadonlyArray<{
  id: SubmittableRole;
  label: string;
  description: string;
  badgeBg: string;
  badgeColor: string;
}> = [
  { id: 'owner',  label: 'Owner',  description: 'Full control; manages members and billing.', badgeBg: 'rgba(128, 92, 227, 0.12)', badgeColor: '#6A46C7' },
  { id: 'admin',  label: 'Admin',  description: 'Manage the workspace and all resources.',    badgeBg: 'rgba(45, 114, 210, 0.12)', badgeColor: '#2d72d2' },
  { id: 'editor', label: 'Editor', description: 'Create and edit ontology resources.',        badgeBg: 'rgba(26, 127, 55, 0.12)',  badgeColor: '#1A7F37' },
];

// ────────────────────────────────────────────────────────────────────
// CLIENT-SIDE EVAL (mirror de can_execute_action_type SQL function)
// ────────────────────────────────────────────────────────────────────

function evaluateLocal(
  submission: SubmissionConfig,
  member: Pick<Member, 'userId' | 'role'>,
): { allowed: boolean; reason: string } {
  if (!submission || typeof submission !== 'object') {
    return member.role === 'owner' || member.role === 'admin'
      ? { allowed: true,  reason: 'ADMIN_BYPASS' }
      : { allowed: false, reason: 'NO_SUBMISSION_CONFIG' };
  }
  if (member.role === 'owner' || member.role === 'admin') {
    return { allowed: true, reason: 'ADMIN_BYPASS' };
  }
  switch (submission.mode) {
    case 'organization':
      return { allowed: true, reason: 'ORGANIZATION_MEMBER' };
    case 'roles':
      return (submission.roles ?? []).includes(member.role as SubmittableRole)
        ? { allowed: true,  reason: 'ROLE_MATCH' }
        : { allowed: false, reason: 'ROLE_MISMATCH' };
    case 'users':
      return (submission.userIds ?? []).includes(member.userId)
        ? { allowed: true,  reason: 'USER_LISTED' }
        : { allowed: false, reason: 'USER_NOT_LISTED' };
    default:
      return { allowed: false, reason: 'UNKNOWN_MODE' };
  }
}

// ────────────────────────────────────────────────────────────────────
// COMPONENT
// ────────────────────────────────────────────────────────────────────

export default function SubmissionPanel({
  actionTypeId,
  actionTypeName,
  initialSubmission,
  onSaved,
}: Props) {
  // Derivamos role + userId del Clerk membership activo — el detail view
  // corre siempre en un workspace válido (sino no habría llegado aquí).
  const { user } = useUser();
  const { organization, membership } = useOrganization();

  const currentUserId = user?.id ?? '';
  const currentUserRole: WorkspaceRole = useMemo(() => {
    const raw = (membership?.role ?? '').replace(/^org:/, '').toLowerCase();
    if (raw === 'owner' || raw === 'admin' || raw === 'editor' || raw === 'viewer' || raw === 'guest') {
      return raw;
    }
    // Clerk org roles default map: admin | basic_member
    return raw === 'admin' ? 'admin' : 'editor';
  }, [membership]);

  const canEdit = currentUserRole === 'owner' || currentUserRole === 'admin';

  const [current, setCurrent] = useState<SubmissionConfig>(normalize(initialSubmission));
  const [draft,   setDraft]   = useState<SubmissionConfig>(current);
  const [editing, setEditing] = useState(false);
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState<string | null>(null);

  useEffect(() => { setCurrent(normalize(initialSubmission)); }, [initialSubmission]);

  // ── Member list (Clerk) — organization ya venía del hook arriba ──
  const [members, setMembers] = useState<Member[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);

  useEffect(() => {
    if (!organization) return;
    let cancelled = false;
    setMembersLoading(true);
    organization.getMemberships({ pageSize: 100 } as any)
      .then((res: any) => {
        if (cancelled) return;
        const list: Member[] = (res.data || []).map((m: any) => {
          const u = m.publicUserData || {};
          const first = u.firstName || '';
          const last = u.lastName || '';
          const full = `${first} ${last}`.trim();
          const rawRole = (m.role || '').replace(/^org:/, '').toLowerCase();
          const role: WorkspaceRole = (rawRole === 'admin' || rawRole === 'owner')
            ? rawRole as WorkspaceRole
            : 'editor';
          return {
            id:       m.id,
            userId:   u.userId || m.id,
            name:     full || u.identifier || 'Unknown',
            email:    u.identifier || '',
            imageUrl: u.imageUrl || null,
            role,
          };
        });
        setMembers(list);
      })
      .catch(() => { /* quiet — preview no es crítico */ })
      .finally(() => { if (!cancelled) setMembersLoading(false); });
    return () => { cancelled = true; };
  }, [organization]);

  // ── Save ────────────────────────────────────────────────────────
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/actiontypes', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: actionTypeId, submission: draft }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      }
      setCurrent(draft);
      setEditing(false);
      onSaved?.(draft);
    } catch (err: any) {
      setError(err?.message || 'Failed to save submission config.');
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    setDraft(current);
    setEditing(false);
    setError(null);
  };

  const beginEdit = () => {
    setDraft(current);
    setEditing(true);
    setError(null);
  };

  // Preview usa draft cuando edita, current cuando no.
  const activeConfig = editing ? draft : current;

  // ────────────────────────────────────────────────────────────────
  // RENDER
  // ────────────────────────────────────────────────────────────────

  return (
    <div style={styles.wrap}>
      {/* ═══════ Section 1: Policy ═══════ */}
      <section style={styles.section}>
        <header style={styles.sectionHeader}>
          <div style={styles.sectionTitle}>
            {renderIconByName('shield', 14, '#2d72d2')}
            <span>Submission policy</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ModeTag mode={activeConfig.mode} effective={effectiveSummary(activeConfig)} />
            {canEdit && !editing && (
              <button style={styles.btnGhost} onClick={beginEdit}>
                {renderIconByName('edit', 12, 'currentColor')}
                <span>Edit</span>
              </button>
            )}
          </div>
        </header>

        <div style={styles.sectionBody}>
          {!canEdit && (
            <div style={styles.readonlyNote}>
              {renderIconByName('lock', 12, '#8b949e')}
              <span>Only workspace owners/admins can change submission policy.</span>
            </div>
          )}

          {editing ? (
            <SubmissionEditor
              value={draft}
              onChange={setDraft}
              members={members}
            />
          ) : (
            <SubmissionReadView
              config={current}
              members={members}
            />
          )}

          {error && (
            <div style={styles.errorBanner}>
              {renderIconByName('warning-sign', 12, '#a3282b')}
              <span>{error}</span>
            </div>
          )}

          {editing && (
            <div style={styles.footerRow}>
              <button
                style={{ ...styles.btnGhost, marginRight: 'auto' }}
                onClick={cancel}
                disabled={saving}
              >
                Discard
              </button>
              <button
                style={{ ...styles.btnPrimary, opacity: saving ? 0.6 : 1 }}
                onClick={save}
                disabled={saving}
              >
                {saving ? 'Saving…' : 'Save policy'}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* ═══════ Section 2: Permission preview ═══════ */}
      <section style={styles.section}>
        <header style={styles.sectionHeader}>
          <div style={styles.sectionTitle}>
            {renderIconByName('eye-open', 14, '#2d72d2')}
            <span>Permission preview</span>
          </div>
          <PreviewCoverageChip members={members} config={activeConfig} />
        </header>

        <div style={{ padding: 0 }}>
          {membersLoading ? (
            <div style={styles.emptyBody}>Loading members…</div>
          ) : members.length === 0 ? (
            <div style={styles.emptyBody}>No workspace members found.</div>
          ) : (
            <ul style={styles.memberList}>
              {members.map(m => {
                const evalResult = evaluateLocal(activeConfig, m);
                const isSelf = m.userId === currentUserId;
                return (
                  <li key={m.id} style={styles.memberRow}>
                    {m.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.imageUrl} alt={m.name} style={styles.avatar} />
                    ) : (
                      <div style={styles.avatarFallback}>{initialsOf(m.name)}</div>
                    )}
                    <div style={styles.memberInfo}>
                      <span style={styles.memberName}>
                        {m.name}
                        {isSelf && <span style={styles.youPill}>you</span>}
                      </span>
                      <span style={styles.memberMeta}>
                        <span>{m.email || '—'}</span>
                        <span style={styles.memberMetaDot}>·</span>
                        <span style={styles.memberRole}>{m.role}</span>
                      </span>
                    </div>
                    <div>
                      {evalResult.allowed ? (
                        <AllowedChip reason={evalResult.reason} />
                      ) : (
                        <DenialBadge reason={evalResult.reason} size="sm" />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* ═══════ Section 3: Advanced (stub) ═══════ */}
      <section style={styles.section}>
        <header style={styles.sectionHeader}>
          <div style={styles.sectionTitle}>
            {renderIconByName('cog', 14, '#8b949e')}
            <span>Advanced</span>
          </div>
        </header>
        <div style={styles.sectionBody}>
          <div style={styles.advRow}>
            <span style={styles.advLabel}>Conditions</span>
            <span style={styles.advValue}>
              {(current.conditions ?? []).length === 0
                ? <span style={styles.advMuted}>None (policy uses mode/roles/users only).</span>
                : <span style={styles.advChip}>
                    {(current.conditions ?? []).length} condition{(current.conditions ?? []).length > 1 ? 's' : ''}
                    <span style={styles.advFuture}>runtime eval available in upcoming phase</span>
                  </span>}
            </span>
          </div>
          <div style={styles.advRow}>
            <span style={styles.advLabel}>Require approval</span>
            <span style={styles.advValue}>
              {current.requireApproval
                ? <span style={styles.advChip}>Enabled <span style={styles.advFuture}>approval flows arriving later</span></span>
                : <span style={styles.advMuted}>Off</span>}
            </span>
          </div>
          <div style={styles.advRow}>
            <span style={styles.advLabel}>Action type</span>
            <span style={styles.advValue}>
              <span style={styles.advMono}>{actionTypeName}</span>
              <span style={styles.advMutedInline}>{actionTypeId}</span>
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// EDITOR (reusa DNA del wizard)
// ────────────────────────────────────────────────────────────────────

function SubmissionEditor({
  value, onChange, members,
}: { value: SubmissionConfig; onChange: (v: SubmissionConfig) => void; members: Member[] }) {
  const setMode = (mode: SubmissionMode) => onChange({ ...value, mode });
  const toggleRole = (r: SubmittableRole) => {
    const has = value.roles.includes(r);
    onChange({ ...value, roles: has ? value.roles.filter(x => x !== r) : [...value.roles, r] });
  };
  const toggleUser = (uid: string) => {
    const has = value.userIds.includes(uid);
    onChange({ ...value, userIds: has ? value.userIds.filter(x => x !== uid) : [...value.userIds, uid] });
  };

  return (
    <div>
      <div className={s.modeCards}>
        <ModeCard selected={value.mode === 'organization'} label="Organization" icon={<OrgIcon />}   onClick={() => setMode('organization')} />
        <ModeCard selected={value.mode === 'roles'}        label="Roles"        icon={<RolesIcon />} onClick={() => setMode('roles')} />
        <ModeCard selected={value.mode === 'users'}        label="Users"        icon={<UserIcon />}  onClick={() => setMode('users')} />
      </div>

      {value.mode === 'organization' && (
        <div style={styles.infoLine}>
          {renderIconByName('info-sign', 12, '#2d72d2')}
          <span>Every workspace member can execute this action type. Admins always pass.</span>
        </div>
      )}

      {value.mode === 'roles' && (
        <div className={s.rolesList}>
          {ROLES.map(r => {
            const checked = value.roles.includes(r.id);
            return (
              <div
                key={r.id}
                className={[s.roleRow, checked ? s.roleRowSelected : ''].join(' ')}
                onClick={() => toggleRole(r.id)}
              >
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

      {value.mode === 'users' && (
        <div className={s.usersList}>
          {members.length === 0 && (
            <div className={s.criteriaEmpty}>No members available.</div>
          )}
          {members.map(m => {
            const checked = value.userIds.includes(m.userId);
            return (
              <div
                key={m.id}
                className={[s.userRow, checked ? s.userRowSelected : ''].join(' ')}
                onClick={() => toggleUser(m.userId)}
              >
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
        </div>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// READ VIEW (resume compact de la policy activa)
// ────────────────────────────────────────────────────────────────────

function SubmissionReadView({ config, members }: { config: SubmissionConfig; members: Member[] }) {
  const listedUsers = members.filter(m => config.userIds.includes(m.userId));

  return (
    <div style={styles.readGrid}>
      <div style={styles.readRow}>
        <span style={styles.readLabel}>Mode</span>
        <span style={styles.readValue}>
          <ModeTag mode={config.mode} effective={effectiveSummary(config)} />
        </span>
      </div>
      {config.mode === 'roles' && (
        <div style={styles.readRow}>
          <span style={styles.readLabel}>Allowed roles</span>
          <span style={styles.readValue}>
            {config.roles.length === 0 ? (
              <span style={styles.readMuted}>None — only admins/owners can execute.</span>
            ) : (
              <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                {config.roles.map(r => {
                  const def = ROLES.find(x => x.id === r);
                  return (
                    <span key={r} style={{
                      ...styles.rolePill,
                      background: def?.badgeBg,
                      color:      def?.badgeColor,
                    }}>{def?.label ?? r}</span>
                  );
                })}
              </span>
            )}
          </span>
        </div>
      )}
      {config.mode === 'users' && (
        <div style={styles.readRow}>
          <span style={styles.readLabel}>Allowed users</span>
          <span style={styles.readValue}>
            {config.userIds.length === 0 ? (
              <span style={styles.readMuted}>None — only admins/owners can execute.</span>
            ) : listedUsers.length > 0 ? (
              <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                {listedUsers.map(m => (
                  <span key={m.id} style={styles.userPill}>
                    {m.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.imageUrl} alt="" style={styles.userPillAvatar} />
                    ) : (
                      <span style={styles.userPillFallback}>{initialsOf(m.name)}</span>
                    )}
                    <span>{m.name}</span>
                  </span>
                ))}
              </span>
            ) : (
              <span style={styles.readMuted}>{config.userIds.length} user{config.userIds.length > 1 ? 's' : ''} (not in current member list)</span>
            )}
          </span>
        </div>
      )}
      {config.mode === 'organization' && (
        <div style={styles.readRow}>
          <span style={styles.readLabel}>Scope</span>
          <span style={styles.readValue}>
            <span style={styles.readMuted}>All workspace members can execute.</span>
          </span>
        </div>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// MINOR ATOMS
// ────────────────────────────────────────────────────────────────────

function ModeTag({ mode, effective }: { mode: SubmissionMode; effective: string }) {
  const map: Record<SubmissionMode, { bg: string; color: string; border: string; icon: string }> = {
    organization: { bg: 'rgba(45,114,210,0.10)', color: '#2563a8', border: 'rgba(45,114,210,0.24)', icon: 'office' },
    roles:        { bg: 'rgba(106,70,199,0.10)', color: '#5a38b1', border: 'rgba(106,70,199,0.24)', icon: 'people' },
    users:        { bg: 'rgba(26,127,55,0.10)',  color: '#166a2d', border: 'rgba(26,127,55,0.24)',  icon: 'user' },
  };
  const palette = map[mode];
  return (
    <span
      title={effective}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '2px 8px', borderRadius: 10,
        fontSize: 11, fontWeight: 600, letterSpacing: '0.02em',
        background: palette.bg, color: palette.color,
        border: `1px solid ${palette.border}`,
        fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
        textTransform: 'lowercase',
      }}
    >
      {renderIconByName(palette.icon, 9, palette.color)}
      <span>{mode}</span>
    </span>
  );
}

function AllowedChip({ reason }: { reason: string }) {
  const label = reason === 'ADMIN_BYPASS' ? 'admin bypass'
              : reason === 'ROLE_MATCH' ? 'role match'
              : reason === 'USER_LISTED' ? 'listed'
              : reason === 'ORGANIZATION_MEMBER' ? 'member'
              : 'allowed';
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4,
      padding: '1px 6px', borderRadius: 10,
      fontSize: 10, fontWeight: 600, letterSpacing: '0.02em',
      background: 'rgba(26,127,55,0.10)',
      color: '#166a2d',
      border: '1px solid rgba(26,127,55,0.24)',
      fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
      whiteSpace: 'nowrap',
      lineHeight: 1.2,
    }}>
      {renderIconByName('tick-circle', 9, '#166a2d')}
      <span>{label}</span>
    </span>
  );
}

function PreviewCoverageChip({ members, config }: { members: Member[]; config: SubmissionConfig }) {
  if (members.length === 0) return null;
  const allowed = members.filter(m => evaluateLocal(config, m).allowed).length;
  return (
    <span style={{
      fontSize: 11, fontWeight: 600, color: 'var(--ws-text-secondary, #57606a)',
      padding: '2px 8px', borderRadius: 10,
      background: 'var(--ws-bg-hover, rgba(0,0,0,0.06))',
      letterSpacing: '0.02em',
    }}>
      {allowed}/{members.length} can execute
    </span>
  );
}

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

function OrgIcon()   { return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21h18" /><path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" /><path d="M9 9h.01" /><path d="M15 9h.01" /><path d="M9 13h.01" /><path d="M15 13h.01" /><path d="M9 17h6" /></svg>; }
function RolesIcon() { return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>; }
function UserIcon()  { return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>; }

function initialsOf(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase() || '').join('') || '?';
}

function normalize(c: SubmissionConfig | null | undefined): SubmissionConfig {
  const src = (c ?? {}) as SubmissionConfig;
  return {
    mode:            (src.mode ?? 'roles') as SubmissionMode,
    roles:           Array.isArray(src.roles) ? src.roles : [],
    userIds:         Array.isArray(src.userIds) ? src.userIds : [],
    conditions:      Array.isArray(src.conditions) ? src.conditions : [],
    requireApproval: Boolean(src.requireApproval),
  };
}

function effectiveSummary(c: SubmissionConfig): string {
  if (c.mode === 'organization') return 'Any workspace member can execute.';
  if (c.mode === 'roles' && c.roles.length === 0) return 'No roles listed — only admins/owners can execute.';
  if (c.mode === 'roles') return `Roles: ${c.roles.join(', ')}.`;
  if (c.mode === 'users' && c.userIds.length === 0) return 'No users listed — only admins/owners can execute.';
  if (c.mode === 'users') return `${c.userIds.length} user${c.userIds.length > 1 ? 's' : ''} listed.`;
  return '';
}

// ────────────────────────────────────────────────────────────────────
// STYLES (inline tokens alineados con VersionHistoryPanel)
// ────────────────────────────────────────────────────────────────────

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    padding:   '24px 32px 48px',
    maxWidth:  960,
    width:     '100%',
    margin:    '0 auto',
    boxSizing: 'border-box',
    display:   'flex',
    flexDirection: 'column',
    gap:       18,
  },
  section: {
    border:       '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 8,
    overflow:     'hidden',
    background:   'var(--ws-bg-elevated, #fff)',
  },
  sectionHeader: {
    display:        'flex',
    alignItems:     'center',
    justifyContent: 'space-between',
    padding:        '12px 16px',
    background:     'var(--ws-bg, #fafbfc)',
    borderBottom:   '1px solid var(--ws-border, rgba(0,0,0,0.06))',
  },
  sectionTitle: {
    display:    'flex',
    alignItems: 'center',
    gap:        8,
    fontSize:   13,
    fontWeight: 600,
    color:      'var(--ws-text, #24292f)',
  },
  sectionBody: { padding: '18px 20px' },

  btnGhost: {
    display:      'inline-flex',
    alignItems:   'center',
    gap:          5,
    padding:      '5px 10px',
    border:       '1px solid var(--ws-border, rgba(0,0,0,0.10))',
    borderRadius: 5,
    fontSize:     12,
    fontWeight:   500,
    color:        'var(--ws-text-secondary, #57606a)',
    background:   'var(--ws-bg-elevated, #fff)',
    cursor:       'pointer',
  },
  btnPrimary: {
    padding:      '6px 14px',
    border:       'none',
    borderRadius: 5,
    background:   '#2d72d2',
    color:        '#fff',
    fontSize:     12.5,
    fontWeight:   600,
    cursor:       'pointer',
  },

  readGrid:  { display: 'flex', flexDirection: 'column', gap: 2 },
  readRow:   { display: 'flex', alignItems: 'baseline', gap: 16, padding: '7px 0' },
  readLabel: {
    width:      130,
    flexShrink: 0,
    fontSize:   12,
    fontWeight: 500,
    color:      'var(--ws-text-tertiary, #8b949e)',
  },
  readValue: { flex: 1, fontSize: 13, color: 'var(--ws-text, #24292f)' },
  readMuted: { fontStyle: 'italic', color: 'var(--ws-text-quaternary, #b0b8c4)' },

  rolePill: {
    display:      'inline-flex',
    alignItems:   'center',
    padding:      '2px 10px',
    borderRadius: 4,
    fontSize:     11.5,
    fontWeight:   600,
  },
  userPill: {
    display:      'inline-flex',
    alignItems:   'center',
    gap:          6,
    padding:      '3px 10px 3px 3px',
    borderRadius: 20,
    fontSize:     12,
    background:   'var(--ws-bg, #fafbfc)',
    border:       '1px solid var(--ws-border, rgba(0,0,0,0.08))',
    color:        'var(--ws-text, #24292f)',
  },
  userPillAvatar: {
    width:        22,
    height:       22,
    borderRadius: '50%',
    objectFit:    'cover' as const,
  },
  userPillFallback: {
    width:        22,
    height:       22,
    borderRadius: '50%',
    background:   'var(--ws-bg-subtle, #f6f8fa)',
    color:        'var(--ws-text-secondary, #57606a)',
    display:      'flex',
    alignItems:   'center',
    justifyContent: 'center',
    fontSize:     10,
    fontWeight:   600,
  },

  readonlyNote: {
    display:      'inline-flex',
    alignItems:   'center',
    gap:          6,
    padding:      '8px 12px',
    marginBottom: 14,
    background:   'var(--ws-bg, #fafbfc)',
    border:       '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 6,
    fontSize:     12,
    color:        'var(--ws-text-secondary, #57606a)',
  },
  errorBanner: {
    marginTop:    14,
    display:      'inline-flex',
    alignItems:   'center',
    gap:          6,
    padding:      '8px 12px',
    background:   'rgba(205,66,70,0.08)',
    border:       '1px solid rgba(205,66,70,0.20)',
    borderRadius: 6,
    fontSize:     12,
    color:        '#a3282b',
  },
  footerRow: {
    display:     'flex',
    alignItems:  'center',
    gap:         8,
    marginTop:   18,
    paddingTop:  14,
    borderTop:   '1px solid var(--ws-border-subtle, rgba(0,0,0,0.04))',
  },
  infoLine: {
    display:      'inline-flex',
    alignItems:   'center',
    gap:          6,
    padding:      '10px 12px',
    background:   'rgba(45,114,210,0.06)',
    border:       '1px solid rgba(45,114,210,0.18)',
    borderRadius: 6,
    fontSize:     12.5,
    color:        '#2563a8',
  },

  memberList: {
    listStyle: 'none',
    margin: 0,
    padding: 0,
  },
  memberRow: {
    display:      'flex',
    alignItems:   'center',
    gap:          12,
    padding:      '10px 16px',
    borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.04))',
  },
  avatar: {
    width:        28,
    height:       28,
    borderRadius: '50%',
    flexShrink:   0,
    objectFit:    'cover' as const,
  },
  avatarFallback: {
    width:        28,
    height:       28,
    borderRadius: '50%',
    background:   'var(--ws-bg-subtle, #f6f8fa)',
    color:        'var(--ws-text-secondary, #57606a)',
    display:      'flex',
    alignItems:   'center',
    justifyContent: 'center',
    fontSize:     11,
    fontWeight:   600,
    flexShrink:   0,
  },
  memberInfo: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 1,
  },
  memberName: {
    fontSize:   13,
    fontWeight: 500,
    color:      'var(--ws-text, #24292f)',
    display:    'inline-flex',
    alignItems: 'center',
    gap:        6,
  },
  youPill: {
    fontSize:   9.5,
    fontWeight: 700,
    padding:    '1px 6px',
    borderRadius: 10,
    background: 'rgba(45,114,210,0.10)',
    color:      '#2563a8',
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
  },
  memberMeta: {
    display:    'inline-flex',
    alignItems: 'center',
    gap:        6,
    fontSize:   11.5,
    color:      'var(--ws-text-tertiary, #8b949e)',
  },
  memberMetaDot: { color: 'var(--ws-text-quaternary, #b0b8c4)' },
  memberRole: {
    textTransform: 'capitalize',
    fontWeight: 500,
  },
  emptyBody: {
    padding:   '28px 20px',
    fontSize:  12.5,
    color:     'var(--ws-text-tertiary, #8b949e)',
    textAlign: 'center',
  },

  advRow: {
    display:    'flex',
    alignItems: 'baseline',
    gap:        16,
    padding:    '7px 0',
  },
  advLabel: {
    width:      130,
    flexShrink: 0,
    fontSize:   12,
    fontWeight: 500,
    color:      'var(--ws-text-tertiary, #8b949e)',
  },
  advValue:        { flex: 1, fontSize: 13, color: 'var(--ws-text, #24292f)' },
  advMuted:        { fontStyle: 'italic', color: 'var(--ws-text-quaternary, #b0b8c4)', fontSize: 12.5 },
  advMutedInline:  { fontStyle: 'italic', color: 'var(--ws-text-quaternary, #b0b8c4)', fontSize: 11, marginLeft: 8, fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace" },
  advMono:         { fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace", fontSize: 12.5 },
  advChip: {
    display:      'inline-flex',
    alignItems:   'center',
    gap:          8,
    padding:      '2px 10px',
    borderRadius: 4,
    fontSize:     12,
    background:   'var(--ws-bg, #fafbfc)',
    border:       '1px solid var(--ws-border, rgba(0,0,0,0.08))',
  },
  advFuture: {
    fontSize: 10.5,
    fontStyle: 'italic',
    color: 'var(--ws-text-tertiary, #8b949e)',
    letterSpacing: '0.01em',
  },
};
