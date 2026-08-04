// components/workspace/tabs/organization/OrganizationTab.tsx
/**
 * Organization Center — command post for users, roles, groups.
 *
 * Sections:
 *   - Members       — current workspace members, role edit, remove
 *   - Invitations   — pending invites, revoke, resend
 *   - Roles         — read-only explanation of the permission matrix
 *   - Groups        — member groups for bulk access/role grants (UI only)
 *
 * Backed by Clerk Organizations (useOrganization). The active Clerk org IS
 * the workspace — workspace_members rows are synced by the Clerk webhook
 * (app/api/clerk-webhook/route.ts), so inviting / removing here propagates
 * to the `workspace_members` table within seconds.
 */

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { useOrganization, useOrganizationList, useUser } from '@clerk/nextjs';
import { Pencil, Check, X, Loader2 } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import styles from './organization.module.css';
import MembersSection from './MembersSection';
import InvitationsSection from './InvitationsSection';
import RolesSection from './RolesSection';
import GroupsSection from './GroupsSection';
import StorageSection from './StorageSection';

export interface OrganizationDeepState {
  section?: Section;
}

type Section = 'members' | 'invitations' | 'roles' | 'groups' | 'storage';

const SECTION_LABELS: Record<Section, string> = {
  members: 'Members',
  invitations: 'Invitations',
  roles: 'Roles & Permissions',
  groups: 'Groups',
  // El espacio de datos: dónde viven los bytes de esta organización. La pestaña
  // contestaba «quién entra»; esto es la otra mitad de la misma pregunta.
  storage: 'Storage',
};

function Ico({ name, size = 16, color }: { name: string; size?: number; color?: string }) {
  return renderIconByName(name, size, color ?? 'currentColor') ?? <span style={{ width: size, height: size }} />;
}

// ============================================================================
// MAIN TAB
// ============================================================================

export default function OrganizationTab({ deepState }: { deepState?: OrganizationDeepState }) {
  const [section, setSection] = useState<Section>(deepState?.section ?? 'members');

  const { organization, isLoaded: orgLoaded, membership } = useOrganization();
  const { setActive, userMemberships, isLoaded: listLoaded } = useOrganizationList({
    userMemberships: { infinite: true },
  });
  const { user } = useUser();

  const isAdmin = membership?.role === 'org:admin' || membership?.role === 'admin';

  // ── No active org ─────────────────────────────────────────────────
  if (!orgLoaded || !listLoaded) {
    return (
      <div className={styles.container}>
        <AppTopBar icon="people" iconColor="#8B5CF6" title="Organization" />
        <div className={styles.loader}>
          <div className={styles.spinner} />
          <span>Loading organization…</span>
        </div>
      </div>
    );
  }

  if (!organization) {
    return (
      <div className={styles.container}>
        <AppTopBar icon="people" iconColor="#8B5CF6" title="Organization" />
        <NoOrgHero
          hasOtherOrgs={(userMemberships?.data?.length ?? 0) > 0}
          onSelect={async (orgId) => {
            if (setActive) await setActive({ organization: orgId });
          }}
          memberships={userMemberships?.data ?? []}
        />
      </div>
    );
  }

  return (
    <div className={styles.container}>
      {/* ── Top nav (normalized AppTopBar; section links ride in `content`) ── */}
      <AppTopBar
        icon="people"
        iconColor="#8B5CF6"
        content={
          <>
            <span className={styles.topNavTitle}>Organization</span>
            <div className={styles.topNavDivider} />
            {(['members', 'invitations', 'roles', 'groups', 'storage'] as Section[]).map((s) => (
              <button
                key={s}
                className={`${styles.topNavLink} ${section === s ? styles.topNavLinkActive : ''}`}
                onClick={() => setSection(s)}
              >
                {SECTION_LABELS[s]}
              </button>
            ))}
          </>
        }
      />

      {/* ── Hero ── */}
      <OrgHero
        organization={organization}
        memberCount={organization.membersCount ?? 0}
        canEdit={isAdmin}
      />

      {/* ── Section body ── */}
      <div className={styles.body}>
        {section === 'members' && <MembersSection organization={organization} isAdmin={isAdmin} currentUserId={user?.id ?? null} />}
        {section === 'invitations' && <InvitationsSection organization={organization} isAdmin={isAdmin} />}
        {section === 'roles' && <RolesSection />}
        {section === 'storage' && <StorageSection isAdmin={isAdmin} />}
        {section === 'groups' && (
          <GroupsSection
            organization={organization}
            isAdmin={isAdmin}
            currentUser={user ? {
              userId: user.id,
              name: user.fullName || user.primaryEmailAddress?.emailAddress || 'You',
              email: user.primaryEmailAddress?.emailAddress ?? '',
              imageUrl: user.imageUrl,
            } : null}
          />
        )}
      </div>
    </div>
  );
}

// ============================================================================
// ORG HERO (active org card)
// ============================================================================

function OrgHero({
  organization,
  memberCount,
  canEdit,
}: {
  organization: any;
  memberCount: number;
  canEdit: boolean;
}) {
  const initials = useMemo(() => {
    const name: string = organization?.name ?? '';
    return name.split(' ').map((w: string) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || 'W';
  }, [organization?.name]);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string>(organization.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Clerk's org has slugs disabled on this instance, so `organization.slug`
  // is the legacy value. The slug we actually use lives in Supabase and is
  // served by GET /api/organization.
  const [workspaceSlug, setWorkspaceSlug] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/organization', { cache: 'no-store' });
        if (!res.ok) return;
        const body = await res.json();
        if (!cancelled && typeof body?.slug === 'string') setWorkspaceSlug(body.slug);
      } catch {
        /* non-fatal — fall back to Clerk's slug */
      }
    })();
    return () => { cancelled = true; };
  }, [organization.id]);

  // Keep draft in sync when org changes externally (e.g. switched workspace).
  useEffect(() => {
    if (!editing) setDraft(organization.name ?? '');
  }, [organization.name, editing]);

  // Autofocus input on entering edit mode.
  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const beginEdit = useCallback(() => {
    if (!canEdit || busy) return;
    setDraft(organization.name ?? '');
    setError(null);
    setEditing(true);
  }, [canEdit, busy, organization.name]);

  const cancelEdit = useCallback(() => {
    if (busy) return;
    setEditing(false);
    setError(null);
    setDraft(organization.name ?? '');
  }, [busy, organization.name]);

  const commit = useCallback(async () => {
    const next = draft.trim();
    if (!next) { setError('Name is required'); return; }
    if (next === organization.name) { setEditing(false); return; }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/organization', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: next }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.message || body?.error || `Rename failed (${res.status})`);
      }
      // Clerk's local cache of the organization is stale — pull the fresh
      // name so the UI reflects reality without a full page reload.
      if (typeof organization.reload === 'function') {
        await organization.reload();
      }
      if (typeof body?.slug === 'string') setWorkspaceSlug(body.slug);
      setEditing(false);
    } catch (e: any) {
      setError(e?.message || 'Rename failed');
    } finally {
      setBusy(false);
    }
  }, [draft, organization]);

  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
  }, [commit, cancelEdit]);

  return (
    <div className={styles.hero}>
      {organization?.imageUrl ? (
        <img src={organization.imageUrl} alt={organization.name} className={styles.heroLogo} style={{ objectFit: 'cover' }} />
      ) : (
        <div className={styles.heroLogo}>{initials}</div>
      )}
      <div className={styles.heroInfo}>
        {editing ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 28 }}>
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              disabled={busy}
              maxLength={80}
              style={{
                fontSize: 18,
                fontWeight: 600,
                color: 'var(--ws-text)',
                background: 'var(--ws-bg)',
                border: '1px solid var(--ws-border-strong)',
                borderRadius: 4,
                padding: '4px 8px',
                outline: 'none',
                minWidth: 220,
                fontFamily: 'inherit',
              }}
            />
            <button
              onClick={commit}
              disabled={busy || !draft.trim()}
              aria-label="Save name"
              title="Save"
              style={iconBtnStyle(busy)}
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
            </button>
            <button
              onClick={cancelEdit}
              disabled={busy}
              aria-label="Cancel"
              title="Cancel"
              style={iconBtnStyle(busy)}
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div className={styles.heroTitle}>{organization.name}</div>
            {canEdit && (
              <button
                onClick={beginEdit}
                aria-label="Rename organization"
                title="Rename organization"
                style={{
                  background: 'transparent',
                  border: 'none',
                  padding: 4,
                  borderRadius: 4,
                  color: 'var(--ws-text-tertiary)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  transition: 'color .15s, background .15s',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = 'var(--ws-text)';
                  e.currentTarget.style.background = 'var(--ws-bg-subtle)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = 'var(--ws-text-tertiary)';
                  e.currentTarget.style.background = 'transparent';
                }}
              >
                <Pencil size={13} />
              </button>
            )}
          </div>
        )}
        {error && (
          <div style={{ fontSize: 11.5, color: '#e5484d', marginTop: 2 }}>{error}</div>
        )}
        <div className={styles.heroMeta}>
          <span className={styles.heroMetaItem}>
            <Ico name="people" size={13} color="currentColor" />
            {memberCount} member{memberCount === 1 ? '' : 's'}
          </span>
          {(workspaceSlug ?? organization.slug) && (
            <span className={styles.heroMetaItem}>
              <Ico name="tag" size={12} color="currentColor" />
              {workspaceSlug ?? organization.slug}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function iconBtnStyle(busy: boolean): React.CSSProperties {
  return {
    width: 26,
    height: 26,
    borderRadius: 4,
    border: '1px solid var(--ws-border)',
    background: 'var(--ws-bg)',
    color: 'var(--ws-text-secondary)',
    cursor: busy ? 'not-allowed' : 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    opacity: busy ? 0.6 : 1,
  };
}

// ============================================================================
// NO ORG (empty state)
// ============================================================================

function NoOrgHero({
  hasOtherOrgs, memberships, onSelect,
}: {
  hasOtherOrgs: boolean;
  memberships: Array<{ organization: { id: string; name: string; imageUrl?: string } }>;
  onSelect: (orgId: string) => void | Promise<void>;
}) {
  return (
    <div className={styles.body} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ textAlign: 'center', maxWidth: 460 }}>
        <div className={styles.heroLogo} style={{ margin: '0 auto 16px', width: 64, height: 64 }}>
          <Ico name="inherited-group" size={30} color="#fff" />
        </div>
        <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 6 }}>No active organization</div>
        <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', marginBottom: 20 }}>
          {hasOtherOrgs
            ? 'Select one of your organizations to manage members and invitations.'
            : 'You are not part of any organization yet. Ask your admin for an invite, or create one from your account menu.'}
        </div>
        {hasOtherOrgs && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'stretch' }}>
            {memberships.map((m) => (
              <button
                key={m.organization.id}
                className={styles.secondaryBtn}
                onClick={() => onSelect(m.organization.id)}
                style={{ textAlign: 'left', padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10 }}
              >
                <div className={styles.heroLogo} style={{ width: 28, height: 28, fontSize: 12 }}>
                  {m.organization.name.slice(0, 2).toUpperCase()}
                </div>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{m.organization.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
