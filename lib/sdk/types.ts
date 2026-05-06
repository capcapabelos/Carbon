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
 * Per-transaction schema policy. Phase 4 of schema enforcement.
 *
 *   'strict'  — commit fails with SCHEMA_MISMATCH if the staged
 *               rows' inferred column shape doesn't fit
 *               `datasets.schema` (within compatGroup tolerance).
 *               Empty/null declared schema is the bootstrap case:
 *               the first write seeds it from inference.
 *   'evolve'  — commit accepts whatever shape the staged rows
 *               infer to, advances `datasets.schema` accordingly,
 *               and emits a new dataset_schema_versions row with
 *               origin='sdk'. Consumers may be flagged as breaking
 *               by Phase 3e.
 *
 * Default is 'strict' — the safe posture for shared workspaces.
 */
export type SdkValidationMode = 'strict' | 'evolve';

/** Body of POST /api/sdk/v1/datasets/{nameOrId}/transactions. */
export interface OpenTransactionRequest {
  mode: SdkTransactionMode;
  /** Optional. Defaults to 'strict' server-side. */
  validation?: SdkValidationMode;
}

export interface OpenTransactionResponse {
  transactionId: string;
  createdAt: string; // ISO 8601
  mode: SdkTransactionMode;
  validation: SdkValidationMode;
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
  // Validation
  | 'INVALID_INPUT'
  | 'SCHEMA_MISMATCH'
  | 'TRANSACTION_CLOSED'
  | 'NOT_A_FILE_DATASET'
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
  INVALID_INPUT: 400,
  SCHEMA_MISMATCH: 409,
  TRANSACTION_CLOSED: 409,
  NOT_A_FILE_DATASET: 400,
  INTERNAL_ERROR: 500,
};
