// lib/graphs/persistence.ts
/**
 * Graph persistence client.
 *
 * Tiny typed wrapper around /api/graphs. Two reasons it lives here
 * and not inline in the sidebar:
 *
 *   1. Reusability — the canvas state autosave (nodes, edges,
 *      viewport) will need the exact same primitives. Centralising
 *      them now means the autosave inherits abort handling, error
 *      shape and the GraphRow type for free.
 *
 *   2. Contract surface — the JSONB shape of `config` and `state`
 *      lives in the SQL comments today. Defining the TS types here
 *      promotes that contract into code so refactors are checked.
 *
 * Both helpers accept an AbortSignal so callers can preempt an
 * in-flight request when a newer one supersedes it (latest-wins).
 *
 * @module lib/graphs/persistence
 */

// ============================================================================
// Types — mirror the columns of the `graphs` table.
// ============================================================================

/** Bootstrapping mode picked in GraphEmptyState. NULL until first pick. */
export type GraphStartMode = 'manual' | 'schema' | 'ai';

export interface GraphRow {
  id: string;
  user_id: string;
  project_id: string | null;
  file_id: string;
  credential_id: string | null;
  service: string | null;
  start_mode: GraphStartMode | null;
  config: GraphConfig;
  state: GraphState;
  created_at: string;
  updated_at: string;
}

/**
 * Canvas paradigm config — low-frequency writes.
 *
 * Open shape (`[key: string]: unknown`) so adding a new knob in the
 * canvas doesn't require touching this file. The named members are
 * the contract that already exists; everything else is forward-
 * compatible payload.
 */
export interface GraphConfig {
  force?: {
    gravity?: number;
    scaling?: number;
    edgeWeight?: number;
    friction?: number;
  };
  onion?: {
    enabled?: boolean;
    minLayer?: number;
  };
  view?: {
    clickToAdd?: boolean;
    expandedTypes?: string[];
  };
  /** Tables the user has pinned from the data-source sidebar. */
  selectedTables?: string[];
  [key: string]: unknown;
}

/**
 * Canvas content / state — high-frequency writes (autosave).
 * Same open-shape contract as GraphConfig.
 */
export interface GraphState {
  nodes?: Array<{
    id: string;
    x: number;
    y: number;
    type?: string;
    label?: string;
    attrs?: Record<string, unknown>;
  }>;
  edges?: Array<{
    id: string;
    source: string;
    target: string;
    type?: string;
    attrs?: Record<string, unknown>;
  }>;
  viewport?: { x: number; y: number; zoom: number };
  collapsedGroups?: string[];
  [key: string]: unknown;
}

/** Body shape for PATCH /api/graphs. All fields optional except identity. */
export interface GraphPatch {
  userId: string;
  fileId: string;
  credentialId?: string | null;
  service?: string | null;
  startMode?: GraphStartMode | null;
  config?: GraphConfig;
  state?: GraphState;
}

export interface RequestOptions {
  signal?: AbortSignal;
}

// ============================================================================
// Helpers
// ============================================================================

/** Distinguish "request was aborted by us" from real failures. */
export function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: string }).name === 'AbortError'
  );
}

async function readError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.error === 'string') return body.error;
  } catch {
    // ignore — fall back to status
  }
  return `HTTP ${res.status}`;
}

// ============================================================================
// API
// ============================================================================

/**
 * Load the graphs row for a given graph instance. Returns null when
 * the row hasn't been created yet (first open of a graph) — that is
 * NOT an error.
 */
export async function loadGraph(
  userId: string,
  fileId: string,
  options: RequestOptions = {},
): Promise<GraphRow | null> {
  const url =
    `/api/graphs?userId=${encodeURIComponent(userId)}` +
    `&fileId=${encodeURIComponent(fileId)}`;

  const res = await fetch(url, {
    signal: options.signal,
    // User-specific, mutable data — never cache.
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(await readError(res));
  }

  const data = await res.json();
  return (data?.graph ?? null) as GraphRow | null;
}

/**
 * Upsert a partial graph payload. Send only the fields you want to
 * change — omitted fields are left untouched on existing rows
 * (PostgREST merge-duplicates semantics, see
 * /api/graphs/route.ts PATCH handler).
 *
 * Throws on network/HTTP/server errors. Callers should catch with
 * `isAbortError` to ignore preemption.
 */
export async function patchGraph(
  patch: GraphPatch,
  options: RequestOptions = {},
): Promise<GraphRow> {
  const res = await fetch('/api/graphs', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
    signal: options.signal,
  });

  if (!res.ok) {
    throw new Error(await readError(res));
  }

  const data = await res.json();
  return data.graph as GraphRow;
}

// ============================================================================
// Catalog helpers
// ============================================================================

// Re-export catalog types so consumers only need one import.
export type {
  CompiledCatalog,
  CatalogStatus,
  Diagnostic,
  ValidationResult,
} from './catalog-types';

/**
 * Load the compiled catalog for a graph. Returns null when no
 * compilation has ever been run.
 */
export async function loadCatalog(
  graphId: string,
  userId: string,
  options: RequestOptions = {},
): Promise<import('./catalog-types').CompiledCatalog | null> {
  const url =
    `/api/graphs/catalog?graphId=${encodeURIComponent(graphId)}` +
    `&userId=${encodeURIComponent(userId)}`;

  const res = await fetch(url, {
    signal: options.signal,
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(await readError(res));
  }

  const data = await res.json();
  return (data?.catalog ?? null) as import('./catalog-types').CompiledCatalog | null;
}

/**
 * Trigger the full extract → validate → compile pipeline.
 * Returns the compiled catalog (status may be 'valid' or 'invalid').
 */
export async function compileCatalog(
  graphId: string,
  userId: string,
  options: RequestOptions = {},
): Promise<import('./catalog-types').CompiledCatalog> {
  const res = await fetch('/api/graphs/catalog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ graphId, userId }),
    signal: options.signal,
  });

  if (!res.ok) {
    throw new Error(await readError(res));
  }

  const data = await res.json();
  return data.catalog as import('./catalog-types').CompiledCatalog;
}

/**
 * Run validation only (no catalog persist, no index creation).
 * Fast feedback loop for the UI.
 */
export async function validateCatalog(
  graphId: string,
  userId: string,
  options: RequestOptions = {},
): Promise<import('./catalog-types').ValidationResult> {
  const res = await fetch('/api/graphs/catalog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ graphId, userId, action: 'validate' }),
    signal: options.signal,
  });

  if (!res.ok) {
    throw new Error(await readError(res));
  }

  return (await res.json()) as import('./catalog-types').ValidationResult;
}
