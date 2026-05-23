// lib/query/apiKeys.ts
//
// React-query hooks for the workspace's API keys. Consumed by:
//   - ApiKeyPicker (LiveDeploymentTab)        → useApiKeys
//   - CreateApiKeyModal                       → useCreateApiKey
//   - ManageKeysModal                         → useApiKeys + useRevokeApiKey
//
// HTTP contracts these wrap (Phase 2):
//   GET    /api/api-keys?includeRevoked=…    → { apiKeys: ApiKey[] }
//   POST   /api/api-keys  body: {name}       → { apiKey, token }   (plaintext ONCE)
//   DELETE /api/api-keys/:id                 → { apiKey }
//
// Security: the plaintext token in `useCreateApiKey().mutateAsync(...)`
// flows OUT of this module via the mutation result. Caller (the modal)
// MUST drop it from React state on close. We don't cache it anywhere
// here — react-query only stores the metadata `apiKey` shape, never
// the `token` string.

'use client';

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { keys } from './keys';
import type { ApiKey, CreateApiKeyResult } from '@/lib/api-keys/types';

// ──────────────────────────────────────────────────────────────────
// Fetchers — single source of truth so error handling stays uniform
// ──────────────────────────────────────────────────────────────────

async function fetchApiKeys(includeRevoked: boolean): Promise<ApiKey[]> {
  const url = includeRevoked
    ? '/api/api-keys?includeRevoked=true'
    : '/api/api-keys';
  const res = await fetch(url);
  if (res.status === 401 || res.status === 403) {
    // Caller isn't an admin (or session expired). Return empty so the
    // picker renders an empty state instead of throwing — the row
    // that opens this surface is itself gated by Clerk admin.
    return [];
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({} as { message?: string }));
    throw new Error(body?.message ?? `apiKeys list failed (${res.status})`);
  }
  const data = (await res.json()) as { apiKeys?: ApiKey[] };
  return data.apiKeys ?? [];
}

async function postCreateApiKey(name: string): Promise<CreateApiKeyResult> {
  const res = await fetch('/api/api-keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const body = await res.json().catch(() => ({} as { message?: string; error?: string }));
  if (!res.ok) {
    throw new Error(
      body?.message ?? body?.error ?? `apiKeys create failed (${res.status})`,
    );
  }
  // Response shape mirrors the route: { apiKey, token }.
  if (!body || typeof body !== 'object' || !('apiKey' in body) || !('token' in body)) {
    throw new Error('apiKeys create: malformed response');
  }
  return body as CreateApiKeyResult;
}

async function deleteApiKey(id: string): Promise<ApiKey> {
  const res = await fetch(`/api/api-keys/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const body = await res.json().catch(() => ({} as { message?: string; error?: string }));
  if (!res.ok) {
    throw new Error(
      body?.message ?? body?.error ?? `apiKeys revoke failed (${res.status})`,
    );
  }
  if (!body || typeof body !== 'object' || !('apiKey' in body)) {
    throw new Error('apiKeys revoke: malformed response');
  }
  return (body as { apiKey: ApiKey }).apiKey;
}

// ──────────────────────────────────────────────────────────────────
// Hooks
// ──────────────────────────────────────────────────────────────────

export interface UseApiKeysOptions {
  /** Include revoked keys in the result. UI toggle in ManageKeysModal. */
  includeRevoked?: boolean;
  /** Pass false to skip the fetch (e.g. when the modal isn't open). */
  enabled?: boolean;
}

export function useApiKeys(
  opts: UseApiKeysOptions = {},
): UseQueryResult<ApiKey[]> {
  const { includeRevoked = false, enabled = true } = opts;
  return useQuery({
    queryKey: [...keys.apiKeys.list, { includeRevoked }] as const,
    enabled,
    // 30s — keys don't change often; long enough to dedupe rapid
    // re-renders, short enough that a fresh create surfaces quickly
    // (and we also invalidate explicitly on mutation success).
    staleTime: 30_000,
    queryFn: () => fetchApiKeys(includeRevoked),
  });
}

export function useCreateApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => postCreateApiKey(name),
    onSuccess: () => {
      // Invalidate BOTH variants (with/without revoked) so the
      // freshly-created key shows up in the picker (no-revoked view)
      // and the manage modal (any view).
      qc.invalidateQueries({ queryKey: keys.apiKeys.all });
    },
  });
}

export function useRevokeApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteApiKey(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.apiKeys.all });
    },
  });
}
