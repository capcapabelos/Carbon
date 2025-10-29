import { getShopifyWebhooksQueue, getSlackWebhooksQueue } from '../lib/queues/definitions';

async function checkQueueStatus() {
  const shopifyQueue = getShopifyWebhooksQueue();
  const slackQueue = getSlackWebhooksQueue();

  console.log('\n📊 Queue Status:\n');

  // Shopify Queue
  const shopifyWaiting = await shopifyQueue.getWaitingCount();
  const shopifyActive = await shopifyQueue.getActiveCount();
  const shopifyCompleted = await shopifyQueue.getCompletedCount();
  const shopifyFailed = await shopifyQueue.getFailedCount();
  const shopifyDelayed = await shopifyQueue.getDelayedCount();

  console.log('Shopify Webhooks Queue:');
  console.log(`  Waiting: ${shopifyWaiting}`);
  console.log(`  Active: ${shopifyActive}`);
  console.log(`  Completed: ${shopifyCompleted}`);
  console.log(`  Failed: ${shopifyFailed}`);
  console.log(`  Delayed: ${shopifyDelayed}`);

  // Get completed jobs
  const shopifyCompletedJobs = await shopifyQueue.getCompleted(0, 10);
  console.log(`  Recent completed jobs: ${shopifyCompletedJobs.length}`);
  shopifyCompletedJobs.forEach((job, i) => {
    console.log(`    ${i + 1}. Job ID: ${job.id}, Name: ${job.name}, Finished: ${job.finishedOn ? new Date(job.finishedOn).toISOString() : 'N/A'}`);
  });

  // Get failed jobs
  const shopifyFailedJobs = await shopifyQueue.getFailed(0, 10);
  console.log(`  Recent failed jobs: ${shopifyFailedJobs.length}`);
  shopifyFailedJobs.forEach((job, i) => {
    console.log(`    ${i + 1}. Job ID: ${job.id}, Name: ${job.name}, Error: ${job.failedReason}`);
  });

  console.log('\nSlack Webhooks Queue:');
  const slackWaiting = await slackQueue.getWaitingCount();
  const slackActive = await slackQueue.getActiveCount();
  const slackCompleted = await slackQueue.getCompletedCount();
  const slackFailed = await slackQueue.getFailedCount();
  const slackDelayed = await slackQueue.getDelayedCount();

  console.log(`  Waiting: ${slackWaiting}`);
  console.log(`  Active: ${slackActive}`);
  console.log(`  Completed: ${slackCompleted}`);
  console.log(`  Failed: ${slackFailed}`);
  console.log(`  Delayed: ${slackDelayed}`);

  // Get completed jobs
  const slackCompletedJobs = await slackQueue.getCompleted(0, 10);
  console.log(`  Recent completed jobs: ${slackCompletedJobs.length}`);
  slackCompletedJobs.forEach((job, i) => {
    console.log(`    ${i + 1}. Job ID: ${job.id}, Name: ${job.name}, Finished: ${job.finishedOn ? new Date(job.finishedOn).toISOString() : 'N/A'}`);
  });

  // Get failed jobs
  const slackFailedJobs = await slackQueue.getFailed(0, 10);
  console.log(`  Recent failed jobs: ${slackFailedJobs.length}`);
  slackFailedJobs.forEach((job, i) => {
    console.log(`    ${i + 1}. Job ID: ${job.id}, Name: ${job.name}, Error: ${job.failedReason}`);
  });

  console.log('\n');
  process.exit(0);
}

checkQueueStatus().catch((error) => {
  console.error('Error:', error);
  process.exit(1);
});
