import { getShopifyWebhooksQueue, getSlackWebhooksQueue, getGmailWebhooksQueue, getOutlookWebhooksQueue } from '../lib/queues/definitions';

async function checkQueueStatus() {
  const shopifyQueue = getShopifyWebhooksQueue();
  const slackQueue = getSlackWebhooksQueue();
  const gmailQueue = getGmailWebhooksQueue();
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

  console.log('\nGmail Webhooks Queue:');
  const gmailWaiting = await gmailQueue.getWaitingCount();
  const gmailActive = await gmailQueue.getActiveCount();
  const gmailCompleted = await gmailQueue.getCompletedCount();
  const gmailFailed = await gmailQueue.getFailedCount();
  const gmailDelayed = await gmailQueue.getDelayedCount();

  console.log(`  Waiting: ${gmailWaiting}`);
  console.log(`  Active: ${gmailActive}`);
  console.log(`  Completed: ${gmailCompleted}`);
  console.log(`  Failed: ${gmailFailed}`);
  console.log(`  Delayed: ${gmailDelayed}`);

  // Get completed jobs
  const gmailCompletedJobs = await gmailQueue.getCompleted(0, 10);
  console.log(`  Recent completed jobs: ${gmailCompletedJobs.length}`);
  gmailCompletedJobs.forEach((job, i) => {
    console.log(`    ${i + 1}. Job ID: ${job.id}, Name: ${job.name}, Finished: ${job.finishedOn ? new Date(job.finishedOn).toISOString() : 'N/A'}`);
  });

  // Get failed jobs
  const gmailFailedJobs = await gmailQueue.getFailed(0, 10);
  console.log(`  Recent failed jobs: ${gmailFailedJobs.length}`);
  gmailFailedJobs.forEach((job, i) => {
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
