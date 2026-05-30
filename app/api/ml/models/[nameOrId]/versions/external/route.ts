// app/api/ml/models/[nameOrId]/versions/external/route.ts
//
// POST /api/ml/models/:nameOrId/versions/external
//   body: {
//     external_config: {
//       url: string,                     // required
//       method?: 'POST' | 'GET',         // default 'POST'
//       auth_type?: 'bearer' | 'basic',  // null/undefined = no auth
//       auth_token?: string,             // required when auth_type is set
//       headers?: Record<string, string> // custom headers
//     },
//     description?: string,
//   }
//   → 201 { version, model }
//   → 400 invalid_external_config
//   → 404 model_not_found
//
// Purpose: register a new version that proxies inference to a user-
// hosted predict endpoint. No artifact upload; the registry row stores
// the external_config and the /predict route resolves it at request
// time.
//
// This is the UI counterpart to the (multipart) SDK upload route; the
// container-endpoint connect modal POSTs here. Auth is the regular
// Clerk session — workspace inferred from the session, not the request.

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  ModelNotFoundError,
  createModel,
  getModelByName,
  nextVersionNumber,
  registerVersionWithNumber,
  registryErrorResponse,
  type ExternalConfig,
} from '@/lib/ml/registry';
import {
  UnsafeExternalUrlError,
  validateExternalUrl,
} from '@/lib/ml/registry/external-url-guard';

const MAX_RACE_ATTEMPTS = 5;


export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'invalid_json', message: 'Request body must be valid JSON.' },
        { status: 400 },
      );
    }

    // ── 1. Validate external_config ────────────────────────────────
    const cfgRaw = body?.external_config;
    if (!cfgRaw || typeof cfgRaw !== 'object' || Array.isArray(cfgRaw)) {
      return NextResponse.json(
        {
          error: 'invalid_external_config',
          message: 'external_config must be an object.',
        },
        { status: 400 },
      );
    }
    const url = typeof cfgRaw.url === 'string' ? cfgRaw.url.trim() : '';
    if (!url) {
      return NextResponse.json(
        {
          error: 'invalid_external_config',
          message: 'external_config.url is required.',
        },
        { status: 400 },
      );
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      return NextResponse.json(
        {
          error: 'invalid_external_config',
          message: `external_config.url is not a valid URL: ${url}`,
        },
        { status: 400 },
      );
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return NextResponse.json(
        {
          error: 'invalid_external_config',
          message: `external_config.url must use http:// or https://.`,
        },
        { status: 400 },
      );
    }

    // EH-1.2 — SSRF guard. Blocks IP literals in private/reserved ranges,
    // cloud metadata hostnames, reserved TLDs, and hostnames that resolve
    // to any private IP. Runs before the row is created so an unsafe URL
    // never reaches the predict path.
    try {
      await validateExternalUrl(url);
    } catch (err) {
      if (err instanceof UnsafeExternalUrlError) {
        return NextResponse.json(
          {
            error: 'unsafe_external_url',
            reason: err.code,
            message: err.message,
          },
          { status: 400 },
        );
      }
      throw err;
    }

    const method = cfgRaw.method === 'GET' ? 'GET' : 'POST';

    const authType = cfgRaw.auth_type;
    if (authType !== undefined && authType !== null
        && authType !== 'bearer' && authType !== 'basic') {
      return NextResponse.json(
        {
          error: 'invalid_external_config',
          message: 'external_config.auth_type must be "bearer", "basic", or omitted.',
        },
        { status: 400 },
      );
    }
    const authToken = typeof cfgRaw.auth_token === 'string'
      ? cfgRaw.auth_token
      : undefined;
    if (authType && !authToken) {
      return NextResponse.json(
        {
          error: 'invalid_external_config',
          message: 'external_config.auth_token is required when auth_type is set.',
        },
        { status: 400 },
      );
    }

    let headers: Record<string, string> | undefined;
    if (cfgRaw.headers !== undefined && cfgRaw.headers !== null) {
      if (typeof cfgRaw.headers !== 'object' || Array.isArray(cfgRaw.headers)) {
        return NextResponse.json(
          {
            error: 'invalid_external_config',
            message: 'external_config.headers must be a JSON object.',
          },
          { status: 400 },
        );
      }
      headers = {};
      for (const [k, v] of Object.entries(cfgRaw.headers)) {
        if (typeof v !== 'string') {
          return NextResponse.json(
            {
              error: 'invalid_external_config',
              message: `external_config.headers["${k}"] must be a string.`,
            },
            { status: 400 },
          );
        }
        headers[k] = v;
      }
    }

    const description = typeof body.description === 'string'
      ? body.description
      : undefined;

    const externalConfig: ExternalConfig = {
      url,
      method,
      ...(authType ? { authType: authType as 'bearer' | 'basic' } : {}),
      ...(authToken ? { authToken } : {}),
      ...(headers ? { headers } : {}),
    };

    // ── 2. Resolve the model — or create it on the fly ─────────────
    //
    // The wizard creates a draft artifact in `project_files` (the
    // workspace file tree) but does NOT seed a row in
    // `ml_registered_models` — that registry row only appears today
    // when a training run completes or when a SDK-published version
    // commits. For the "skip training → connect external endpoint"
    // path, no such trigger fires, so the lookup below would 404 even
    // though the user did set up the model in the wizard.
    //
    // To unblock the flow without restructuring the wizard, we make
    // this endpoint idempotent on the parent: if the caller passes
    // a `model_name` (which the modal does from the draft artifact's
    // name), we create the registry row on the fly when it doesn't
    // exist yet. Subsequent connect calls find the row and skip the
    // create branch.
    const callerModelName = typeof body?.model_name === 'string'
      ? body.model_name.trim()
      : '';
    const callerModelDescription = typeof body?.model_description === 'string'
      ? body.model_description
      : undefined;

    // The wizard's CreatedMLModel.id is a `project_files.id` — a
    // distinct identity from `ml_registered_models.id`. So three
    // outcomes are possible from the URL UUID alone:
    //
    //   (a) UUID matches a registry row → use it (happens when callers
    //       already have the real registry id, e.g. SDK / API).
    //   (b) UUID doesn't match BUT a row with `model_name` exists in
    //       the workspace → the wizard / a sibling component already
    //       seeded it; we adopt that row.
    //   (c) Neither match → safe to create on the fly using
    //       `model_name` + `model_description`.
    //
    // Without (b) the UI would silently break for every wizard-created
    // model the first time the user connects an external endpoint,
    // because step (c) would 409 on the UNIQUE (workspace_id, name)
    // constraint.
    const db = dbForAuth(ctx);
    let model;
    try {
      model = await getModelByName(db, ctx.workspaceId, nameOrId);  // (a)
    } catch (err) {
      if (!(err instanceof ModelNotFoundError) || callerModelName.length === 0) {
        return registryErrorResponse(err);
      }
      try {
        model = await getModelByName(db, ctx.workspaceId, callerModelName); // (b)
      } catch (nameErr) {
        if (!(nameErr instanceof ModelNotFoundError)) {
          return registryErrorResponse(nameErr);
        }
        try {
          model = await createModel(db, {                                   // (c)
            workspaceId: ctx.workspaceId,
            name: callerModelName,
            description: callerModelDescription,
            createdBy: ctx.userId,
          });
        } catch (createErr) {
          return registryErrorResponse(createErr);
        }
      }
    }

    // ── 3. Register version with monotonic version number + retries
    // (mirrors the run-derived path from from-run/route.ts)
    for (let attempt = 1; attempt <= MAX_RACE_ATTEMPTS; attempt++) {
      let version: number;
      try {
        version = await nextVersionNumber(db, model.id);
      } catch (err) {
        return registryErrorResponse(err);
      }

      const result = await registerVersionWithNumber(db, {
        modelId: model.id,
        version,
        runId: null,
        artifactUri: null,             // external: no bytes
        artifactHash: null,
        sizeBytes: null,
        sourceType: 'external',
        externalConfig,
        description,
        createdBy: ctx.userId,
        status: 'ready',
      });

      if (result.ok) {
        return NextResponse.json(
          { version: result.version, model },
          { status: 201 },
        );
      }
      // ok=false implies a 23505 UNIQUE collision on (model_id, version).
      // Loop and retry with a fresh version number. Other DB errors
      // throw out of registerVersionWithNumber and surface via the
      // outer try in registerVersion (we'd see them on the catch below).
    }

    return NextResponse.json(
      {
        error: 'version_race_exhausted',
        message: `Could not allocate a version number after ${MAX_RACE_ATTEMPTS} attempts.`,
      },
      { status: 503 },
    );
  });
}
