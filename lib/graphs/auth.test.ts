// lib/graphs/auth.test.ts
//
// Phase 3 — Dual auth.
//
// Scope: the parts of the auth layer that DON'T require mocking Clerk
// or next/headers — namely the permission matrix (now including the
// synthetic `api` role) and the dbForAuth client picker.
//
// The full `requireWorkspace()` flow (Clerk JWT decoding, headers()
// parsing, AsyncLocalStorage, etc.) is exercised by manual smoke
// tests with a real dev server. The risk surface here is the matrix
// + the picker — both pure, both unit-testable, both critical.

import { describe, expect, it } from 'vitest';

import { roleHasPermission, type Role, type Permission } from './auth';
import { dbForAuth, supabaseRLS } from '@/lib/db/supabase-rls';
import supabaseAdmin from '@/lib/db/client';

// ──────────────────────────────────────────────────────────────────
// roleHasPermission — full matrix
// ──────────────────────────────────────────────────────────────────

interface MatrixCase {
  role: Role;
  view: boolean;
  write: boolean;
  admin: boolean;
}

const MATRIX: MatrixCase[] = [
  { role: 'owner',  view: true,  write: true,  admin: true  },
  { role: 'admin',  view: true,  write: true,  admin: true  },
  { role: 'editor', view: true,  write: true,  admin: false },
  { role: 'viewer', view: true,  write: false, admin: false },
  { role: 'guest',  view: true,  write: false, admin: false },
  // The new role added in Phase 3. API keys read + write tenant data
  // but cannot touch admin surfaces (members, API key management,
  // billing). The matrix is the single source of truth for this.
  { role: 'api',    view: true,  write: true,  admin: false },
];

describe('roleHasPermission — matrix', () => {
  for (const c of MATRIX) {
    it(`role='${c.role}' has the documented permissions`, () => {
      const checks: Array<[Permission, boolean]> = [
        ['view',  c.view],
        ['write', c.write],
        ['admin', c.admin],
      ];
      for (const [action, expected] of checks) {
        expect(roleHasPermission(c.role, action))
          .toBe(expected);
      }
    });
  }

  it('unknown role returns false for every permission', () => {
    expect(roleHasPermission('not-a-role' as Role, 'view')).toBe(false);
    expect(roleHasPermission('not-a-role' as Role, 'write')).toBe(false);
    expect(roleHasPermission('not-a-role' as Role, 'admin')).toBe(false);
  });
});

describe('roleHasPermission — API role hardening', () => {
  // Explicit, dedicated assertion that the synthesised `api` role
  // CANNOT escalate to admin. This is a security contract: a
  // regression that adds `admin` to the `api` role would silently
  // let API keys create more API keys or modify workspace members.
  // Dedicated test so the failure mode is unmistakable in CI.
  it('api role MUST NOT have the admin permission', () => {
    expect(roleHasPermission('api', 'admin')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// dbForAuth — client picker
// ──────────────────────────────────────────────────────────────────

describe('dbForAuth', () => {
  it('returns supabaseRLS for Clerk auth', () => {
    expect(dbForAuth({ authType: 'clerk' })).toBe(supabaseRLS);
  });

  it('returns supabaseAdmin for API-key auth', () => {
    expect(dbForAuth({ authType: 'api_key' })).toBe(supabaseAdmin);
  });

  it('returns the same client across calls (singletons, no per-call creation)', () => {
    const a1 = dbForAuth({ authType: 'clerk' });
    const a2 = dbForAuth({ authType: 'clerk' });
    expect(a1).toBe(a2);

    const b1 = dbForAuth({ authType: 'api_key' });
    const b2 = dbForAuth({ authType: 'api_key' });
    expect(b1).toBe(b2);
  });

  it('clerk and api_key paths return distinct clients (sanity)', () => {
    expect(dbForAuth({ authType: 'clerk' }))
      .not.toBe(dbForAuth({ authType: 'api_key' }));
  });
});
