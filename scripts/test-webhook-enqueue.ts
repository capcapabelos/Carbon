import { getOutlookWebhooksQueue } from '../lib/queues/definitions';
import { queueLogger } from '../lib/logger';

async function testWebhookEnqueue() {
  queueLogger.info('Testing webhook enqueueing...');

  try {
    // Test Outlook webhook
    const outlookQueue = getOutlookWebhooksQueue();
    const outlookJob = await outlookQueue.add(
      'test-outlook-webhook',
      {
        changeType: 'created',
        resource: '/me/messages',
        resourceData: {
          id: 'AAMkTest123',
          '@odata.type': '#Microsoft.Graph.Message',
        },
        subscriptionId: 'test-sub-123',
        receivedAt: new Date().toISOString(),
      },
      {
        jobId: `test-outlook-${Date.now()}`,
        removeOnComplete: { age: 3600, count: 100 },
        removeOnFail: { age: 86400, count: 1000 },
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
      }
    );
    queueLogger.info({ jobId: outlookJob.id, queue: 'outlook-webhooks' }, 'Outlook test job enqueued');

    // Check queue counts
    const outlookWaiting = await outlookQueue.getWaitingCount();
    const outlookActive = await outlookQueue.getActiveCount();
    const outlookCompleted = await outlookQueue.getCompletedCount();

    queueLogger.info(
      {
        outlook: { waiting: outlookWaiting, active: outlookActive, completed: outlookCompleted },
      },
      'Queue counts after enqueue'
    );

    queueLogger.info('Test complete! Check Bull Board at http://localhost:3001');

    // Wait a bit to see if jobs get processed
    await new Promise(resolve => setTimeout(resolve, 5000));

    // Check counts again
    const outlookWaiting2 = await outlookQueue.getWaitingCount();
    const outlookActive2 = await outlookQueue.getActiveCount();
    const outlookCompleted2 = await outlookQueue.getCompletedCount();

    queueLogger.info(
      {
        outlook: { waiting: outlookWaiting2, active: outlookActive2, completed: outlookCompleted2 },
      },
      'Queue counts after 5 seconds'
    );

    process.exit(0);
  } catch (error) {
    queueLogger.error({ error }, 'Error testing webhook enqueue');
    process.exit(1);
  }
}

testWebhookEnqueue();
