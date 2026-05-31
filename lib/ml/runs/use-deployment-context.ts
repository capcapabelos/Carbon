// lib/ml/runs/use-deployment-context.ts
//
// Single source of truth that powers LiveDeploymentPanel for BOTH:
//   · native models — trained in-app, backed by a succeeded run
//   · external endpoints — connected by URL, no run
//
// The two paths share most of their data needs (model row, latest
// version, current alias, model name slug) and only diverge on:
//   · where the input/output schema comes from (snapshot vs version
//     signature vs undeclared)
//   · whether a run context exists at all (for the run-derived
//     auto-publish path inside DeploymentDetailsCard)
//
// Centralising the routing here keeps the panel and the cards from
// growing parallel `if (sourceType === 'external')` branches at every
// data access. The hook exposes a unified `DeploymentContext` and the
// discriminated `source` field so the rare branches that actually need
// to know ("are we showing a cache badge or a remote-endpoint badge?")
// can ask once at the leaf.

'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import type { ModelAlias, ModelVersion } from '@/lib/ml/registry';
import {
  deriveModelApi,
  type ModelApi,
  type ModelApiColumn,
} from '@/lib/ml/ui/overview-derivations';
import { useRunDetail } from './use-run-detail';
import type { RunDetailResponse } from './types-detail';


// ──────────────────────────────────────────────────────────────────
// Discriminated source — the parent decides which path applies
// ──────────────────────────────────────────────────────────────────


export type DeploymentSource =
  | { kind: 'native'; runId: string }
  | { kind: 'external' };


// ──────────────────────────────────────────────────────────────────
// Unified context — everything the panel + cards need
// ──────────────────────────────────────────────────────────────────


/** Where the input/output schema in `modelApi` actually came from.
 *  Drives empty-state copy and source-specific guidance:
 *    · 'snapshot'          → dataset columns from the training run
 *    · 'version-signature' → the user declared a signature on the
 *                            version row (external path, optional)
 *    · 'undeclared'        → no source available → empty modelApi */
export type ModelApiSource = 'snapshot' | 'version-signature' | 'undeclared';


export interface DeploymentContext {
  source: DeploymentSource;
  /** Canonical ml_registered_models.id (resolved through the
   *  configurations endpoint, not the project_files.id the Studio
   *  paradigm passes around). Null until the resolution lands. */
  modelId: string | null;
  /** Model slug — the {name} in /api/ml/predict/{name}@{alias}. Null
   *  until the model detail query lands. */
  modelName: string | null;
  /** Versions[0] — the latest version on this model. */
  latestVersion: ModelVersion | null;
  /** Alias bound to `latestVersion`, if one exists. */
  currentAlias: ModelAlias | null;
  modelApi: ModelApi;
  modelApiSource: ModelApiSource;
  /** Native-only — the underlying run-detail response, exposed so the
   *  panel can read run-specific things (status, config) without an
   *  extra round-trip. Null for external. */
  runDetail: RunDetailResponse | null;
}


export interface UseDeploymentContextOptions {
  source: DeploymentSource;
  /** Often project_files.id from the Studio paradigm; we resolve the
   *  canonical ml_registered_models.id via the configurations endpoint
   *  (same hop ExperimentsTab and the existing panel already do). */
  modelNameOrId: string;
}


export interface UseDeploymentContextResult {
  context: DeploymentContext | null;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
}


// ──────────────────────────────────────────────────────────────────
// Hook
// ──────────────────────────────────────────────────────────────────


export function useDeploymentContext({
  source, modelNameOrId,
}: UseDeploymentContextOptions): UseDeploymentContextResult {
  const runId = source.kind === 'native' ? source.runId : '';

  // Run detail — only meaningful for native. useRunDetail no-ops on
  // empty string so the hook stays unconditional from React's POV.
  const runDetailQuery = useRunDetail(runId);

  // Canonical model id resolution. The configurations endpoint maps
  // project_files.id → ml_registered_models.id; useful for both paths.
  // For native we also fall back to run.model_id if configurations is
  // empty (legacy runs).
  const configurationsQuery = useQuery<{
    configurations: Array<{ id: string; modelId: string }>;
  }>({
    queryKey: ['ml', 'models', modelNameOrId, 'configurations'],
    enabled: !!modelNameOrId,
    staleTime: 5_000,
    queryFn: async () => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/configurations?limit=1`,
      );
      if (!res.ok) return { configurations: [] };
      return res.json();
    },
  });

  const canonicalModelId = resolveCanonicalModelId({
    configurations: configurationsQuery.data?.configurations,
    runModelId: runDetailQuery.data?.run?.model_id ?? null,
  });

  // Versions — listVersions returns DESC, so versions[0] is the
  // latest. Now (Phase B backend tweak) external versions are
  // included; the panel renders the same shape for both.
  const versionsQuery = useQuery<ModelVersion[]>({
    queryKey: keys.ml.versions.list(canonicalModelId ?? ''),
    enabled: !!canonicalModelId,
    staleTime: 5_000,
    queryFn: async () => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(canonicalModelId!)}/versions`,
      );
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`versions list failed (${res.status})`);
      const json = await res.json();
      return (json?.versions ?? []) as ModelVersion[];
    },
  });

  // Aliases — `useModelAliases` would also work but it's bound to the
  // raw modelNameOrId, not the canonical id. We need aliases keyed on
  // the canonical id so they survive a project_files.id ≠
  // ml_registered_models.id mismatch.
  const aliasesQuery = useQuery<ModelAlias[]>({
    queryKey: keys.ml.aliases.list(canonicalModelId ?? ''),
    enabled: !!canonicalModelId,
    staleTime: 5_000,
    queryFn: async () => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(canonicalModelId!)}/aliases`,
      );
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`aliases list failed (${res.status})`);
      const json = await res.json();
      return (json?.aliases ?? []) as ModelAlias[];
    },
  });

  // Model name slug — same query LiveDeploymentPanel used to do
  // inline. Centralised here so the cards can read context.modelName.
  const modelDetailQuery = useQuery<{ model: { id: string; name: string } }>({
    queryKey: ['ml', 'models', canonicalModelId ?? '', 'detail'],
    enabled: !!canonicalModelId,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(canonicalModelId!)}`,
      );
      if (!res.ok) throw new Error(`model fetch failed (${res.status})`);
      return res.json();
    },
  });

  // Roll-up status. For native we wait on the run detail too; for
  // external the run query is a no-op (empty runId) so it never
  // contributes to loading.
  const allQueries = [
    configurationsQuery,
    versionsQuery,
    aliasesQuery,
    modelDetailQuery,
    ...(source.kind === 'native' ? [runDetailQuery] : []),
  ];
  const isLoading = allQueries.some((q) => q.isLoading);
  const errorQuery = allQueries.find((q) => q.isError);
  const isError = !!errorQuery;
  const error = (errorQuery?.error as Error | undefined) ?? null;

  // ── Derived fields ─────────────────────────────────────────────

  const latestVersion = useMemo<ModelVersion | null>(
    () => pickLatestVersion(versionsQuery.data ?? []),
    [versionsQuery.data],
  );

  const currentAlias = useMemo<ModelAlias | null>(
    () => pickCurrentAlias(aliasesQuery.data ?? [], latestVersion),
    [aliasesQuery.data, latestVersion],
  );

  // modelApi resolution — the only place the two paths diverge in
  // schema sourcing. Keep the branching here so consumers see a
  // unified shape.
  const { modelApi, modelApiSource } = useMemo(
    () => resolveModelApi({
      source,
      runDetail: runDetailQuery.data ?? null,
      latestVersion,
    }),
    [source, runDetailQuery.data, latestVersion],
  );

  // ── Context assembly — null until the minimum data is in ─────
  // We expose a non-null context as soon as the canonical model id
  // resolves; cards handle null latestVersion / currentAlias on their
  // own (those are valid "no version yet" states).

  const context = useMemo<DeploymentContext | null>(() => {
    if (!canonicalModelId) return null;
    return {
      source,
      modelId: canonicalModelId,
      modelName: modelDetailQuery.data?.model?.name ?? null,
      latestVersion,
      currentAlias,
      modelApi,
      modelApiSource,
      runDetail: runDetailQuery.data ?? null,
    };
  }, [
    source, canonicalModelId,
    modelDetailQuery.data?.model?.name,
    latestVersion, currentAlias,
    modelApi, modelApiSource,
    runDetailQuery.data,
  ]);

  return { context, isLoading, isError, error };
}


// ──────────────────────────────────────────────────────────────────
// Pure helpers — exported for unit testing
// ──────────────────────────────────────────────────────────────────


/** Resolve the canonical `ml_registered_models.id`. The Studio
 *  paradigm sometimes passes `project_files.id` as `modelNameOrId`,
 *  in which case the configurations endpoint maps it. Legacy / pre-v2
 *  runs may instead carry the model_id directly on the run row.
 *  Priority: configurations first (most accurate), run.model_id second.
 *  Returns null when neither source resolved a value. */
export function resolveCanonicalModelId(input: {
  configurations: Array<{ id: string; modelId: string }> | undefined;
  runModelId: string | null;
}): string | null {
  const fromConfigs = input.configurations?.[0]?.modelId;
  if (fromConfigs) return fromConfigs;
  return input.runModelId ?? null;
}


/** The Live deployment panel only ever operates on the latest version
 *  on the model. listVersions returns DESC by version, so versions[0]
 *  is canonical. Returns null on an empty list. */
export function pickLatestVersion(
  versions: readonly ModelVersion[],
): ModelVersion | null {
  return versions[0] ?? null;
}


/** Find the alias row currently bound to `latestVersion`. Returns null
 *  when there's no version yet, or when no alias points at it. */
export function pickCurrentAlias(
  aliases: readonly ModelAlias[],
  latestVersion: ModelVersion | null,
): ModelAlias | null {
  if (!latestVersion) return null;
  return aliases.find((a) => a.versionId === latestVersion.id) ?? null;
}


/** Decide where the (inputs / outputs) schema comes from, and produce
 *  the unified ModelApi. The cards downstream don't branch on source.
 *
 *  Priority:
 *    1. Native + run detail present → derive from the run's dataset
 *       snapshot via deriveModelApi.
 *    2. version.signature has any fields → project it via
 *       signatureToModelApi. Fires for external versions AND for a native
 *       source with NO run anchor (runId === '' — a notebook-imported
 *       upload, whose schema lives on the version row, not a run). A
 *       native source WITH a real runId whose snapshot is merely still
 *       loading stays 'undeclared' until the snapshot lands.
 *    3. Otherwise → empty modelApi, source='undeclared'.
 */
export function resolveModelApi(input: {
  source: DeploymentSource;
  runDetail: RunDetailResponse | null;
  latestVersion: ModelVersion | null;
}): { modelApi: ModelApi; modelApiSource: ModelApiSource } {
  const { source, runDetail, latestVersion } = input;
  if (source.kind === 'native' && runDetail) {
    const derived = deriveModelApi(runDetail);
    if (derived) {
      return { modelApi: derived, modelApiSource: 'snapshot' };
    }
  }
  const nativeNoRun = source.kind === 'native' && !source.runId;
  if ((source.kind === 'external' || nativeNoRun) && latestVersion?.signature) {
    const sig = latestVersion.signature;
    const hasFields =
      (sig.inputs?.length ?? 0) > 0 || (sig.outputs?.length ?? 0) > 0;
    if (hasFields) {
      return {
        modelApi: signatureToModelApi(sig),
        modelApiSource: 'version-signature',
      };
    }
  }
  return {
    modelApi: { inputs: [], outputs: [], targetColumn: null },
    modelApiSource: 'undeclared',
  };
}


/** Map a ModelSignature (the wire shape on ml_model_versions) to the
 *  ModelApi shape the cards consume. The two are intentionally
 *  decoupled so the registry can evolve without touching the panel —
 *  here we just project field names + types. */
export function signatureToModelApi(signature: {
  inputs: Array<{ name: string; type: string; nullable?: boolean; optional?: boolean }>;
  outputs: Array<{ name: string; type: string; nullable?: boolean; optional?: boolean }>;
}): ModelApi {
  const toColumn = (
    f: { name: string; type: string; nullable?: boolean; optional?: boolean },
  ): ModelApiColumn => ({
    name: f.name,
    type: f.type,
    nullable: f.nullable ?? f.optional ?? true,
  });
  return {
    inputs: (signature.inputs ?? []).map(toColumn),
    outputs: (signature.outputs ?? []).map(toColumn),
    // External versions don't have a "target column" concept — the
    // schema is symmetric. Cards that read this fall back to "—".
    targetColumn: null,
  };
}
