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
  },

  // ── Notebooks (kernel status, file ops) ───────────────────────
  notebooks: {
    kernelStatus: (notebookId: string) =>
      ['notebooks', notebookId, 'kernel-status'] as const,
  },

  // ── Future: datasets, ontology, libraries ─────────────────────
  // Uncomment and extend as panels migrate to React Query.
  // datasets: {
  //   all: ['datasets'] as const,
  //   byNotebook: (notebookId: string) => ['datasets', notebookId] as const,
  // },
} as const;
