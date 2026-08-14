// app/(app)/[slug]/warehouse/hooks/useWarehouseMutations.ts
// Create/update mutations for catalogs, schemas and datasets. All
// invalidate the tree on success; patchDataset also invalidates the
// item detail query so an open detail view picks up the change.
'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import type { DatasetTier } from '../types';

async function parseJsonOrThrow(res: Response, fallback: string): Promise<any> {
  const body = await res.json().catch(() => ({}) as { message?: string; error?: string });
  if (!res.ok) throw new Error(body?.message ?? body?.error ?? `${fallback} (${res.status})`);
  return body;
}

// ── Create ────────────────────────────────────────────────────────────

interface CreateCatalogArgs {
  name: string;
  comment?: string | null;
}
async function postCreateCatalog(args: CreateCatalogArgs) {
  const res = await fetch('/api/dataspace/catalogs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  return parseJsonOrThrow(res, 'create database failed') as Promise<{ id: string; name: string; comment: string | null }>;
}

export function useCreateCatalog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: postCreateCatalog,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.warehouse.tree }),
  });
}

interface CreateSchemaArgs {
  catalogId: string;
  name: string;
  comment?: string | null;
}
async function postCreateSchema(args: CreateSchemaArgs) {
  const res = await fetch('/api/dataspace/schemas', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  return parseJsonOrThrow(res, 'create schema failed') as Promise<{ id: string; name: string; comment: string | null }>;
}

export function useCreateSchema() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: postCreateSchema,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.warehouse.tree }),
  });
}

// ── Patch catalog / schema — same body shape, different endpoint ───────

interface PatchNameCommentArgs {
  id: string;
  name?: string;
  comment?: string | null;
}
// Display-only — `kind` itself stays the real API path segment
// (/api/dataspace/catalogs/...), unrelated to the Space→Database /
// Database→Schema cosmetic rename.
const KIND_LABEL: Record<'catalogs' | 'schemas', string> = { catalogs: 'database', schemas: 'schema' };

async function patchNameComment(kind: 'catalogs' | 'schemas', args: PatchNameCommentArgs) {
  const { id, ...patch } = args;
  const res = await fetch(`/api/dataspace/${kind}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return parseJsonOrThrow(res, `update ${KIND_LABEL[kind]} failed`) as Promise<{ id: string; name: string; comment: string | null }>;
}

export function usePatchCatalog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: PatchNameCommentArgs) => patchNameComment('catalogs', args),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.warehouse.tree }),
  });
}

export function usePatchSchema() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: PatchNameCommentArgs) => patchNameComment('schemas', args),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.warehouse.tree }),
  });
}

// ── Patch dataset — exactly one field per call, tier XOR description ───

export type PatchDatasetArgs = { id: string } & ({ tier: DatasetTier } | { description: string | null });

async function patchDataset(args: PatchDatasetArgs) {
  const { id, ...patch } = args;
  const res = await fetch(`/api/dataspace/datasets/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  // Surfaced verbatim, including the 409 illegal_promotion message — the
  // caller renders `error.message` as-is, no rewording.
  return parseJsonOrThrow(res, 'update dataset failed') as Promise<{ id: string; tier?: DatasetTier; description?: string | null }>;
}

export function usePatchDataset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: patchDataset,
    onSuccess: (_data, args) => {
      qc.invalidateQueries({ queryKey: keys.warehouse.tree });
      qc.invalidateQueries({ queryKey: keys.warehouse.item(args.id) });
    },
  });
}
