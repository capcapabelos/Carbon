// lib/hooks/useWorkspaceRole.ts
// ═══════════════════════════════════════════════════════════════════
// Centralised workspace role hook.
//
// Every client component that needs to gate UI by the current user's
// workspace role previously had to copy-paste the `normaliseRole()`
// logic from JupyterTab / SubmissionPanel. This hook extracts it
// into a single, testable, importable location.
//
// Uses Clerk's `useOrganization().membership.role` — the authoritative
// client-side role source, kept in sync with `workspace_members.role`
// via the Clerk webhook pipeline.
//
// Returns:
//   role      — 'owner' | 'admin' | 'editor' | 'viewer' | 'guest'
//   canView   — true for all roles
//   canWrite  — true for owner / admin / editor
//   canAdmin  — true for owner / admin
//   isLoaded  — false until Clerk org data is hydrated
// ═══════════════════════════════════════════════════════════════════

'use client';

import { useMemo } from 'react';
import { useOrganization } from '@clerk/nextjs';

// ── Role type — mirrors lib/graphs/auth.ts ────────────────────────

export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'viewer' | 'guest';

// ── Normalisation ─────────────────────────────────────────────────
// Clerk org roles are prefixed with `org:` (e.g. `org:admin`).
// Custom roles may already match our enum. Fallback: `basic_member`
// maps to `editor` — the platform's default write-tier.

export function normaliseRole(raw: string | null | undefined): WorkspaceRole {
  const stripped = (raw ?? '').replace(/^org:/, '').toLowerCase();

  if (
    stripped === 'owner' ||
    stripped === 'admin' ||
    stripped === 'editor' ||
    stripped === 'viewer' ||
    stripped === 'guest'
  ) {
    return stripped;
  }

  // Clerk default org roles: admin | basic_member.
  // 'admin' is already matched above, so any unrecognised role
  // (including Clerk's 'basic_member') falls through to 'editor'.
  return 'editor';
}

// ── Hook ──────────────────────────────────────────────────────────

export interface WorkspaceRoleInfo {
  role: WorkspaceRole;
  canView: boolean;
  canWrite: boolean;
  canAdmin: boolean;
  isLoaded: boolean;
}

export function useWorkspaceRole(): WorkspaceRoleInfo {
  const { membership, isLoaded } = useOrganization();

  return useMemo(() => {
    const role = normaliseRole(membership?.role);
    return {
      role,
      canView: true, // all roles can view
      canWrite: role === 'owner' || role === 'admin' || role === 'editor',
      canAdmin: role === 'owner' || role === 'admin',
      isLoaded,
    };
  }, [membership?.role, isLoaded]);
}
