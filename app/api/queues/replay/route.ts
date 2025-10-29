// app/api/queues/replay/route.ts
/**
 * API endpoint for replaying failed jobs
 */

import { NextRequest, NextResponse } from 'next/server';
import {
  replayFailedJob,
  replayFailedJobs,
  replayAllFailedJobs,
  retryFailedJob,
  getFailedJobsDetails,
} from '@/lib/queues/replay';
import { apiLogger } from '@/lib/logger';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action, queueName, jobId, jobIds, options } = body;

    apiLogger.info({ action, queueName, jobId, jobIds }, 'Replay API request');

    if (!queueName) {
      return NextResponse.json(
        { error: 'queueName is required' },
        { status: 400 }
      );
    }

    switch (action) {
      case 'replay-single':
        if (!jobId) {
          return NextResponse.json(
            { error: 'jobId is required for replay-single' },
            { status: 400 }
          );
        }
        const singleResult = await replayFailedJob(queueName, jobId, options);
        return NextResponse.json(singleResult);

      case 'replay-multiple':
        if (!jobIds || !Array.isArray(jobIds)) {
          return NextResponse.json(
            { error: 'jobIds array is required for replay-multiple' },
            { status: 400 }
          );
        }
        const multipleResults = await replayFailedJobs(
          queueName,
          jobIds,
          options
        );
        return NextResponse.json({ results: multipleResults });

      case 'replay-all':
        const allResults = await replayAllFailedJobs(queueName, options);
        return NextResponse.json({ results: allResults });

      case 'retry-single':
        if (!jobId) {
          return NextResponse.json(
            { error: 'jobId is required for retry-single' },
            { status: 400 }
          );
        }
        const retryResult = await retryFailedJob(queueName, jobId);
        return NextResponse.json(retryResult);

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}` },
          { status: 400 }
        );
    }
  } catch (error) {
    apiLogger.error(
      {
        error: error instanceof Error ? error.message : String(error),
      },
      'Error in replay API'
    );

    return NextResponse.json(
      {
        error: 'Internal server error',
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const queueName = searchParams.get('queueName');
    const start = parseInt(searchParams.get('start') || '0');
    const end = parseInt(searchParams.get('end') || '100');

    if (!queueName) {
      return NextResponse.json(
        { error: 'queueName is required' },
        { status: 400 }
      );
    }

    const failedJobs = await getFailedJobsDetails(queueName, start, end);

    return NextResponse.json({
      queueName,
      count: failedJobs.length,
      jobs: failedJobs,
    });
  } catch (error) {
    apiLogger.error(
      {
        error: error instanceof Error ? error.message : String(error),
      },
      'Error fetching failed jobs'
    );

    return NextResponse.json(
      {
        error: 'Internal server error',
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
