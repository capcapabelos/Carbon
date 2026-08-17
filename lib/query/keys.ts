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

export const keys = {
  // ── ML ────────────────────────────────────────────────────────
  ml: {
    all: ['ml'] as const,
    models: {
      all: ['ml', 'models'] as const,
      byOrigin: (origin: string) => ['ml', 'models', 'origin', origin] as const,
      byWorkspace: (ws: string) => ['ml', 'models', ws] as const,
      detail: (ws: string, name: string) =>
        ['ml', 'models', ws, name] as const,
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
    transitions: {
      all: ['ml', 'transitions'] as const,
      forModel: (modelNameOrId: string) =>
        ['ml', 'transitions', modelNameOrId] as const,
    },
    // Training runs (Phase 3: API endpoints, Phase 4.1: hooks).
    // `list(filters)` keys on the filter shape so two callers with
    // distinct filters cache independently.
    runs: {
      all: ['ml', 'runs'] as const,
      list: (filters: { status?: string | null; limit?: number; modelId?: string | null } = {}) =>
        [
          'ml',
          'runs',
          'list',
          filters.status ?? null,
          filters.limit ?? 50,
          filters.modelId ?? null,
        ] as const,
      detail: (runId: string) => ['ml', 'runs', 'detail', runId] as const,
      events: (runId: string) => ['ml', 'runs', 'events', runId] as const,
      artifact: (runId: string, artifactId: string) =>
        ['ml', 'runs', 'artifact', runId, artifactId] as const,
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

  // ── Organization members (Governance › Users) ─────────────────
  members: {
    all: ['org-members'] as const,
    list: ['org-members', 'list'] as const,
  },

  // ── Warehouse (catalog explorer) ───────────────────────────────
  warehouse: {
    all: ['warehouse'] as const,
    tree: ['warehouse', 'tree'] as const,
    item: (datasetId: string) => ['warehouse', 'item', datasetId] as const,
    sample: (datasetId: string, limit: number) =>
      ['warehouse', 'sample', datasetId, limit] as const,
    favorites: ['warehouse', 'favorites'] as const,
    connectionDiscovery: (credentialId: string) =>
      ['warehouse', 'connection-discovery', credentialId] as const,
  },

  // ── Plano de permisos (Governance › Roles) ────────────────────
  // Las cinco tablas de la cadena de Polaris se invalidan JUNTAS bajo `all`: atar un
  // paquete cambia los privilegios efectivos de un rol y a quién arrastra, así que
  // invalidar sólo la lista tocada dejaría la pantalla diciendo medias verdades.
  governance: {
    all: ['governance'] as const,
    principalRoles: ['governance', 'principal-roles'] as const,
    catalogRoles: ['governance', 'catalog-roles'] as const,
    bindings: ['governance', 'catalog-role-bindings'] as const,
    members: ['governance', 'principal-role-members'] as const,
    grants: ['governance', 'grants'] as const,
  },

  // ── Future: datasets, ontology, libraries ─────────────────────
  // Uncomment and extend as panels migrate to React Query.
  // datasets: {
  //   all: ['datasets'] as const,
  //   byNotebook: (notebookId: string) => ['datasets', notebookId] as const,
  // },
} as const;
