// lib/query/members.ts
//
// React-query hooks for the workspace's members (Governance › Users).
// Same shape as lib/query/apiKeys.ts: fetchers do the error normalization,
// hooks are thin wrappers.
//
// HTTP contracts:
//   GET    /api/organization/members            → { members: PlatformMember[] }
//   PATCH  /api/organization/members/:userId     body: {role}  → { userId, clerkRole, appRole }
//   DELETE /api/organization/members/:userId     → { ok: true }
//
// Role-change/remove already exist as real endpoints (app/api/organization/
// members/[userId]/route.ts) — these hooks just wire them to react-query so
// UsersClient invalidates the list on success instead of hand-rolled refresh().

'use client';

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { keys } from './keys';
import type { PlatformMember } from '@/lib/organization/members/types';

async function fetchMembers(): Promise<PlatformMember[]> {
  const res = await fetch('/api/organization/members', { cache: 'no-store' });
  if (res.status === 401 || res.status === 403) return [];
  if (!res.ok) {
    const body = await res.json().catch(() => ({} as { error?: string }));
    throw new Error(body?.error ?? `members list failed (${res.status})`);
  }
  const data = (await res.json()) as { members?: PlatformMember[] };
  return data.members ?? [];
}

export interface CreateMemberInput {
  email: string;
  firstName?: string;
  lastName?: string;
  role: string;
}

export interface CreateMemberResult {
  member: PlatformMember;
  /** Plaintext, shown once. Caller MUST drop it from state after display —
   *  same discipline as CreateApiKeyResult.token (lib/api-keys/types.ts). */
  temporaryPassword: string;
}

async function postCreateMember(input: CreateMemberInput): Promise<CreateMemberResult> {
  const res = await fetch('/api/organization/members', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = await res.json().catch(() => ({} as { message?: string; error?: string }));
  if (!res.ok) throw new Error(body?.message ?? body?.error ?? `create user failed (${res.status})`);
  return body as CreateMemberResult;
}

async function patchMemberRole(userId: string, role: string): Promise<void> {
  const res = await fetch(`/api/organization/members/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  });
  const body = await res.json().catch(() => ({} as { message?: string; error?: string }));
  if (!res.ok) throw new Error(body?.message ?? body?.error ?? `role update failed (${res.status})`);
}

async function deleteMember(userId: string): Promise<void> {
  const res = await fetch(`/api/organization/members/${encodeURIComponent(userId)}`, { method: 'DELETE' });
  const body = await res.json().catch(() => ({} as { message?: string; error?: string }));
  if (!res.ok) throw new Error(body?.message ?? body?.error ?? `remove failed (${res.status})`);
}

export function useMembers(): UseQueryResult<PlatformMember[]> {
  return useQuery({
    queryKey: keys.members.list,
    staleTime: 15_000,
    queryFn: fetchMembers,
  });
}

export function useCreateMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateMemberInput) => postCreateMember(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.members.all }),
  });
}

export function useUpdateMemberRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: string }) => patchMemberRole(userId, role),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.members.all }),
  });
}

export function useRemoveMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => deleteMember(userId),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.members.all }),
  });
}
