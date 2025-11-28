#!/usr/bin/env tsx
// scripts/dlq-inspector.ts
/**
 * Dead Letter Queue (DLQ) Inspector CLI
 * Interactive tool to view and manage failed jobs
 */

import { Command } from 'commander';
import { getShopifyWebhooksQueue, getSlackWebhooksQueue, getGmailWebhooksQueue, getOutlookWebhooksQueue, QUEUE_NAMES } from '@/lib/queues/definitions';
import {
  getFailedJobsDetails,
  replayFailedJob,
  replayFailedJobs,
  replayAllFailedJobs,
  retryFailedJob,
} from '@/lib/queues/replay';
import { Queue } from 'bullmq';

const program = new Command();

program
  .name('dlq-inspector')
  .description('Inspect and manage failed jobs in Dead Letter Queue')
  .version('1.0.0');

// List failed jobs
program
  .command('list')
  .description('List failed jobs in a queue')
  .option('-q, --queue <queue>', 'Queue name (shopify-webhooks, slack-webhooks, gmail-webhooks, outlook-webhooks)', 'shopify-webhooks')
  .option('-s, --start <start>', 'Start index', '0')
  .option('-e, --end <end>', 'End index', '50')
  .option('--json', 'Output as JSON')
  .action(async (options) => {
    try {
      const failedJobs = await getFailedJobsDetails(
        options.queue,
        parseInt(options.start),
        parseInt(options.end)
      );

      if (options.json) {
        console.log(JSON.stringify(failedJobs, null, 2));
      } else {
        console.log(`\n📋 Failed Jobs in ${options.queue}`);
        console.log(`${'='.repeat(80)}\n`);

        if (failedJobs.length === 0) {
          console.log('✅ No failed jobs found!\n');
        } else {
          failedJobs.forEach((job, index) => {
            console.log(`${index + 1}. Job ID: ${job.id}`);
            console.log(`   Name: ${job.name}`);
            console.log(`   Failed Reason: ${job.failedReason || 'Unknown'}`);
            console.log(`   Attempts: ${job.attemptsMade}`);
            console.log(`   Timestamp: ${new Date(job.timestamp).toISOString()}`);
            
            if (job.data) {
              console.log(`   Data: ${JSON.stringify(job.data).substring(0, 100)}...`);
            }
            
            if (job.stacktrace && job.stacktrace.length > 0) {
              console.log(`   Stack: ${job.stacktrace[0].substring(0, 100)}...`);
            }
            
            console.log('');
          });

          console.log(`Total: ${failedJobs.length} failed jobs\n`);
        }
      }

      process.exit(0);
    } catch (error) {
      console.error('Error listing failed jobs:', error);
      process.exit(1);
    }
  });

// Show job details
program
  .command('show')
  .description('Show detailed information about a failed job')
  .requiredOption('-q, --queue <queue>', 'Queue name')
  .requiredOption('-j, --job <jobId>', 'Job ID')
  .action(async (options) => {
    try {
      let queue: Queue;
      switch (options.queue) {
        case QUEUE_NAMES.SHOPIFY_WEBHOOKS:
          queue = getShopifyWebhooksQueue();
          break;
        case QUEUE_NAMES.SLACK_WEBHOOKS:
          queue = getSlackWebhooksQueue();
          break;
        case QUEUE_NAMES.GMAIL_WEBHOOKS:
          queue = getGmailWebhooksQueue();
          break;
        case QUEUE_NAMES.OUTLOOK_WEBHOOKS:
          queue = getOutlookWebhooksQueue();
          break;
        default:
          throw new Error(`Unknown queue: ${options.queue}`);
      }

      const job = await queue.getJob(options.job);

      if (!job) {
        console.log(`❌ Job ${options.job} not found\n`);
        process.exit(1);
      }

      const state = await job.getState();

      console.log(`\n📄 Job Details`);
      console.log(`${'='.repeat(80)}\n`);
      console.log(`ID: ${job.id}`);
      console.log(`Name: ${job.name}`);
      console.log(`State: ${state}`);
      console.log(`Attempts Made: ${job.attemptsMade}`);
      console.log(`Max Attempts: ${job.opts.attempts || 'N/A'}`);
      console.log(`Timestamp: ${new Date(job.timestamp).toISOString()}`);
      
      if (job.processedOn) {
        console.log(`Processed On: ${new Date(job.processedOn).toISOString()}`);
      }
      
      if (job.finishedOn) {
        console.log(`Finished On: ${new Date(job.finishedOn).toISOString()}`);
      }

      if (job.failedReason) {
        console.log(`\n❌ Failed Reason:\n${job.failedReason}`);
      }

      if (job.stacktrace && job.stacktrace.length > 0) {
        console.log(`\n📚 Stack Trace:`);
        job.stacktrace.forEach((line, i) => {
          if (i < 10) { // Show first 10 lines
            console.log(`   ${line}`);
          }
        });
      }

      console.log(`\n📦 Job Data:`);
      console.log(JSON.stringify(job.data, null, 2));
      console.log('');

      process.exit(0);
    } catch (error) {
      console.error('Error showing job details:', error);
      process.exit(1);
    }
  });

// Replay a single job
program
  .command('replay')
  .description('Replay a failed job')
  .requiredOption('-q, --queue <queue>', 'Queue name')
  .requiredOption('-j, --job <jobId>', 'Job ID')
  .option('-a, --attempts <attempts>', 'Override retry attempts', '3')
  .option('-d, --delay <delay>', 'Delay before processing (ms)', '0')
  .action(async (options) => {
    try {
      console.log(`\n🔄 Replaying job ${options.job}...\n`);

      const result = await replayFailedJob(options.queue, options.job, {
        attempts: parseInt(options.attempts),
        delay: parseInt(options.delay),
      });

      if (result.success) {
        console.log(`✅ Job replayed successfully!`);
        console.log(`   Old Job ID: ${result.jobId}`);
        console.log(`   New Job ID: ${result.newJobId}\n`);
      } else {
        console.log(`❌ Failed to replay job: ${result.error}\n`);
        process.exit(1);
      }

      process.exit(0);
    } catch (error) {
      console.error('Error replaying job:', error);
      process.exit(1);
    }
  });

// Replay all failed jobs
program
  .command('replay-all')
  .description('Replay all failed jobs in a queue')
  .requiredOption('-q, --queue <queue>', 'Queue name')
  .option('-a, --attempts <attempts>', 'Override retry attempts', '3')
  .option('--confirm', 'Skip confirmation prompt')
  .action(async (options) => {
    try {
      const queue = options.queue === QUEUE_NAMES.SHOPIFY_WEBHOOKS
        ? getShopifyWebhooksQueue()
        : getSlackWebhooksQueue();

      const failedCount = await queue.getFailedCount();

      if (failedCount === 0) {
        console.log(`\n✅ No failed jobs to replay in ${options.queue}\n`);
        process.exit(0);
      }

      console.log(`\n⚠️  About to replay ${failedCount} failed jobs in ${options.queue}`);
      
      if (!options.confirm) {
        console.log('Use --confirm flag to proceed\n');
        process.exit(0);
      }

      console.log('🔄 Replaying all failed jobs...\n');

      const results = await replayAllFailedJobs(options.queue, {
        attempts: parseInt(options.attempts),
      });

      const successCount = results.filter((r) => r.success).length;
      const failureCount = results.filter((r) => !r.success).length;

      console.log(`\n📊 Replay Summary:`);
      console.log(`   Total: ${results.length}`);
      console.log(`   ✅ Success: ${successCount}`);
      console.log(`   ❌ Failed: ${failureCount}\n`);

      process.exit(0);
    } catch (error) {
      console.error('Error replaying all jobs:', error);
      process.exit(1);
    }
  });

// Retry a job (move back to waiting)
program
  .command('retry')
  .description('Retry a failed job (moves it back to waiting state)')
  .requiredOption('-q, --queue <queue>', 'Queue name')
  .requiredOption('-j, --job <jobId>', 'Job ID')
  .action(async (options) => {
    try {
      console.log(`\n🔁 Retrying job ${options.job}...\n`);

      const result = await retryFailedJob(options.queue, options.job);

      if (result.success) {
        console.log(`✅ Job moved back to waiting state!\n`);
      } else {
        console.log(`❌ Failed to retry job: ${result.error}\n`);
        process.exit(1);
      }

      process.exit(0);
    } catch (error) {
      console.error('Error retrying job:', error);
      process.exit(1);
    }
  });

// Stats command
program
  .command('stats')
  .description('Show DLQ statistics for all queues')
  .action(async () => {
    try {
      const shopifyQueue = getShopifyWebhooksQueue();
      const slackQueue = getSlackWebhooksQueue();

      const [shopifyFailed, slackFailed] = await Promise.all([
        shopifyQueue.getFailedCount(),
        slackQueue.getFailedCount(),
      ]);

      console.log(`\n📊 Dead Letter Queue Statistics`);
      console.log(`${'='.repeat(80)}\n`);
      console.log(`Shopify Webhooks: ${shopifyFailed} failed jobs`);
      console.log(`Slack Webhooks: ${slackFailed} failed jobs`);
      console.log(`\nTotal Failed Jobs: ${shopifyFailed + slackFailed}\n`);

      process.exit(0);
    } catch (error) {
      console.error('Error getting stats:', error);
      process.exit(1);
    }
  });

program.parse();
