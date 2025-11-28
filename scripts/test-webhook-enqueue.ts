import { getShopifyWebhooksQueue, getSlackWebhooksQueue } from '../lib/queues/definitions';
import { queueLogger } from '../lib/logger';

async function testWebhookEnqueue() {
  queueLogger.info('Testing webhook enqueueing...');

  try {
    // Test Shopify webhook
    const shopifyQueue = getShopifyWebhooksQueue();
    const shopifyJob = await shopifyQueue.add(
      'test-shopify-webhook',
      {
        topic: 'orders/create',
        shop: 'test-shop.myshopify.com',
        webhook_id: 'test-123',
        payload: {
          id: 12345,
          email: 'test@example.com',
          total_price: '100.00',
          created_at: new Date().toISOString(),
        },
      },
      {
        jobId: `test-shopify-${Date.now()}`,
        removeOnComplete: { age: 3600, count: 100 },
        removeOnFail: { age: 86400, count: 1000 },
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
      }
    );
    queueLogger.info({ jobId: shopifyJob.id, queue: 'shopify-webhooks' }, 'Shopify test job enqueued');

    // Test Slack webhook
    const slackQueue = getSlackWebhooksQueue();
    const slackJob = await slackQueue.add(
      'test-slack-webhook',
      {
        type: 'event_callback',
        team_id: 'T123456',
        event: {
          type: 'message',
          channel: 'C123456',
          user: 'U123456',
          text: 'Test message',
          ts: '1234567890.123456',
        },
      },
      {
        jobId: `test-slack-${Date.now()}`,
        removeOnComplete: { age: 3600, count: 100 },
        removeOnFail: { age: 86400, count: 1000 },
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
      }
    );
    queueLogger.info({ jobId: slackJob.id, queue: 'slack-webhooks' }, 'Slack test job enqueued');

    // Check queue counts
    const shopifyWaiting = await shopifyQueue.getWaitingCount();
    const shopifyActive = await shopifyQueue.getActiveCount();
    const shopifyCompleted = await shopifyQueue.getCompletedCount();
    
    const slackWaiting = await slackQueue.getWaitingCount();
    const slackActive = await slackQueue.getActiveCount();
    const slackCompleted = await slackQueue.getCompletedCount();

    queueLogger.info(
      {
        shopify: { waiting: shopifyWaiting, active: shopifyActive, completed: shopifyCompleted },
        slack: { waiting: slackWaiting, active: slackActive, completed: slackCompleted },
      },
      'Queue counts after enqueue'
    );

    queueLogger.info('Test complete! Check Bull Board at http://localhost:3001');
    
    // Wait a bit to see if jobs get processed
    await new Promise(resolve => setTimeout(resolve, 5000));
    
    // Check counts again
    const shopifyWaiting2 = await shopifyQueue.getWaitingCount();
    const shopifyActive2 = await shopifyQueue.getActiveCount();
    const shopifyCompleted2 = await shopifyQueue.getCompletedCount();
    
    const slackWaiting2 = await slackQueue.getWaitingCount();
    const slackActive2 = await slackQueue.getActiveCount();
    const slackCompleted2 = await slackQueue.getCompletedCount();

    queueLogger.info(
      {
        shopify: { waiting: shopifyWaiting2, active: shopifyActive2, completed: shopifyCompleted2 },
        slack: { waiting: slackWaiting2, active: slackActive2, completed: slackCompleted2 },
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
