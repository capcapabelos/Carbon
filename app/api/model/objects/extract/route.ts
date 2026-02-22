// app/api/model/objects/extract/route.ts
/**
 * Object Extraction API — Enqueue + Poll
 *
 * POST /api/model/objects/extract
 *   → body: { objectTypeId, datasetIds, userId, saveLocation? }
 *   → "datasetIds" from frontend are project_files IDs (FileBrowserModal).
 *     This route resolves them to real dataset IDs before enqueuing.
 *   → Creates extraction record, enqueues worker, returns { jobId, extractionId }
 *
 * GET /api/model/objects/extract?jobId=xxx
 *   → Poll worker status → returns { status, progress, result }
 *
 * GET /api/model/objects/extract?extractionId=xxx
 *   → Fallback: read from object_extractions table
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  enqueuePopulation,
  getPopulationStatus,
  type PopulationJobData,
} from '@/lib/workers/object-population-worker';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// POST — Start extraction
// ============================================================================

export async function POST(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { objectTypeId, datasetIds: rawIds, userId, saveLocation } = body;

  if (!objectTypeId || !userId) {
    return NextResponse.json({ error: 'objectTypeId and userId required' }, { status: 400 });
  }

  if (!rawIds || !Array.isArray(rawIds) || rawIds.length === 0) {
    return NextResponse.json({ error: 'At least one datasetId required' }, { status: 400 });
  }

  try {
    // Verify object type exists
    const { data: objectType, error: otError } = await supabaseAdmin
      .from('object_types')
      .select('id, name')
      .eq('id', objectTypeId)
      .eq('user_id', userId)
      .single();

    if (otError || !objectType) {
      return NextResponse.json({ error: 'Object type not found' }, { status: 404 });
    }

    // ─────────────────────────────────────────────────────────────────
    // RESOLVE IDs: Frontend sends project_files IDs from FileBrowserModal
    // but the worker needs real dataset IDs from the datasets table.
    //
    // Strategy:
    //   1. Check if any rawIds exist directly in datasets.id
    //   2. For remaining IDs, check datasets WHERE file_id IN (rawIds)
    //      (datasets.file_id references project_files.id)
    //   3. For still-remaining IDs, check datasets WHERE source_id IN (rawIds)
    //      (some integrations store the external ID as source_id)
    //   4. Combine all matches
    // ─────────────────────────────────────────────────────────────────

    const resolvedDatasetIds: Set<string> = new Set();
    let unresolvedIds = [...rawIds];

    // Step 1: Direct match on datasets.id
    if (unresolvedIds.length > 0) {
      const { data: directMatches } = await supabaseAdmin
        .from('datasets')
        .select('id')
        .in('id', unresolvedIds)
        .eq('user_id', userId);

      for (const d of (directMatches || [])) {
        resolvedDatasetIds.add(d.id);
      }
      unresolvedIds = unresolvedIds.filter(id => !resolvedDatasetIds.has(id));
    }

    // Step 2: Match on datasets.file_id (project_files.id → datasets)
    if (unresolvedIds.length > 0) {
      const { data: fileMatches } = await supabaseAdmin
        .from('datasets')
        .select('id, file_id')
        .in('file_id', unresolvedIds)
        .eq('user_id', userId);

      const matchedFileIds = new Set<string>();
      for (const ds of (fileMatches || [])) {
        resolvedDatasetIds.add(ds.id);
        if (ds.file_id) matchedFileIds.add(ds.file_id);
      }
      unresolvedIds = unresolvedIds.filter(id => !matchedFileIds.has(id));
    }

    // Step 3: Match on datasets.source_id (external integration IDs)
    if (unresolvedIds.length > 0) {
      const { data: sourceMatches } = await supabaseAdmin
        .from('datasets')
        .select('id, source_id')
        .in('source_id', unresolvedIds)
        .eq('user_id', userId);

      for (const ds of (sourceMatches || [])) {
        resolvedDatasetIds.add(ds.id);
      }
    }

    const finalDatasetIds = Array.from(resolvedDatasetIds);

    if (finalDatasetIds.length === 0) {
      console.error('[Objects Extract API] No datasets resolved for raw IDs:', rawIds);
      return NextResponse.json({
        error: `No datasets found for the selected sources. The items may be files that haven't been ingested as datasets yet. Try selecting datasets directly.`,
      }, { status: 400 });
    }

    console.log(
      `[Objects Extract API] Resolved ${rawIds.length} input IDs → ${finalDatasetIds.length} dataset IDs`,
      unresolvedIds.length > 0 ? `(${unresolvedIds.length} unresolved)` : ''
    );

    // Create extraction tracking record
    const { data: extraction, error: exError } = await supabaseAdmin
      .from('object_extractions')
      .insert({
        object_type_id: objectTypeId,
        user_id: userId,
        dataset_ids: finalDatasetIds,
        status: 'pending',
      })
      .select()
      .single();

    if (exError) throw exError;

    // Enqueue worker job — include saveLocation for project_files integration
    const jobData: PopulationJobData = {
      jobType: 'populate-objects',
      userId,
      objectTypeId,
      datasetIds: finalDatasetIds,
      extractionId: extraction.id,
      saveLocation: saveLocation || null,
    };

    const jobId = await enqueuePopulation(jobData);

    return NextResponse.json({
      jobId,
      extractionId: extraction.id,
      status: 'queued',
      objectTypeName: objectType.name,
      datasetsResolved: finalDatasetIds.length,
    });

  } catch (err: any) {
    console.error('[Objects Extract API] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// GET — Poll extraction status
// ============================================================================

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const jobId = searchParams.get('jobId');
  const extractionId = searchParams.get('extractionId');

  if (!jobId && !extractionId) {
    return NextResponse.json({ error: 'jobId or extractionId required' }, { status: 400 });
  }

  try {
    // If we have a jobId, poll BullMQ directly (real-time progress)
    if (jobId) {
      const status = await getPopulationStatus(jobId);

      if (status.status === 'completed' && status.result) {
        const r = status.result;

        // Narrow the union: PopulationResult has objectsCreated, EnrichResult does not
        if ('objectsCreated' in r) {
          return NextResponse.json({
            status: 'completed',
            progress: status.progress,
            result: {
              objectsCreated: r.objectsCreated,
              objectsMerged: r.objectsMerged,
              linksCreated: r.linksCreated,
              objects: r.objects,
              errors: r.errors,
            },
          });
        }

        // Fallback for EnrichResult or other result types
        return NextResponse.json({
          status: 'completed',
          progress: status.progress,
          result: r,
        });
      }

      return NextResponse.json(status);
    }

    // If only extractionId, check the DB record
    if (extractionId) {
      const { data, error } = await supabaseAdmin
        .from('object_extractions')
        .select('*')
        .eq('id', extractionId)
        .single();

      if (error || !data) {
        return NextResponse.json({ error: 'Extraction not found' }, { status: 404 });
      }

      return NextResponse.json({
        status: data.status,
        objectsFound: data.objects_found,
        objectsNew: data.objects_new,
        objectsMerged: data.objects_merged,
        linksCreated: data.links_created,
        error: data.error,
        createdAt: data.created_at,
        completedAt: data.completed_at,
      });
    }

  } catch (err: any) {
    console.error('[Objects Extract API] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}