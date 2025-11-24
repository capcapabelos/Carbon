// lib/queues/replay.ts
/**
 * Replay Mechanism for Failed Jobs
 * Allows retrying failed jobs with optional modifications
 */

import { Job, Queue } from 'bullmq';
import { queueLogger } from '@/lib/logger';
import { 
  getShopifyWebhooksQueue, 
  getSlackWebhooksQueue, 
  getGmailWebhooksQueue,
  getOutlookWebhooksQueue,
  getMetaWebhooksQueue,
  QUEUE_NAMES 
} from './definitions';

export interface ReplayOptions {
  /**
   * Clear the failure reason before replaying
   */
  clearFailureReason?: boolean;
  
  /**
   * Modify job data before replaying
   */
  modifyData?: (data: any) => any;
  
  /**
   * Override retry attempts
   */
  attempts?: number;
  
  /**
   * Add delay before processing (milliseconds)
   */
  delay?: number;
}

export interface ReplayResult {
  success: boolean;
  jobId: string;
  newJobId?: string;
  error?: string;
}

/**
 * Get queue by name
 */
function getQueueByName(queueName: string): Queue {
  switch (queueName) {
    case QUEUE_NAMES.SHOPIFY_WEBHOOKS:
      return getShopifyWebhooksQueue();
    case QUEUE_NAMES.SLACK_WEBHOOKS:
      return getSlackWebhooksQueue();
    case QUEUE_NAMES.GMAIL_WEBHOOKS:
      return getGmailWebhooksQueue();
    case QUEUE_NAMES.OUTLOOK_WEBHOOKS:
      return getOutlookWebhooksQueue();
    case QUEUE_NAMES.META_WEBHOOKS:
      return getMetaWebhooksQueue();
    default:
      throw new Error(`Unknown queue: ${queueName}`);
  }
}

/**
 * Replay a single failed job
 */
export async function replayFailedJob(
  queueName: string,
  jobId: string,
  options: ReplayOptions = {}
): Promise<ReplayResult> {
  try {
    const queue = getQueueByName(queueName);
    const job = await queue.getJob(jobId);

    if (!job) {
      return {
        success: false,
        jobId,
        error: 'Job not found',
      };
    }

    // Check if job is actually failed
    const state = await job.getState();
    if (state !== 'failed') {
      return {
        success: false,
        jobId,
        error: `Job is in ${state} state, not failed`,
      };
    }

    // Get job data
    let jobData = job.data;
    
    // Apply data modifications if provided
    if (options.modifyData) {
      jobData = options.modifyData(jobData);
    }

    // Create new job with same data
    const newJob = await queue.add(
      job.name,
      jobData,
      {
        ...job.opts,
        attempts: options.attempts || job.opts.attempts,
        delay: options.delay,
        // Generate new job ID to avoid conflicts
        jobId: `${jobId}-replay-${Date.now()}`,
      }
    );

    // Remove the old failed job
    await job.remove();

    queueLogger.info(
      {
        queueName,
        oldJobId: jobId,
        newJobId: newJob.id,
        attempts: options.attempts,
      },
      'Failed job replayed'
    );

    return {
      success: true,
      jobId,
      newJobId: newJob.id!,
    };
  } catch (error) {
    queueLogger.error(
      {
        queueName,
        jobId,
        error: error instanceof Error ? error.message : String(error),
      },
      'Error replaying failed job'
    );

    return {
      success: false,
      jobId,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Replay multiple failed jobs in bulk
 */
export async function replayFailedJobs(
  queueName: string,
  jobIds: string[],
  options: ReplayOptions = {}
): Promise<ReplayResult[]> {
  queueLogger.info(
    { queueName, count: jobIds.length },
    'Starting bulk replay of failed jobs'
  );

  const results = await Promise.all(
    jobIds.map((jobId) => replayFailedJob(queueName, jobId, options))
  );

  const successCount = results.filter((r) => r.success).length;
  const failureCount = results.filter((r) => !r.success).length;

  queueLogger.info(
    {
      queueName,
      total: jobIds.length,
      success: successCount,
      failed: failureCount,
    },
    'Bulk replay completed'
  );

  return results;
}

/**
 * Replay all failed jobs in a queue
 */
export async function replayAllFailedJobs(
  queueName: string,
  options: ReplayOptions = {}
): Promise<ReplayResult[]> {
  try {
    const queue = getQueueByName(queueName);
    const failedJobs = await queue.getFailed(0, -1);

    queueLogger.info(
      { queueName, count: failedJobs.length },
      'Replaying all failed jobs'
    );

    if (failedJobs.length === 0) {
      queueLogger.info({ queueName }, 'No failed jobs to replay');
      return [];
    }

    const jobIds = failedJobs.map((job) => job.id!);
    return await replayFailedJobs(queueName, jobIds, options);
  } catch (error) {
    queueLogger.error(
      {
        queueName,
        error: error instanceof Error ? error.message : String(error),
      },
      'Error replaying all failed jobs'
    );
    return [];
  }
}

/**
 * Retry a failed job (moves it back to waiting state)
 */
export async function retryFailedJob(
  queueName: string,
  jobId: string
): Promise<ReplayResult> {
  try {
    const queue = getQueueByName(queueName);
    const job = await queue.getJob(jobId);

    if (!job) {
      return {
        success: false,
        jobId,
        error: 'Job not found',
      };
    }

    // Retry the job (this moves it back to waiting)
    await job.retry();

    queueLogger.info(
      { queueName, jobId },
      'Failed job moved back to waiting state'
    );

    return {
      success: true,
      jobId,
    };
  } catch (error) {
    queueLogger.error(
      {
        queueName,
        jobId,
        error: error instanceof Error ? error.message : String(error),
      },
      'Error retrying failed job'
    );

    return {
      success: false,
      jobId,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Get failed jobs with detailed information
 */
export async function getFailedJobsDetails(
  queueName: string,
  start = 0,
  end = 100
): Promise<
  Array<{
    id: string;
    name: string;
    data: any;
    failedReason?: string;
    stacktrace?: string[];
    attemptsMade: number;
    timestamp: number;
    processedOn?: number;
    finishedOn?: number;
  }>
> {
  try {
    const queue = getQueueByName(queueName);
    const failedJobs = await queue.getFailed(start, end);

    return failedJobs.map((job) => ({
      id: job.id!,
      name: job.name,
      data: job.data,
      failedReason: job.failedReason,
      stacktrace: job.stacktrace,
      attemptsMade: job.attemptsMade,
      timestamp: job.timestamp,
      processedOn: job.processedOn,
      finishedOn: job.finishedOn,
    }));
  } catch (error) {
    queueLogger.error(
      {
        queueName,
        error: error instanceof Error ? error.message : String(error),
      },
      'Error getting failed jobs details'
    );
    return [];
  }
}
