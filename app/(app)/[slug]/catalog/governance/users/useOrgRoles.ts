// app/(app)/[slug]/catalog/governance/users/useOrgRoles.ts
// Fetches the instance's role catalog (GET /api/organization/roles) once,
// shared by UsersClient's inline role picker and InviteUserModal's role
// select — same data, one request instead of two.
'use client';

import { useEffect, useState } from 'react';

export interface RoleOption {
  id: string;
  key: string;
  name: string;
  description: string | null;
}

/** `enabled: false` skips the fetch entirely — GET /api/organization/roles
 *  requires admin, so non-admin viewers (who never see the picker/invite
 *  modal that consume this) shouldn't fire a request that only 403s. */
export function useOrgRoles(enabled = true): { roles: RoleOption[]; loading: boolean; error: string | null } {
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const res = await fetch('/api/organization/roles', { cache: 'no-store' });
        if (!res.ok) throw new Error(`Failed to load roles (${res.status})`);
        const body = await res.json();
        if (cancelled) return;
        const list: RoleOption[] = (body.roles ?? []).map((r: any) => ({
          id: r.id, key: r.key, name: r.name, description: r.description ?? null,
        }));
        setRoles(list);
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Failed to load roles');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [enabled]);

  return { roles, loading, error };
}
