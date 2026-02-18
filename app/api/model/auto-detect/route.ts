// app/api/model/auto-detect/route.ts
/**
 * Entity Extraction API — Thin Enqueue + Status Polling
 *
 * v2.0: Delegates all heavy work to entity-extraction-worker via BullMQ.
 * No more inline AI calls — the API handler just enqueues and returns.
 *
 * ENDPOINTS:
 *   POST /api/model/auto-detect
 *     → Enqueues extraction job → returns { jobId }
 *     → Frontend polls GET with jobId until completion
 *
 *   GET /api/model/auto-detect?jobId=xxx&userId=yyy
 *     → Returns job status: waiting | active | completed | failed
 *     → When completed, returns full proposals for review
 *
 * WHY THIS CHANGED:
 * - Old approach: API handler reads data + calls Claude inline → 30s timeout
 * - New approach: Worker reads FULL content + calls Claude → no timeout limit
 * - Worker reads actual document content, not just column metadata
 * - Frontend shows progress via polling (phase, message, %)
 */

import { NextRequest, NextResponse } from 'next/server';
import {
  enqueueExtraction,
  getExtractionStatus,
  type ExtractionJobData,
} from '@/lib/workers/entity-extraction-worker';

// ============================================================================
// POST — Enqueue extraction job
// ============================================================================

export async function POST(request: NextRequest) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, selectedItems, detectionConfig, outputConfig } = body;

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  if (!selectedItems || selectedItems.length === 0) {
    return NextResponse.json({ error: 'No items selected for analysis' }, { status: 400 });
  }

  try {
    const jobData: ExtractionJobData = {
      jobType: 'extract-entities',
      userId,
      selectedItems,
      detectionConfig: detectionConfig || {
        categories: [],
        naturalLanguagePrompt: '',
        detectRelationships: true,
      },
      outputConfig: outputConfig || {
        folderName: '',
        projectId: '',
        projectName: '',
        folderId: null,
        folderPath: '/',
      },
    };

    const jobId = await enqueueExtraction(jobData);

    return NextResponse.json({
      jobId,
      status: 'queued',
      message: 'Entity extraction job queued. Poll GET /api/model/auto-detect?jobId=... for status.',
    });
  } catch (err: any) {
    console.error('[Auto-Detect API] Failed to enqueue:', err);
    return NextResponse.json({
      error: err.message || 'Failed to start extraction',
    }, { status: 500 });
  }
}

// ============================================================================
// GET — Poll job status
// ============================================================================

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const jobId = searchParams.get('jobId');
  const userId = searchParams.get('userId');

  if (!jobId) {
    return NextResponse.json({ error: 'jobId required' }, { status: 400 });
  }

  try {
    const status = await getExtractionStatus(jobId);

    // If completed, return proposals for frontend review
    if (status.status === 'completed' && status.result) {
      return NextResponse.json({
        status: 'completed',
        proposals: status.result.objectTypes || [],
        linkProposals: status.result.linkTypes || [],
      });
    }

    return NextResponse.json(status);
  } catch (err: any) {
    console.error('[Auto-Detect API] Status check failed:', err);
    return NextResponse.json({
      error: err.message || 'Failed to check status',
    }, { status: 500 });
  }
}