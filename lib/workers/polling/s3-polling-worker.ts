// lib/workers/polling/s3-polling-worker.ts
/**
 * Amazon S3 Polling Worker
 *
 * Thin worker: the adapter logic (object listing, prefix→dataset mapping,
 * CSV/JSON/JSONL parsing, streaming) lives in
 *   lib/workers/adapters/cloud/s3-adapter.ts
 *
 * Responsibilities here:
 *   - register the queue (s3-polling)
 *   - declare the serviceType ('s3')
 *   - instantiate the adapter
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
} from './base-polling-worker';
import { S3Adapter } from '@/lib/workers/adapters/cloud/s3-adapter';
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';

export class S3PollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.S3_POLLING;
  }

  get serviceType(): string {
    return 's3';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new S3Adapter();
  }
}

export function createS3PollingWorker(): S3PollingWorker {
  return new S3PollingWorker();
}

export default createS3PollingWorker;
