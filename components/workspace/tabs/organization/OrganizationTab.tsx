// components/workspace/tabs/organization/OrganizationTab.tsx
/**
 * Organization Center — command post for users, roles, groups.
 *
 * Sections:
 *   - Members       — current workspace members, role edit, remove
 *   - Invitations   — pending invites, revoke, resend
 *   - Roles         — read-only explanation of the permission matrix
 *
 * Backed by Clerk Organizations (useOrganization). The active Clerk org IS
 * the workspace — workspace_members rows are synced by the Clerk webhook
 * (app/api/clerk-webhook/route.ts), so inviting / removing here propagates
 * to the `workspace_members` table within seconds.
 */

'use client';

import React, { useState, useCallback, useMemo } from 'react';
import { useOrganization, useOrganizationList, useUser } from '@clerk/nextjs';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './organization.module.css';
import MembersSection from './MembersSection';
import InvitationsSection from './InvitationsSection';
import RolesSection from './RolesSection';

export interface OrganizationDeepState {
  section?: Section;
}

type Section = 'members' | 'invitations' | 'roles';

const SECTION_LABELS: Record<Section, string> = {
  members: 'Members',
  invitations: 'Invitations',
  roles: 'Roles & Permissions',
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
      {/* ── Top nav ── */}
      <div className={styles.topNav}>
        <Ico name="people" size={20} color="#8B5CF6" />
        <span className={styles.topNavTitle}>Organization</span>
        <div className={styles.topNavDivider} />
        {(['members', 'invitations', 'roles'] as Section[]).map((s) => (
          <button
            key={s}
            className={`${styles.topNavLink} ${section === s ? styles.topNavLinkActive : ''}`}
            onClick={() => setSection(s)}
          >
            {SECTION_LABELS[s]}
          </button>
        ))}
        <div className={styles.topNavSpacer} />
      </div>

      {/* ── Hero ── */}
      <OrgHero organization={organization} memberCount={organization.membersCount ?? 0} />

      {/* ── Section body ── */}
      <div className={styles.body}>
        {section === 'members' && <MembersSection organization={organization} isAdmin={isAdmin} currentUserId={user?.id ?? null} />}
        {section === 'invitations' && <InvitationsSection organization={organization} isAdmin={isAdmin} />}
        {section === 'roles' && <RolesSection />}
      </div>
    </div>
  );
}

// ============================================================================
// ORG HERO (active org card)
// ============================================================================

function OrgHero({ organization, memberCount }: { organization: any; memberCount: number }) {
  const initials = useMemo(() => {
    const name: string = organization?.name ?? '';
    return name.split(' ').map((w: string) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || 'W';
  }, [organization?.name]);

  return (
    <div className={styles.hero}>
      {organization?.imageUrl ? (
        <img src={organization.imageUrl} alt={organization.name} className={styles.heroLogo} style={{ objectFit: 'cover' }} />
      ) : (
        <div className={styles.heroLogo}>{initials}</div>
      )}
      <div className={styles.heroInfo}>
        <div className={styles.heroTitle}>{organization.name}</div>
        <div className={styles.heroMeta}>
          <span className={styles.heroMetaItem}>
            <Ico name="people" size={13} color="currentColor" />
            {memberCount} member{memberCount === 1 ? '' : 's'}
          </span>
          {organization.slug && (
            <span className={styles.heroMetaItem}>
              <Ico name="tag" size={12} color="currentColor" />
              {organization.slug}
            </span>
          )}
        </div>
      </div>
    </div>
  );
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
