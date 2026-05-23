// app/api/ml/models/[nameOrId]/versions/[version]/input-example/route.ts
//
// GET /api/ml/models/:name/versions/:version/input-example
//   → 200 application/json with the input_example.json content
//   → 404 if the file isn't present (most versions today)
//
// Used by:
//   • LiveDeploymentTab — render real curl examples instead of the
//     hardcoded `{"feature_1": 1.0}` placeholder.
//   • (Future) Version detail drawer — show the example next to the
//     signature for human inspection.
//
// The file lives at ml-models/<ws>/<model_id>/v<n>/input_example.json
// and is written by upload-commit when the client supplied it.

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  ML_BUCKETS,
  modelInputExamplePath,
} from '@/lib/ml/storage';
import {
  getModelByName,
  getVersionByNumber,
  registryErrorResponse,
} from '@/lib/ml/registry';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; version: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, version } = await params;
    const versionNum = Number(version);
    if (!Number.isInteger(versionNum) || versionNum < 1) {
      return NextResponse.json(
        { error: 'invalid_version' },
        { status: 400 },
      );
    }

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const v = await getVersionByNumber(supabaseRLS, model.id, versionNum);
      const path = modelInputExamplePath(ctx.workspaceId, model.id, v.version);

      const { data, error } = await supabaseAdmin.storage
        .from(ML_BUCKETS.MODELS)
        .download(path);

      if (error || !data) {
        // Supabase Storage returns an error object on miss; treat any
        // failure here as "not present" rather than 500. Operators can
        // chase real issues via the logs.
        return NextResponse.json(
          { error: 'input_example_not_found' },
          { status: 404 },
        );
      }

      const text = await data.text();
      try {
        // Parse + re-serialize to drop BOMs and validate it's JSON
        // before we trust it. Reads cheaply (≤64KB).
        const parsed = JSON.parse(text);
        return NextResponse.json({ inputExample: parsed });
      } catch {
        return NextResponse.json(
          { error: 'input_example_corrupt' },
          { status: 500 },
        );
      }
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
