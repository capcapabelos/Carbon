// components/workspace/tabs/studio/mlclassic/useRegistryTags.ts
//
// react-query hooks for registry tags (model-level + version-level).
//
// Both hooks share the same react-query pattern and expose mutators
// that:
//   • optimistically update the cache for snappy chip removal/add
//   • invalidate on settle so server truth wins eventually
//
// Tag writes don't poll — they're explicit user actions.

'use client';

import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import type { ModelVersionTag, RegisteredModelTag } from '@/lib/ml/registry';

const STUB_ID = 'dev-stub';

interface ListModelResponse   { tags: RegisteredModelTag[] }
interface ListVersionResponse { tags: ModelVersionTag[] }

// ── Model-level tags ──────────────────────────────────────────────

export function useModelTags(modelNameOrId: string) {
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: keys.ml.tags.forModel(modelNameOrId),
    enabled: !!modelNameOrId && modelNameOrId !== STUB_ID,
    staleTime: 10_000,
    queryFn: async (): Promise<RegisteredModelTag[]> => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/tags`,
      );
      if (res.status === 404) return [];
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || `tags list failed (${res.status})`);
      }
      const data: ListModelResponse = await res.json();
      return data.tags ?? [];
    },
  });

  const setTag = useMutation({
    mutationFn: async ({ key, value }: { key: string; value: string | null }) => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/tags/${encodeURIComponent(key)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `set tag failed (${res.status})`);
      }
      const { tag } = await res.json();
      return tag as RegisteredModelTag;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: keys.ml.tags.forModel(modelNameOrId) });
    },
  });

  const deleteTag = useMutation({
    mutationFn: async (key: string) => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/tags/${encodeURIComponent(key)}`,
        { method: 'DELETE' },
      );
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `delete tag failed (${res.status})`);
      }
    },
    onMutate: async (key: string) => {
      // Optimistic remove — UI feels instant.
      await qc.cancelQueries({ queryKey: keys.ml.tags.forModel(modelNameOrId) });
      const prev = qc.getQueryData<RegisteredModelTag[]>(
        keys.ml.tags.forModel(modelNameOrId),
      );
      qc.setQueryData<RegisteredModelTag[]>(
        keys.ml.tags.forModel(modelNameOrId),
        (cur) => (cur ?? []).filter((t) => t.key !== key),
      );
      return { prev };
    },
    onError: (_err, _key, ctx) => {
      if (ctx?.prev) {
        qc.setQueryData(keys.ml.tags.forModel(modelNameOrId), ctx.prev);
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: keys.ml.tags.forModel(modelNameOrId) });
    },
  });

  const handleSet = useCallback(
    (key: string, value: string | null) => setTag.mutateAsync({ key, value }),
    [setTag],
  );
  const handleDelete = useCallback((key: string) => deleteTag.mutateAsync(key), [deleteTag]);

  return {
    tags: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error as Error | null,
    setTag: handleSet,
    deleteTag: handleDelete,
    isMutating: setTag.isPending || deleteTag.isPending,
  };
}


// ── Version-level tags ────────────────────────────────────────────

export function useVersionTags(modelNameOrId: string, versionNumber: number | null) {
  const qc = useQueryClient();
  const enabled = !!modelNameOrId && modelNameOrId !== STUB_ID && versionNumber !== null;

  const query = useQuery({
    queryKey: keys.ml.tags.forVersion(modelNameOrId, versionNumber ?? -1),
    enabled,
    staleTime: 10_000,
    queryFn: async (): Promise<ModelVersionTag[]> => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/versions/${versionNumber}/tags`,
      );
      if (res.status === 404) return [];
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || `tags list failed (${res.status})`);
      }
      const data: ListVersionResponse = await res.json();
      return data.tags ?? [];
    },
  });

  const setTag = useMutation({
    mutationFn: async ({ key, value }: { key: string; value: string | null }) => {
      if (versionNumber === null) throw new Error('version required');
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/versions/${versionNumber}/tags/${encodeURIComponent(key)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `set tag failed (${res.status})`);
      }
      const { tag } = await res.json();
      return tag as ModelVersionTag;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: keys.ml.tags.forVersion(modelNameOrId, versionNumber ?? -1) });
    },
  });

  const deleteTag = useMutation({
    mutationFn: async (key: string) => {
      if (versionNumber === null) throw new Error('version required');
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/versions/${versionNumber}/tags/${encodeURIComponent(key)}`,
        { method: 'DELETE' },
      );
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `delete tag failed (${res.status})`);
      }
    },
    onMutate: async (key: string) => {
      const qk = keys.ml.tags.forVersion(modelNameOrId, versionNumber ?? -1);
      await qc.cancelQueries({ queryKey: qk });
      const prev = qc.getQueryData<ModelVersionTag[]>(qk);
      qc.setQueryData<ModelVersionTag[]>(qk, (cur) => (cur ?? []).filter((t) => t.key !== key));
      return { prev };
    },
    onError: (_err, _key, ctx) => {
      if (ctx?.prev) {
        qc.setQueryData(keys.ml.tags.forVersion(modelNameOrId, versionNumber ?? -1), ctx.prev);
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: keys.ml.tags.forVersion(modelNameOrId, versionNumber ?? -1) });
    },
  });

  const handleSet = useCallback(
    (key: string, value: string | null) => setTag.mutateAsync({ key, value }),
    [setTag],
  );
  const handleDelete = useCallback((key: string) => deleteTag.mutateAsync(key), [deleteTag]);

  return {
    tags: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error as Error | null,
    setTag: handleSet,
    deleteTag: handleDelete,
    isMutating: setTag.isPending || deleteTag.isPending,
  };
}
