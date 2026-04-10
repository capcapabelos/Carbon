import { getOutlookWebhooksQueue } from '../lib/queues/definitions';

async function checkQueueStatus() {
  const outlookQueue = getOutlookWebhooksQueue();

  console.log('\n📊 Queue Status:\n');

  console.log('Outlook Webhooks Queue:');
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
