# Milestone 1 — ML Module

## 1. Module layout

```
lib/ml/
├── types.ts          — camelCase DTOs + error codes union + request/response shapes
├── errors.ts         — MLError class + translateRpcError
├── api-error.ts      — mlErrorResponse + STATUS_BY_CODE
├── queries.ts        — read helpers + mappers + RPC wrappers
├── resolveContext.ts — tenancy gates (resolveModel, resolveVersion, resolveRun)
├── storage.ts        — streaming upload + signed URL + checksum
└── (no index.ts; explicit imports)
```

Exact replica of the `lib/branches/` anatomy.

---

## 2. DTO contract (`types.ts`)

camelCase DTOs, mirrors of the row-shape but clean.

```ts
// Identity
export interface MLModelDTO {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  frameworkHint: string | null;
  status: 'active' | 'archived';
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

// Versioned artifact
export interface MLModelVersionDTO {
  id: string;
  modelId: string;
  workspaceId: string;
  versionNumber: number;
  adapterClass: string;
  artifactUri: string;
  artifactSizeBytes: number | null;
  artifactChecksum: string | null;
  schemaInput: Record<string, unknown>;
  schemaOutput: Record<string, unknown>;
  status: 'published' | 'archived';
  description: string | null;
  metadata: Record<string, unknown>;
  createdBy: string | null;
  createdAt: string;
}

// Detail view enriches with versions + aliases
export interface MLModelDetailDTO extends MLModelDTO {
  versions: MLModelVersionDTO[];
  aliases: MLModelAliasDTO[];
  versionCount: number;
}

// Error codes — same pattern as BranchErrorCode
export type MLErrorCode =
  | 'MODEL_NOT_FOUND'
  | 'MODEL_NOT_ACTIVE'
  | 'MODEL_NAME_INVALID'
  | 'MODEL_NAME_TAKEN'
  | 'VERSION_NOT_FOUND'
  | 'VERSION_NOT_PUBLISHED'
  | 'VERSION_HAS_ALIASES'
  | 'RUN_NOT_FOUND'
  | 'EXPERIMENT_NOT_FOUND'
  | 'DATASET_NOT_FOUND'
  | 'BRANCH_NOT_FOUND'
  | 'INVALID_INPUT'
  | 'ARTIFACT_TOO_LARGE'
  | 'ARTIFACT_CHECKSUM_MISMATCH'
  | 'ARTIFACT_UPLOAD_FAILED'
  | 'WORKSPACE_MISMATCH'
  | 'INTERNAL_ERROR';

// Request/response shapes — mirror what the RPCs require
export interface RegisterVersionRequest {
  adapterClass: string;
  description?: string;
  schemaInput?: Record<string, unknown>;
  schemaOutput?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  frameworkHint?: string;
  runId?: string;           // link to the run that produced this artifact
  artifactChecksum: string; // sha256 hex precomputed by the SDK
}

export interface RegisterVersionResponse {
  version: MLModelVersionDTO;
  model: MLModelDTO;        // in case the model was just created
}

export interface PromoteAliasRequest {
  alias: string;
  versionNumber: number;
}

export interface ListModelsResponse {
  models: MLModelDTO[];
  hasMore: boolean;
  pagination: { limit: number; offset: number };
}
```

The remaining shapes (runs, metrics, evals, lineage) follow the same mold.

---

## 3. Error catalog

`errors.ts` is almost identical to `lib/branches/errors.ts`, only the namespace changes.

```ts
export class MLError extends Error {
  readonly code: MLErrorCode;
  readonly cause: unknown;
  readonly details: Record<string, unknown> | null;
  // ... constructor identical to BranchError's
}

const RPC_PREFIX_TO_CODE: Array<[string, MLErrorCode]> = [
  ['MODEL_NOT_FOUND',           'MODEL_NOT_FOUND'],
  ['MODEL_NOT_ACTIVE',          'MODEL_NOT_ACTIVE'],
  ['MODEL_NAME_INVALID',        'MODEL_NAME_INVALID'],
  ['VERSION_NOT_FOUND',         'VERSION_NOT_FOUND'],
  ['VERSION_NOT_PUBLISHED',     'VERSION_NOT_PUBLISHED'],
  ['VERSION_HAS_ALIASES',       'VERSION_HAS_ALIASES'],
  ['RUN_NOT_FOUND',             'RUN_NOT_FOUND'],
  ['EXPERIMENT_NOT_FOUND',      'EXPERIMENT_NOT_FOUND'],
  ['DATASET_NOT_FOUND',         'DATASET_NOT_FOUND'],
  ['BRANCH_NOT_FOUND',          'BRANCH_NOT_FOUND'],
  ['INVALID_INPUT',             'INVALID_INPUT'],
];

export function translateRpcError(err: { message?: string | null }): MLError {
  // Same algorithm as translateRpcError in lib/branches/errors.ts
}
```

`api-error.ts`:

```ts
const STATUS_BY_CODE: Record<MLErrorCode, number> = {
  MODEL_NOT_FOUND:            404,
  VERSION_NOT_FOUND:          404,
  RUN_NOT_FOUND:              404,
  EXPERIMENT_NOT_FOUND:       404,
  DATASET_NOT_FOUND:          404,
  BRANCH_NOT_FOUND:           404,
  MODEL_NAME_INVALID:         400,
  MODEL_NAME_TAKEN:           409,
  INVALID_INPUT:              400,
  ARTIFACT_TOO_LARGE:         413,
  ARTIFACT_CHECKSUM_MISMATCH: 422,
  ARTIFACT_UPLOAD_FAILED:     502,
  MODEL_NOT_ACTIVE:           409,
  VERSION_NOT_PUBLISHED:      409,
  VERSION_HAS_ALIASES:        409,
  WORKSPACE_MISMATCH:         403,
  INTERNAL_ERROR:             500,
};
```

`413 ARTIFACT_TOO_LARGE` is the only status code not present in `branches/ontology`, driven by the nature of the payload here.

---

## 4. Read helpers (`queries.ts`)

Pattern identical to `lib/branches/queries.ts`. Each function takes a `SupabaseClient` (RLS or admin) and returns a DTO or `null`.

| Helper | Returns |
|---|---|
| `getModelByName(db, workspaceId, name)` | `MLModelDTO \| null` |
| `getModelById(db, id)` | `MLModelDTO \| null` |
| `getModelDetail(db, id)` | `MLModelDetailDTO \| null` (with versions + aliases inline) |
| `listModels(db, input)` | `{ models, hasMore }` |
| `getVersionByNumber(db, modelId, n)` | `MLModelVersionDTO \| null` |
| `getVersionById(db, id)` | `MLModelVersionDTO \| null` |
| `listVersions(db, modelId, input)` | `{ versions, hasMore }` |
| `listAliasesForModel(db, modelId)` | `MLModelAliasDTO[]` |
| `getRunById(db, id)` | `MLRunDetailDTO \| null` (with params/metrics/tags inline) |
| `listRuns(db, input)` | `{ runs, hasMore }` |
| `listEvaluations(db, versionId)` | `MLEvaluationDTO[]` |
| `listLineage(db, versionId)` | `MLLineageDTO[]` |

Key detail in `getModelDetail`: use PostgREST embeds to avoid N+1.

```ts
const MODEL_DETAIL_COLS =
  'id, workspace_id, name, description, framework_hint, status, ' +
  'created_by, created_at, updated_at, ' +
  'versions:ml_model_versions(id, version_number, adapter_class, status, created_at), ' +
  'aliases:ml_model_aliases(alias, version_id, updated_at)';
```

A single query brings model + versions + aliases. Same trick as `PR_COLS_WITH_BRANCH_NAMES` in branches.

---

## 5. RPC wrappers (`queries.ts`)

One function per RPC. All return the already-mapped DTO and throw `MLError` via `translateRpcError`.

```ts
export async function registerVersion(
  db: SupabaseClient,        // always supabaseAdmin
  input: {
    workspaceId: string;
    modelName: string;
    adapterClass: string;
    artifactUri: string;
    artifactSizeBytes?: number;
    artifactChecksum?: string;
    schemaInput?: Record<string, unknown>;
    schemaOutput?: Record<string, unknown>;
    description?: string;
    metadata?: Record<string, unknown>;
    frameworkHint?: string;
    runId?: string;
    actor: string;
  },
): Promise<MLModelVersionDTO> {
  const { data, error } = await db.rpc('ml_register_version', {
    p_workspace_id:        input.workspaceId,
    p_model_name:          input.modelName,
    p_adapter_class:       input.adapterClass,
    p_artifact_uri:        input.artifactUri,
    p_artifact_size_bytes: input.artifactSizeBytes ?? null,
    p_artifact_checksum:   input.artifactChecksum ?? null,
    p_schema_input:        input.schemaInput ?? {},
    p_schema_output:       input.schemaOutput ?? {},
    p_description:         input.description ?? null,
    p_metadata:            input.metadata ?? {},
    p_framework_hint:      input.frameworkHint ?? null,
    p_run_id:              input.runId ?? null,
    p_actor:               input.actor,
  }).single<MLModelVersionRow>();

  if (error) throw translateRpcError(error);
  if (!data) throw new MLError('INTERNAL_ERROR', 'register_version returned no row');
  return rowToVersion(data);
}
```

Full list: `startRun`, `finalizeRun`, `setRunParams`, `recordRunMetric`, `registerVersion`, `promoteAlias`, `archiveVersion`, `linkTrainingData`, `recordEvaluation`. One per RPC, same pattern.

---

## 6. Resolvers (`resolveContext.ts`)

Three helpers, same pattern as `resolveNotebook.ts`.

```ts
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolveModelInWorkspace(
  db: SupabaseClient,
  ref: string,                 // UUID or name
  ctx: WorkspaceContext,
): Promise<MLModelDTO> {
  const model = UUID_RE.test(ref)
    ? await getModelById(db, ref)
    : await getModelByName(db, ctx.workspaceId, ref);

  if (!model) throw new MLError('MODEL_NOT_FOUND', `model ${ref} not found`);
  if (model.workspaceId !== ctx.workspaceId)
    throw new MLError('WORKSPACE_MISMATCH', 'model belongs to a different workspace');
  return model;
}

export async function resolveVersionInModel(
  db: SupabaseClient,
  modelId: string,
  versionRef: string | number, // version_number (3) or UUID
): Promise<MLModelVersionDTO> {
  if (typeof versionRef === 'number' || /^\d+$/.test(versionRef as string)) {
    const n = Number(versionRef);
    const v = await getVersionByNumber(db, modelId, n);
    if (!v) throw new MLError('VERSION_NOT_FOUND', `v${n} of model ${modelId}`);
    return v;
  }
  const v = await getVersionById(db, versionRef as string);
  if (!v || v.modelId !== modelId)
    throw new MLError('VERSION_NOT_FOUND', `${versionRef} not under model ${modelId}`);
  return v;
}
```

`resolveRunInWorkspace` is analogous: receives a UUID and validates the workspace match.

---

## 7. Storage helper (`storage.ts`)

Three responsibilities: streaming upload, signed URLs, and checksum.

```ts
const READ_TTL_SEC = 300;
const MAX_ARTIFACT_BYTES = 10 * 1024 * 1024 * 1024;  // 10 GB

export async function mintReadSignedUrl(
  supabase: SupabaseClient,
  artifactUri: string,
  ttlSec = READ_TTL_SEC,
): Promise<string> {
  const { data, error } = await supabase.storage
    .from('ml-artifacts')
    .createSignedUrl(artifactUri, ttlSec);
  if (error) throw new MLError('INTERNAL_ERROR', `signed URL mint failed: ${error.message}`);
  return data.signedUrl;
}

/**
 * Streaming upload with checksum verification.
 * Returns { stagedPath, sizeBytes, sha256 } — the caller then calls
 * registerVersion(...) and finally moveStagedToCanonical(...).
 */
export async function stageArtifactUpload(
  supabase: SupabaseClient,
  workspaceId: string,
  body: ReadableStream<Uint8Array>,
  expectedChecksum: string,
): Promise<{ stagedPath: string; sizeBytes: number; sha256: string }> {
  const stagedPath = `${workspaceId}/_pending/${crypto.randomUUID()}/model.bin`;

  // Tee the stream: one branch goes to Storage, the other to the hasher.
  const [s1, s2] = body.tee();
  const hashPromise = computeSha256(s2);

  // Supabase JS supports uploads from Blob/File; for large
  // ReadableStream, use the resumable endpoint directly (TUS protocol).
  const sizeBytes = await uploadStreamToBucket(supabase, 'ml-artifacts', stagedPath, s1);
  const sha256 = await hashPromise;

  if (sizeBytes > MAX_ARTIFACT_BYTES) {
    await supabase.storage.from('ml-artifacts').remove([stagedPath]);
    throw new MLError('ARTIFACT_TOO_LARGE', `${sizeBytes} > ${MAX_ARTIFACT_BYTES}`);
  }

  if (sha256 !== expectedChecksum.toLowerCase()) {
    await supabase.storage.from('ml-artifacts').remove([stagedPath]);
    throw new MLError(
      'ARTIFACT_CHECKSUM_MISMATCH',
      `expected ${expectedChecksum}, got ${sha256}`,
    );
  }

  return { stagedPath, sizeBytes, sha256 };
}

export async function moveStagedToCanonical(
  supabase: SupabaseClient,
  stagedPath: string,
  workspaceId: string,
  modelId: string,
  versionId: string,
): Promise<string> {
  const finalPath = `${workspaceId}/${modelId}/${versionId}/model.bin`;
  const { error } = await supabase.storage.from('ml-artifacts').move(stagedPath, finalPath);
  if (error) throw new MLError('ARTIFACT_UPLOAD_FAILED', `move failed: ${error.message}`);
  return finalPath;
}

async function computeSha256(stream: ReadableStream<Uint8Array>): Promise<string> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const buf = await crypto.subtle.digest('SHA-256', concatChunks(chunks));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
```

`uploadStreamToBucket` is a wrapper helper. Implement it either with `supabase.storage.upload()` directly (for files under ~50MB) or via the TUS resumable endpoint (for larger files).

---

## 8. SDK endpoints (`/api/sdk/v1/ml/*`)

Auth: `authenticateSdkRequest(req)` (kernel JWT, claims `ws/sub/nb/br`). Same pattern as `/api/sdk/v1/datasets/*`.

| Route | Verb | Underlying RPC | Auth |
|---|---|---|---|
| `/experiments` | POST/GET | (POST: insert) / list | Kernel |
| `/runs` | POST | `ml_start_run` | Kernel |
| `/runs/:id/finalize` | POST | `ml_finalize_run` | Kernel |
| `/runs/:id/params` | POST | `ml_set_run_params` | Kernel |
| `/runs/:id/metrics` | POST | `ml_record_run_metric` (single) | Kernel |
| `/runs/:id/metrics/batch` | POST | iter `ml_record_run_metric` (transaction) | Kernel |
| `/models/:nameOrId/versions` | POST | upload + `ml_register_version` + move | Kernel |
| `/models/:nameOrId/versions` | GET | list | Kernel |
| `/versions/:id/lineage` | POST | `ml_link_training_data` | Kernel |
| `/versions/:id/evaluations` | POST | `ml_record_evaluation` | Kernel |
| `/models` | GET | list (discovery) | Kernel |
| `/models/:nameOrId` | GET | detail | Kernel |

---

## 9. UI endpoints (`/api/ml/*`)

Auth: `requirePermission('view'|'write'|'admin')` (Clerk context). Same pattern as `/api/notebooks/*`.

| Route | Verb | Permission | Notes |
|---|---|---|---|
| `/models` | GET | view | List + counts (active/archived) |
| `/models/:nameOrId` | GET | view | Detail with versions + aliases inline |
| `/models/:nameOrId/versions/:n` | GET | view | Version detail with metrics, evals, lineage |
| `/models/:nameOrId/aliases` | POST | write | Promote (body: `{ alias, versionNumber }`) |
| `/models/:nameOrId/versions/:n` | DELETE | write | Archive with aliases guard (`?force=true` admin-only) |
| `/models/:nameOrId` | DELETE | admin | Archive the entire model |
| `/runs` | GET | view | Filters: experiment, modelId, status, branch |
| `/runs/:id` | GET | view | Full detail (params, metrics, tags) |
| `/experiments` | GET | view | List |
| `/models/:nameOrId/predict-url` | GET | view | Returns `{ signedUrl, expiresAt }` for the playground |

---

## 10. Upload flow in detail

The handler for `POST /api/sdk/v1/ml/models/:nameOrId/versions` orchestrates several cascading steps with robust cleanup.

```ts
export async function POST(req: NextRequest, { params }: RouteContext) {
  return withRLSContext(async () => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;

    // The body is multipart: artifact stream + metadata JSON parts.
    // Next 13+ supports this via request.formData(), but for
    // streaming use request.body directly + a TUS-style parser.
    const { metadata, artifactStream } = await parseMultipart(req);

    let stagedPath: string | null = null;
    try {
      // ── 1. Stage upload with checksum verification
      const staged = await stageArtifactUpload(
        supabaseAdmin,
        auth.claims.ws,
        artifactStream,
        metadata.artifactChecksum,
      );
      stagedPath = staged.stagedPath;

      // ── 2. Tenancy gate of the model (if it exists)
      const { nameOrId } = await params;
      // Don't throw if it doesn't exist — the RPC creates it on-the-fly.

      // ── 3. RPC: register_version. Creates the row + returns the ID.
      const version = await registerVersion(supabaseAdmin, {
        workspaceId:        auth.claims.ws,
        modelName:          nameOrId,                 // text path; UUID is also valid
        adapterClass:       metadata.adapterClass,
        artifactUri:        staged.stagedPath,        // temporary for now
        artifactSizeBytes:  staged.sizeBytes,
        artifactChecksum:   staged.sha256,
        schemaInput:        metadata.schemaInput,
        schemaOutput:       metadata.schemaOutput,
        description:        metadata.description,
        metadata:           metadata.metadata,
        frameworkHint:      metadata.frameworkHint,
        runId:              metadata.runId,
        actor:              auth.claims.sub,
      });

      // ── 4. Move artifact to the canonical path
      const finalPath = await moveStagedToCanonical(
        supabaseAdmin,
        staged.stagedPath,
        auth.claims.ws,
        version.modelId,
        version.id,
      );
      stagedPath = null;  // moved, no cleanup needed

      // ── 5. Update artifact_uri to the canonical path
      await supabaseAdmin
        .from('ml_model_versions')
        .update({ artifact_uri: finalPath })
        .eq('id', version.id);

      // ── 6. Re-fetch for canonical DTO
      const fresh = await getVersionById(supabaseRLS, version.id);
      const model = await getModelById(supabaseRLS, version.modelId);

      const res: RegisterVersionResponse = {
        version: fresh!,
        model:   model!,
      };
      return NextResponse.json(res, { status: 201 });

    } catch (err) {
      // Cleanup of the staged artifact on any post-upload error
      if (stagedPath) {
        await supabaseAdmin.storage.from('ml-artifacts')
          .remove([stagedPath])
          .catch(() => { /* swallow — already erroring out */ });
      }
      return mlErrorResponse(err);
    }
  });
}
```

### Why this order

- **Staging first**, because without a valid artifact there is no point creating the row.
- **RPC afterwards**, because `version_id` is determined by the DB (gap-free numbering).
- **Move post-RPC**, because the canonical path includes `version_id`.
- **Final UPDATE**, because the row was created with the temporary path.

### Failure modes covered

- **Checksum mismatch** → 422, staged file is removed.
- **RPC failure** (e.g. archived model) → staged file is removed.
- **Move failure** (rare, Storage-level) → staged file is removed; row remains with the temporary path and is later collected by the reaper or a manual job.

---

## 11. Testing checkpoints

Add tests as you progress, not at the end.

| Milestone point | Minimum test |
|---|---|
| After `lib/ml/queries.ts` | `getModelByName` returns the correct row, `null` when RLS hides it |
| After `resolveContext.ts` | `WORKSPACE_MISMATCH` when a user from `ws-A` requests a model from `ws-B` |
| After `storage.ts` | Checksum mismatch triggers `ARTIFACT_CHECKSUM_MISMATCH` |
| After endpoint `POST /versions` | Happy path uploads artifact + creates version + cleans up old staged paths |
| After UI endpoint `POST /aliases` | Promote to non-existent alias is UPSERT (creates); promote to archived returns `VERSION_NOT_PUBLISHED` |
| Cross-cutting | Two concurrent registers of the same model yield `version_number=1` and `version_number=2`, no collision |
