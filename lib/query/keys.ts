// lib/query/keys.ts
//
// Centralized query key factory for @tanstack/react-query.
//
// Every useQuery / useMutation call in the app MUST reference keys
// from this file — this ensures invalidation is surgical and
// typo-free.
//
// Convention:
//   keys.ml.models.byWorkspace('ws-123')
//   → ['ml', 'models', 'ws-123']
//
//   queryClient.invalidateQueries({ queryKey: keys.ml.models.all })
//   → invalidates ALL model queries across all workspaces
//
// Hierarchical keys allow granular cache control:
//   keys.ml.all          → wipe everything ML-related
//   keys.ml.models.all   → wipe all model queries
//   keys.ml.runs.recent  → wipe only recent-runs for a workspace

export const keys = {
  // ── ML ────────────────────────────────────────────────────────
  ml: {
    all: ['ml'] as const,
    models: {
      all: ['ml', 'models'] as const,
      byWorkspace: (ws: string) => ['ml', 'models', ws] as const,
      detail: (ws: string, name: string) =>
        ['ml', 'models', ws, name] as const,
      checkName: (ws: string, name: string) =>
        ['ml', 'models', ws, 'check-name', name] as const,
    },
    runs: {
      all: ['ml', 'runs'] as const,
      recent: (ws: string) => ['ml', 'runs', ws, 'recent'] as const,
    },
    versions: {
      all: ['ml', 'versions'] as const,
      list: (modelNameOrId: string) =>
        ['ml', 'versions', modelNameOrId] as const,
      byNumber: (modelNameOrId: string, version: number) =>
        ['ml', 'versions', modelNameOrId, version] as const,
    },
    aliases: {
      all: ['ml', 'aliases'] as const,
      list: (modelNameOrId: string) =>
        ['ml', 'aliases', modelNameOrId] as const,
      byAlias: (modelNameOrId: string, alias: string) =>
        ['ml', 'aliases', modelNameOrId, alias] as const,
    },
    tags: {
      all: ['ml', 'tags'] as const,
      forModel: (modelNameOrId: string) =>
        ['ml', 'tags', 'model', modelNameOrId] as const,
      forVersion: (modelNameOrId: string, version: number) =>
        ['ml', 'tags', 'version', modelNameOrId, version] as const,
    },
    inputExample: {
      all: ['ml', 'input-example'] as const,
      forVersion: (modelNameOrId: string, version: number) =>
        ['ml', 'input-example', modelNameOrId, version] as const,
    },
    transitions: {
      all: ['ml', 'transitions'] as const,
      forModel: (modelNameOrId: string) =>
        ['ml', 'transitions', modelNameOrId] as const,
    },
  },

  // ── Notebooks (kernel status, file ops) ───────────────────────
  notebooks: {
    kernelStatus: (notebookId: string) =>
      ['notebooks', notebookId, 'kernel-status'] as const,
  },

  // ── API keys (workspace-scoped sk_live_*) ─────────────────────
  // Mutations on api_keys (create/revoke) invalidate `list` so the
  // picker + manage modal re-fetch and re-render. There's no
  // per-workspace key because every authenticated route reads from
  // its caller's workspace via RLS — adding the workspaceId would
  // just clutter the cache.
  apiKeys: {
    all: ['api-keys'] as const,
    list: ['api-keys', 'list'] as const,
  },

  // ── Future: datasets, ontology, libraries ─────────────────────
  // Uncomment and extend as panels migrate to React Query.
  // datasets: {
  //   all: ['datasets'] as const,
  //   byNotebook: (notebookId: string) => ['datasets', notebookId] as const,
  // },
} as const;
