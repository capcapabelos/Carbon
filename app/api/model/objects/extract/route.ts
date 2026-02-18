// app/api/model/objects/extract/route.ts
/**
 * Object Extraction API — Enqueue + Poll
 *
 * POST /api/model/objects/extract
 *   → body: { objectTypeId, datasetIds, userId }
 *   → Creates extraction record, enqueues worker, returns { jobId, extractionId }
 *
 * GET /api/model/objects/extract?jobId=xxx
 *   → Poll worker status → returns { status, progress, result }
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

  const { objectTypeId, datasetIds, userId } = body;

  if (!objectTypeId || !userId) {
    return NextResponse.json({ error: 'objectTypeId and userId required' }, { status: 400 });
  }

  if (!datasetIds || !Array.isArray(datasetIds) || datasetIds.length === 0) {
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

    // Create extraction tracking record
    const { data: extraction, error: exError } = await supabaseAdmin
      .from('object_extractions')
      .insert({
        object_type_id: objectTypeId,
        user_id: userId,
        dataset_ids: datasetIds,
        status: 'pending',
      })
      .select()
      .single();

    if (exError) throw exError;

    // Enqueue worker job
    const jobData: PopulationJobData = {
      jobType: 'populate-objects',
      userId,
      objectTypeId,
      datasetIds,
      extractionId: extraction.id,
    };

    const jobId = await enqueuePopulation(jobData);

    return NextResponse.json({
      jobId,
      extractionId: extraction.id,
      status: 'queued',
      objectTypeName: objectType.name,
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

  // Can poll by jobId (BullMQ) or extractionId (DB)
  if (!jobId && !extractionId) {
    return NextResponse.json({ error: 'jobId or extractionId required' }, { status: 400 });
  }

  try {
    // If we have a jobId, poll BullMQ directly (real-time progress)
    if (jobId) {
      const status = await getPopulationStatus(jobId);

      if (status.status === 'completed' && status.result) {
        return NextResponse.json({
          status: 'completed',
          progress: status.progress,
          result: {
            objectsCreated: status.result.objectsCreated,
            objectsMerged: status.result.objectsMerged,
            linksCreated: status.result.linksCreated,
            objects: status.result.objects,
            errors: status.result.errors,
          },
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