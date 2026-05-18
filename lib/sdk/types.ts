// lib/sdk/types.ts
//
// Wire-level types for the `node.transforms` SDK API (v1). Phase 0 —
// types only; handlers land in Phase 2/3. The full design lives in
// docs/sdk-v1-contract.md; this file is the typed surface that the
// future Next.js routes will import to keep their request/response
// shapes honest.
//
// Naming convention: every shape is exported and prefixed by the
// feature area (`Whoami`, `DatasetSchema`, `Transaction`...). Future
// `/api/sdk/v2/...` types will live next to these with a `V2` suffix
// when they diverge.

// ─────────────────────────────────────────────────────────────────
// Auth
// ─────────────────────────────────────────────────────────────────

/**
 * Claims carried by the kernel JWT, signed with HS256 by
 * `NODE_SDK_SIGNING_KEY`. Issued by the Hub via
 * POST /api/sdk/internal/mint-kernel-token at named-server spawn.
 */
export interface KernelTokenClaims {
  /** Clerk user_id of the artifact owner. */
  sub: string;
  /** Workspace this kernel is bound to. */
  ws: string;
  /** Notebook artifact UUID (= named server name). */
  nb: string;
  /** Active branch UUID at the time the kernel was spawned.
   *  Optional — absent for legacy tokens (pre-branch era); handlers
   *  fall back to the workspace's default branch (main) when missing.
   *  Set by the Hub's pre_spawn_hook from a fresh Supabase query
   *  against `notebooks.current_branch_id`. */
  br?: string;
  /** Issued-at, seconds since epoch. */
  iat: number;
  /** Expires-at, seconds since epoch. */
  exp: number;
  /** Issuer — always "node-platform". */
  iss: 'node-platform';
  /** Audience — always "node-sdk". */
  aud: 'node-sdk';
}

/** Body of POST /api/sdk/internal/mint-kernel-token. */
export interface MintKernelTokenRequest {
  workspaceId: string;
  notebookId: string;
  userId: string;
  /** Optional, defaults to 86400 (24h). Capped server-side. */
  ttlSec?: number;
  /** Active branch UUID from notebooks.current_branch_id.
   *  Optional — when absent, the minted token carries no `br` claim
   *  and SDK handlers fall back to the workspace's default branch. */
  branchId?: string;
}

export interface MintKernelTokenResponse {
  token: string;
  expiresAt: string; // ISO 8601
}

/** Response of GET /api/sdk/v1/whoami. */
export interface WhoamiResponse {
  workspaceId: string;
  notebookId: string;
  userId: string;
  expiresAt: string; // ISO 8601
  /** Active branch UUID baked into this kernel's JWT.
   *  `null` when the token was minted without a branch context
   *  (legacy kernel or workspace that never created branches). */
  branchId: string | null;
}

// ─────────────────────────────────────────────────────────────────
// Datasets — schema + reads
// ─────────────────────────────────────────────────────────────────

/**
 * Canonical column type, see §8 of the SDK contract for pandas /
 * polars mappings. The SDK does its own conversion; the wire stays
 * JSON-serializable scalars + nested structures for `json`.
 */
export type SdkColumnType =
  | 'text'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'timestamp'
  | 'json';

export interface SdkColumn {
  name: string;
  type: SdkColumnType;
  nullable: boolean;
}

/** Response of GET /api/sdk/v1/datasets/{nameOrId}/schema. */
export interface DatasetSchemaResponse {
  id: string;
  name: string;
  workspaceId: string;
  columns: SdkColumn[];
  rowCount: number;
  /** `null` when the dataset has never been written. */
  currentTransactionId: string | null;
  /** ISO 8601 of the most recent SDK commit (or backfilled polling
   *  sync at migration time). `null` when no commit has happened. */
  lastCommittedAt: string | null;
}

/** Each row is a record keyed by column name. */
export type DatasetRow = Record<string, unknown>;

/** Response of GET /api/sdk/v1/datasets/{nameOrId}/rows. */
export interface DatasetRowsResponse {
  id: string;
  name: string;
  schema: SdkColumn[];
  rows: DatasetRow[];
  rowCount: number;
  hasMore: boolean;
  /** Transaction the rows were read from — useful for read-then-write
   *  workflows that want to detect mid-flight conflicts later. */
  transactionId: string;
  pagination: {
    limit: number;
    offset: number;
  };
}

// ─────────────────────────────────────────────────────────────────
// Datasets — non-tabular files
// ─────────────────────────────────────────────────────────────────

/** One entry of a non-tabular (`content_type='file'`) dataset's
 *  manifest. Each uploaded file is one row in `dataset_rows` with
 *  this shape; the kernel reads it via `Dataset.files().list()` and
 *  downloads the bytes via the signed URL. */
export interface DatasetFileEntry {
  filename: string;
  sizeBytes: number;
  mimeType: string | null;
  /** Short-lived signed URL (~10 min) the kernel can GET to fetch
   *  the bytes. Re-issued on every call to /files; the kernel never
   *  caches it across calls. */
  downloadUrl: string;
  /** Seconds until the signed URL stops working. */
  expiresIn: number;
  uploadedAt: string;
}

/** Response of GET /api/sdk/v1/datasets/{nameOrId}/files. Only valid
 *  for datasets with `content_type='file'`; others return 400
 *  NOT_A_FILE_DATASET. */
export interface DatasetFilesResponse {
  id: string;
  name: string;
  files: DatasetFileEntry[];
}

/** Response of POST /api/sdk/v1/datasets/{nameOrId}/files/upload.
 *
 *  The endpoint handles three cases:
 *    a) content_type='file'   → append/replace the file in the
 *                                manifest (idempotent on filename).
 *    b) content_type='table' + row_count=0 → convert the dataset to
 *                                'file' (seed manifest schema, emit
 *                                a new schema version with origin='sdk'),
 *                                then store the file.
 *    c) content_type='table' + row_count>0 → 400 NOT_A_FILE_DATASET
 *                                (would discard tabular rows).
 *
 *  `converted` is true on path (b); the SDK can surface a one-time
 *  notice to the user. `replaced` is true if the filename already
 *  existed in the manifest and we overwrote it.
 */
export interface FileUploadResponse {
  file: {
    filename: string;
    sizeBytes: number;
    mimeType: string | null;
    storagePath: string;
    uploadedAt: string;
  };
  totalFiles: number;
  totalSizeBytes: number;
  converted: boolean;
  replaced: boolean;
}

// ─────────────────────────────────────────────────────────────────
// Datasets — version history
// ─────────────────────────────────────────────────────────────────

/** One committed transaction in a dataset's history. The SDK exposes
 *  these via `Dataset.versions()`; the canonical use case is the
 *  notebook user inspecting which write produced the data they're
 *  reading, or rolling back to a prior commit (rollback is reserved
 *  for a future release). */
export interface DatasetVersion {
  transactionId: string;
  createdAt: string;   // ISO 8601 — when the txn was opened
  committedAt: string; // ISO 8601 — when it was committed
  /** Clerk user_id of whoever opened the transaction. `null` for
   *  rows backfilled at migration time (pre-SDK syncs). */
  createdBy: string | null;
  rowCount: number;
  mode: SdkTransactionMode;
}

/** Response of GET /api/sdk/v1/datasets/{nameOrId}/versions?limit=&offset=. */
export interface DatasetVersionsResponse {
  versions: DatasetVersion[];
  hasMore: boolean;
  pagination: {
    limit: number;
    offset: number;
  };
}

// ─────────────────────────────────────────────────────────────────
// Datasets — transactional writes
// ─────────────────────────────────────────────────────────────────

/** Reserved enum — v1 only accepts 'replace'. 'append' rejects 400. */
export type SdkTransactionMode = 'replace' | 'append';

/**
 * Per-transaction schema policy. Phase 4 of schema enforcement +
 * Phase 3.1 hardening (strict-full).
 *
 *   'strict'      — commit fails with SCHEMA_MISMATCH if the staged
 *                   rows' inferred column shape (sampled from the
 *                   first 200 rows) doesn't fit `datasets.schema`
 *                   (within compatGroup tolerance). Fast; default.
 *
 *   'strict-full' — same as 'strict' AND additionally every staged
 *                   row is verified server-side against the inferred
 *                   shape via sdk_validate_staged_full. Catches
 *                   mid-write type drift the 200-row sample misses.
 *                   Slower but exhaustive — opt in for high-stakes
 *                   pipelines.
 *
 *   'evolve'      — commit accepts whatever shape the staged rows
 *                   infer to, advances `datasets.schema` accordingly,
 *                   and emits a new dataset_schema_versions row with
 *                   origin='sdk'. Consumers may be flagged as
 *                   breaking by Phase 3e.
 *
 * Default is 'strict' — the safe posture for shared workspaces.
 */
export type SdkValidationMode = 'strict' | 'strict-full' | 'evolve';

/** Body of POST /api/sdk/v1/datasets/{nameOrId}/transactions. */
export interface OpenTransactionRequest {
  mode: SdkTransactionMode;
  /** Optional. Defaults to 'strict' server-side. */
  validation?: SdkValidationMode;
  /**
   * Optimistic-lock pin. When set, the server stores it on the txn
   * row and the commit RPC refuses to swap if the dataset's
   * `current_transaction_id` no longer equals this value (another
   * commit slipped in between this kernel's read and write).
   *
   * Use ``null`` or omit for "I don't care, clobber whatever's there"
   * — the legacy (and default) behaviour.
   *
   * Use the empty string ``""`` to pin "the dataset must still be
   * never-committed" (server stores NULL but rejects any non-null
   * observed value). Reserved; SDK does not emit this today.
   */
  expectedCurrentTransactionId?: string | null;
}

export interface OpenTransactionResponse {
  transactionId: string;
  createdAt: string; // ISO 8601
  mode: SdkTransactionMode;
  validation: SdkValidationMode;
  /** Echo of the optimistic-lock value the txn was opened with.
   *  ``null`` when the kernel didn't pin a base. */
  expectedCurrentTransactionId: string | null;
}

/**
 * Detail payload that accompanies a SCHEMA_MISMATCH commit response.
 * The shapes are exposed verbatim so the Python SDK can surface
 * specific column-level errors instead of a vague "schema didn't
 * match".
 */
export interface SchemaMismatchDetails {
  /** Columns present in the staged rows that aren't declared. */
  extraColumns: string[];
  /** Columns declared as non-nullable that the staged rows omit. */
  missingRequired: string[];
  /** Columns whose inferred type crosses compatGroups vs declared. */
  typeMismatches: Array<{
    column: string;
    declared: string;
    received: string;
  }>;
}

/** Body of POST .../transactions/{txnId}/rows. */
export interface AppendRowsRequest {
  rows: DatasetRow[];
}

export interface AppendRowsResponse {
  transactionId: string;
  rowsWritten: number;
  /** Cumulative count for this in-flight transaction. */
  totalSoFar: number;
}

/** Response of POST .../transactions/{txnId}/commit. */
export interface CommitTransactionResponse {
  transactionId: string;
  committedAt: string;
  totalRows: number;
  /** Previous current-transaction-id, useful for rollback diagnostics. */
  previousTransactionId: string | null;
  /** ID of the dataset_schema_versions row this commit produced, if
   *  any. ``null`` for steady-state strict commits that don't advance
   *  the schema; populated on bootstrap (first write to a dataset)
   *  and on evolve-mode commits whose inferred shape diverges from
   *  the current head. */
  schemaVersionId: string | null;
  /** Monotonic version counter on the dataset's schema lineage.
   *  Mirrors ``dataset_schema_versions.version_number``. */
  schemaVersionNumber: number | null;
  /** ``true`` iff this commit emitted a NEW schema version (i.e. the
   *  inferred shape differed from the current head). ``false`` when
   *  ``record_dataset_schema_version`` short-circuited because the
   *  shape was identical, or when no schema advance was attempted. */
  schemaVersionIsNew: boolean;
}

/** Response of POST .../transactions/{txnId}/abort. */
export interface AbortTransactionResponse {
  aborted: true;
  rowsDiscarded: number;
}

// ─────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────

/**
 * Stable error codes the SDK matches on. Adding a new code is a
 * MINOR version bump; renaming/removing one is a MAJOR (breaks
 * existing notebooks that catch on the code).
 */
export type SdkErrorCode =
  // Auth (4xx)
  | 'AUTH_TOKEN_MISSING'
  | 'AUTH_TOKEN_INVALID'
  | 'AUTH_TOKEN_EXPIRED'
  | 'PLATFORM_TOKEN_INVALID'
  // Authorization
  | 'WORKSPACE_MISMATCH'
  | 'ROLE_FORBIDDEN'
  // Resource
  | 'DATASET_NOT_FOUND'
  | 'TRANSACTION_NOT_FOUND'
  /** Branch UUID from the JWT's `br` claim does not exist in
   *  `workspace_branches`. */
  | 'BRANCH_NOT_FOUND'
  /** Branch exists but is not in `active` state (archived, merged).
   *  SDK reads and writes are rejected — the user must checkout a
   *  different branch or restore this one first. */
  | 'BRANCH_NOT_ACTIVE'
  // Validation
  | 'INVALID_INPUT'
  | 'SCHEMA_MISMATCH'
  | 'TRANSACTION_CLOSED'
  | 'NOT_A_FILE_DATASET'
  /** Optimistic-lock failure on commit. The kernel pinned an
   *  expected base via ``expectedCurrentTransactionId`` at open time
   *  and another commit moved the dataset since. The txn stays open
   *  — the SDK can either ``abort()`` and retry against the new base,
   *  or surface the conflict to the user. */
  | 'STALE_BASE'
  /** Same Idempotency-Key was used with a different request body.
   *  The cached response cannot be safely replayed for a request
   *  that doesn't match. Caller bug — fix the key or the body. */
  | 'IDEMPOTENCY_CONFLICT'
  /** SDK version below the server-side minimum. Returned alongside
   *  HTTP 426. The client must upgrade before the request can be
   *  served. Versions above MIN but below the deprecation floor
   *  receive a warning header (X-Node-SDK-Status: deprecated) but
   *  the request still succeeds. */
  | 'UPGRADE_REQUIRED'
  // Server-side
  | 'INTERNAL_ERROR';

export interface SdkErrorResponse {
  error: SdkErrorCode;
  message: string;
}

/** Map error codes to canonical HTTP statuses for handlers to use. */
export const SDK_ERROR_STATUS: Record<SdkErrorCode, number> = {
  AUTH_TOKEN_MISSING: 401,
  AUTH_TOKEN_INVALID: 401,
  AUTH_TOKEN_EXPIRED: 401,
  PLATFORM_TOKEN_INVALID: 401,
  WORKSPACE_MISMATCH: 403,
  ROLE_FORBIDDEN: 403,
  DATASET_NOT_FOUND: 404,
  TRANSACTION_NOT_FOUND: 404,
  BRANCH_NOT_FOUND: 404,
  BRANCH_NOT_ACTIVE: 409,
  INVALID_INPUT: 400,
  SCHEMA_MISMATCH: 409,
  TRANSACTION_CLOSED: 409,
  STALE_BASE: 409,
  IDEMPOTENCY_CONFLICT: 409,
  UPGRADE_REQUIRED: 426,
  NOT_A_FILE_DATASET: 400,
  INTERNAL_ERROR: 500,
};


// ─────────────────────────────────────────────────────────────────
// Datasets — file batches (Phase 2.2 cross-file atomicity)
// ─────────────────────────────────────────────────────────────────

/** Body of POST /api/sdk/v1/datasets/{nameOrId}/files/batches. */
export interface OpenFileBatchRequest {
  /** When ``true``, committing a batch over a pristine tabular
   *  dataset (content_type='table', row_count=0) flips it to
   *  ``'file'`` and seeds the manifest schema. Mirrors the legacy
   *  /files/upload pristine-conversion path; opt-in here so the
   *  caller declares its intent up-front (and a typo on the dataset
   *  ref doesn't silently rewrite the wrong dataset).
   *
   *  Defaults to ``false`` — the batch will reject with
   *  NOT_A_FILE_DATASET on commit if the dataset isn't already
   *  ``content_type='file'``. */
  intentConvertPristine?: boolean;
}

export interface OpenFileBatchResponse {
  batchId: string;
  createdAt: string;
  intentConvertPristine: boolean;
}

/** Response of POST /files/batches/{id}/upload (multipart). Echoes
 *  the same per-file metadata the legacy single-file upload returns,
 *  plus the running batch totals so the SDK can show progress. */
export interface FileBatchUploadResponse {
  batchId: string;
  file: {
    filename: string;
    sizeBytes: number;
    mimeType: string | null;
    storagePath: string;
    uploadedAt: string;
  };
  /** ``true`` if this filename was added to the batch staging for
   *  the first time, ``false`` if the upload overwrote a previously
   *  staged file with the same name. */
  isNewInBatch: boolean;
  totalFilesInBatch: number;
  totalBytesInBatch: number;
}

/** Response of POST /files/batches/{id}/commit. Atomic across all
 *  staged files; either every manifest entry lands or none do (and
 *  on rejection the batch stays ``open`` for abort + cleanup). */
export interface CommitFileBatchResponse {
  batchId: string;
  committedAt: string;
  /** Total files in the dataset's manifest after commit (not just
   *  those added by this batch — the legacy single-file path may
   *  have added others between batch open and commit). */
  totalFiles: number;
  totalSizeBytes: number;
  /** ``true`` when this commit promoted a pristine tabular dataset
   *  to ``content_type='file'``. */
  converted: boolean;
  /** Populated when the commit emitted a new schema version (always
   *  on conversion; otherwise null). */
  schemaVersionId: string | null;
  schemaVersionIsNew: boolean;
}

export interface AbortFileBatchResponse {
  aborted: true;
  /** Storage paths the batch had staged. The handler attempts to
   *  delete them best-effort before responding; this list is
   *  informational so the SDK can log what was discarded. */
  storagePathsDiscarded: string[];
}


// ─────────────────────────────────────────────────────────────────
// Healthz — workspace-scoped (Phase 2.4)
// ─────────────────────────────────────────────────────────────────

export interface WorkspaceHealthCheck {
  check: string;
  ok: boolean;
  detail: string;
  count: number;
}

/** Response of GET /api/sdk/v1/healthz/workspace. Same shape as the
 *  /healthz/strict response so the SDK can use the same parser
 *  (NodeWorkspaceHealthError carries the failed checks list). */
export interface WorkspaceHealthResponse {
  ok: boolean;
  workspaceId: string;
  checks: WorkspaceHealthCheck[];
  failed: string[];
}


// ─────────────────────────────────────────────────────────────────
// Wire identity / versioning constants (Phase 2.3)
// ─────────────────────────────────────────────────────────────────
//
// Headers + status values that flow on every /api/sdk/* request.
// Re-exported from instrumentation so handlers and the version
// checker share one source of truth.

export const SDK_HEADER_REQUEST_ID  = 'x-request-id';
export const SDK_HEADER_SDK_VERSION = 'x-node-sdk';
export const SDK_HEADER_API_VERSION = 'x-node-api';
export const SDK_HEADER_SDK_STATUS  = 'x-node-sdk-status';
export const SDK_HEADER_IDEMPOTENCY_KEY    = 'idempotency-key';
export const SDK_HEADER_IDEMPOTENCY_STATUS = 'idempotency-key-status';

export type SdkVersionStatus = 'ok' | 'deprecated' | 'blocked';
export type IdempotencyStatus = 'stored' | 'replayed' | 'conflict';
