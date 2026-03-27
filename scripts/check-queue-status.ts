import { getShopifyWebhooksQueue, getOutlookWebhooksQueue } from '../lib/queues/definitions';

async function checkQueueStatus() {
  const shopifyQueue = getShopifyWebhooksQueue();
  const outlookQueue = getOutlookWebhooksQueue();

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
  const shopifyCompletedJobs = await shopifyQueue.getCompleted(0, 50);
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

  console.log('\nOutlook Webhooks Queue:');
  const outlookWaiting = await outlookQueue.getWaitingCount();
  const outlookActive = await outlookQueue.getActiveCount();
  const outlookCompleted = await outlookQueue.getCompletedCount();
  const outlookFailed = await outlookQueue.getFailedCount();
  const outlookDelayed = await outlookQueue.getDelayedCount();

  console.log(`  Waiting: ${outlookWaiting}`);
  console.log(`  Active: ${outlookActive}`);
  console.log(`  Completed: ${outlookCompleted}`);
  console.log(`  Failed: ${outlookFailed}`);
  console.log(`  Delayed: ${outlookDelayed}`);

  // Get completed jobs
  const outlookCompletedJobs = await outlookQueue.getCompleted(0, 10);
  console.log(`  Recent completed jobs: ${outlookCompletedJobs.length}`);
  outlookCompletedJobs.forEach((job, i) => {
    console.log(`    ${i + 1}. Job ID: ${job.id}, Name: ${job.name}, Finished: ${job.finishedOn ? new Date(job.finishedOn).toISOString() : 'N/A'}`);
  });

  // Get failed jobs
  const outlookFailedJobs = await outlookQueue.getFailed(0, 10);
  console.log(`  Recent failed jobs: ${outlookFailedJobs.length}`);
  outlookFailedJobs.forEach((job, i) => {
    console.log(`    ${i + 1}. Job ID: ${job.id}, Name: ${job.name}, Error: ${job.failedReason}`);
  });

  console.log('\n');
  process.exit(0);
}

checkQueueStatus().catch((error) => {
  console.error('Error:', error);
  process.exit(1);
});
