// scripts/load-test.ts
/**
 * Load Testing Suite for Webhook Processing System
 * Simulates high-volume webhook traffic to test scalability
 */

import { Command } from 'commander';
import { getShopifyWebhooksQueue, getOutlookWebhooksQueue } from '@/lib/queues/definitions';
import { v4 as uuidv4 } from 'uuid';

const program = new Command();

// Test configuration
interface LoadTestConfig {
  totalEvents: number;
  concurrency: number;
  eventType: 'shopify' | 'outlook' | 'mixed';
  duration?: number; // milliseconds
  rampUp?: boolean;
}

// Shopify test data generators
const shopifyTopics = [
  'orders/create',
  'orders/updated',
  'products/create',
  'products/update',
  'customers/create',
  'customers/update',
];

function generateShopifyPayload(topic: string) {
  const baseId = Math.floor(Math.random() * 1000000000);
  
  switch (topic) {
    case 'orders/create':
    case 'orders/updated':
      return {
        id: baseId,
        email: `customer${baseId}@example.com`,
        created_at: new Date().toISOString(),
        total_price: (Math.random() * 500).toFixed(2),
        currency: 'USD',
        line_items: [
          {
            id: baseId + 1,
            title: `Product ${Math.floor(Math.random() * 100)}`,
            quantity: Math.floor(Math.random() * 5) + 1,
            price: (Math.random() * 100).toFixed(2),
          },
        ],
        customer: {
          id: baseId + 2,
          email: `customer${baseId}@example.com`,
          first_name: 'Test',
          last_name: 'Customer',
        },
      };

    case 'products/create':
    case 'products/update':
      return {
        id: baseId,
        title: `Test Product ${baseId}`,
        vendor: 'Test Vendor',
        product_type: 'Test Type',
        created_at: new Date().toISOString(),
        variants: [
          {
            id: baseId + 1,
            title: 'Default',
            price: (Math.random() * 100).toFixed(2),
            inventory_quantity: Math.floor(Math.random() * 100),
          },
        ],
      };

    case 'customers/create':
    case 'customers/update':
      return {
        id: baseId,
        email: `customer${baseId}@example.com`,
        first_name: 'Test',
        last_name: 'Customer',
        created_at: new Date().toISOString(),
        orders_count: Math.floor(Math.random() * 10),
        total_spent: (Math.random() * 1000).toFixed(2),
      };

    default:
      return { id: baseId };
  }
}

function generateShopifyEvent() {
  const topic = shopifyTopics[Math.floor(Math.random() * shopifyTopics.length)];
  const payload = generateShopifyPayload(topic);
  const shop = `load-test-${Math.floor(Math.random() * 10)}.myshopify.com`;

  return {
    id: `evt_shopify_${uuidv4()}`,
    type: topic,
    source: 'shopify' as const,
    timestamp: Date.now(),
    shop,
    payload,
    idempotencyKey: `${shop}-${topic}-${payload.id}`,
  };
}

// Outlook test data generator
function generateOutlookEvent() {
  const changeTypes = ['created', 'updated', 'deleted'];
  const resourceTypes = ['/me/messages', '/me/events'];
  const changeType = changeTypes[Math.floor(Math.random() * changeTypes.length)];
  const resource = resourceTypes[Math.floor(Math.random() * resourceTypes.length)];
  const resourceId = `AAMk${Math.random().toString(36).substring(2, 15)}`;
  const clientState = `state_${uuidv4()}`;

  return {
    changeType,
    clientState,
    resource,
    resourceData: {
      id: resourceId,
      '@odata.type': resource.includes('messages') ? '#Microsoft.Graph.Message' : '#Microsoft.Graph.Event',
      '@odata.etag': `W/"${Math.random().toString(36).substring(2)}"`,
    },
    subscriptionId: `sub_${uuidv4()}`,
    subscriptionExpirationDateTime: new Date(Date.now() + 86400000).toISOString(),
    tenantId: `tenant_${Math.random().toString(36).substring(2, 10)}`,
    receivedAt: new Date().toISOString(),
  };
}

// Load test execution
async function runLoadTest(config: LoadTestConfig) {
  console.log('\n🚀 Starting Load Test');
  console.log('='.repeat(80));
  console.log(`Total Events: ${config.totalEvents}`);
  console.log(`Concurrency: ${config.concurrency}`);
  console.log(`Event Type: ${config.eventType}`);
  console.log(`Duration: ${config.duration ? `${config.duration}ms` : 'N/A'}`);
  console.log(`Ramp Up: ${config.rampUp ? 'Yes' : 'No'}`);
  console.log('='.repeat(80) + '\n');

  const startTime = Date.now();
  const shopifyQueue = getShopifyWebhooksQueue();
  const outlookQueue = getOutlookWebhooksQueue();

  let completed = 0;
  let failed = 0;
  const errors: string[] = [];

  // Progress tracking
  const progressInterval = setInterval(() => {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    const rate = (completed / parseFloat(elapsed)).toFixed(2);
    console.log(
      `📊 Progress: ${completed}/${config.totalEvents} (${rate} events/sec) | ❌ Failed: ${failed}`
    );
  }, 2000);

  // Generate events
  const events = [];
  for (let i = 0; i < config.totalEvents; i++) {
    if (config.eventType === 'shopify') {
      events.push({ type: 'shopify', data: generateShopifyEvent() });
    } else if (config.eventType === 'outlook') {
      events.push({ type: 'outlook', data: generateOutlookEvent() });
    } else {
      // Mixed: 50% each type
      const rand = Math.random();
      if (rand < 0.5) {
        events.push({ type: 'shopify', data: generateShopifyEvent() });
      } else {
        events.push({ type: 'outlook', data: generateOutlookEvent() });
      }
    }
  }

  // Process events with concurrency control
  const chunks = [];
  for (let i = 0; i < events.length; i += config.concurrency) {
    chunks.push(events.slice(i, i + config.concurrency));
  }

  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const chunk = chunks[chunkIndex];

    // Ramp-up delay
    if (config.rampUp && chunkIndex > 0) {
      const delay = Math.min(100 * chunkIndex, 5000); // Max 5s delay
      await new Promise((resolve) => setTimeout(resolve, delay));
    }

    // Process chunk
    const promises = chunk.map(async (event) => {
      try {
        let queue;
        let jobName: string;
        let jobId: string;
        
        if (event.type === 'shopify') {
          queue = shopifyQueue;
          const shopifyData = event.data as any;
          jobName = shopifyData.type;
          jobId = shopifyData.id;
        } else {
          // outlook
          queue = outlookQueue;
          const outlookData = event.data as any;
          jobName = `outlook-webhook-${outlookData.changeType}`;
          jobId = `outlook-${outlookData.clientState}-${outlookData.resourceData.id}-${Date.now()}`;
        }
        
        await queue.add(jobName, event.data, {
          jobId: jobId,
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 1000,
          },
          removeOnComplete: {
            age: 3600,
            count: 100,
          },
          removeOnFail: {
            age: 86400,
            count: 1000,
          },
        });
        completed++;
      } catch (error) {
        failed++;
        const errorMsg = error instanceof Error ? error.message : String(error);
        if (errors.length < 10) {
          errors.push(errorMsg);
        }
      }
    });

    await Promise.all(promises);

    // Duration limit check
    if (config.duration && Date.now() - startTime >= config.duration) {
      console.log('\n⏰ Duration limit reached, stopping...\n');
      break;
    }
  }

  clearInterval(progressInterval);

  // Final results
  const totalTime = ((Date.now() - startTime) / 1000).toFixed(2);
  const avgRate = (completed / parseFloat(totalTime)).toFixed(2);

  console.log('\n📈 Load Test Results');
  console.log('='.repeat(80));
  console.log(`✅ Completed: ${completed}/${config.totalEvents}`);
  console.log(`❌ Failed: ${failed}`);
  console.log(`⏱️  Total Time: ${totalTime}s`);
  console.log(`📊 Average Rate: ${avgRate} events/sec`);
  console.log(`💾 Success Rate: ${((completed / config.totalEvents) * 100).toFixed(2)}%`);

  if (errors.length > 0) {
    console.log('\n❌ Sample Errors:');
    errors.slice(0, 5).forEach((err, i) => {
      console.log(`   ${i + 1}. ${err}`);
    });
  }

  console.log('='.repeat(80) + '\n');

  // Queue stats
  const [
    shopifyWaiting,
    shopifyActive,
    outlookWaiting,
    outlookActive,
  ] = await Promise.all([
    shopifyQueue.getWaitingCount(),
    shopifyQueue.getActiveCount(),
    outlookQueue.getWaitingCount(),
    outlookQueue.getActiveCount(),
  ]);

  console.log('📊 Current Queue Status:');
  console.log(`   Shopify: ${shopifyWaiting} waiting, ${shopifyActive} active`);
  console.log(`   Outlook: ${outlookWaiting} waiting, ${outlookActive} active\n`);

  process.exit(failed > 0 ? 1 : 0);
}

// CLI commands
program
  .name('load-test')
  .description('Load testing suite for webhook processing system')
  .version('1.0.0');

program
  .command('run')
  .description('Run a load test')
  .option('-n, --events <number>', 'Total number of events', '1000')
  .option('-c, --concurrency <number>', 'Concurrent events', '50')
  .option('-t, --type <type>', 'Event type (shopify|outlook|mixed)', 'mixed')
  .option('-d, --duration <ms>', 'Max duration in milliseconds')
  .option('--ramp-up', 'Enable gradual ramp-up')
  .action(async (options) => {
    const config: LoadTestConfig = {
      totalEvents: parseInt(options.events),
      concurrency: parseInt(options.concurrency),
      eventType: options.type,
      duration: options.duration ? parseInt(options.duration) : undefined,
      rampUp: options.rampUp || false,
    };

    await runLoadTest(config);
  });

program
  .command('stress')
  .description('Stress test with high load')
  .action(async () => {
    const config: LoadTestConfig = {
      totalEvents: 10000,
      concurrency: 100,
      eventType: 'mixed',
      rampUp: true,
    };

    await runLoadTest(config);
  });

program
  .command('spike')
  .description('Spike test with sudden burst')
  .action(async () => {
    const config: LoadTestConfig = {
      totalEvents: 5000,
      concurrency: 500,
      eventType: 'mixed',
      rampUp: false,
    };

    await runLoadTest(config);
  });

program
  .command('endurance')
  .description('Endurance test over extended period')
  .action(async () => {
    const config: LoadTestConfig = {
      totalEvents: 100000,
      concurrency: 20,
      eventType: 'mixed',
      duration: 600000, // 10 minutes
      rampUp: false,
    };

    await runLoadTest(config);
  });

program.parse();
