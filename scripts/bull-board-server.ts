// scripts/bull-board-server.ts
/**
 * Standalone Bull Board Server
 * Run this separately for queue monitoring UI
 * Usage: npm run bull-board
 */

import express from 'express';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { getAllQueues } from '../lib/queues/definitions';
import { apiLogger } from '../lib/logger';

const PORT = parseInt(process.env.BULL_BOARD_PORT || '3001', 10);
const HOST = process.env.BULL_BOARD_HOST || 'localhost';

// Create Express app
const app = express();

// Create server adapter
const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/');

// Initialize Bull Board
try {
  const queues = getAllQueues();
  
  const { addQueue, removeQueue, setQueues, replaceQueues } = createBullBoard({
    queues: queues.map((queue) => new BullMQAdapter(queue)),
    serverAdapter: serverAdapter,
    options: {
      uiConfig: {
        boardTitle: 'StorelyAI Webhook Queues',
        boardLogo: {
          path: '',
          width: 0,
          height: 0,
        },
        miscLinks: [],
        favIcon: {
          default: '',
          alternative: '',
        },
      },
    },
  });

  apiLogger.info(
    { queueCount: queues.length, queues: queues.map((q) => q.name) },
    'Bull Board initialized with queues'
  );
} catch (error) {
  apiLogger.error({ error }, 'Failed to initialize Bull Board');
  process.exit(1);
}

// Mount Bull Board
app.use('/', serverAdapter.getRouter());

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    queues: getAllQueues().map((q) => q.name),
  });
});

// Start server
app.listen(PORT, HOST, () => {
  apiLogger.info(
    { port: PORT, host: HOST, url: `http://${HOST}:${PORT}` },
    'Bull Board server started'
  );
  console.log(`\n🎯 Bull Board UI available at: http://${HOST}:${PORT}\n`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  apiLogger.info('SIGTERM received, shutting down Bull Board server...');
  process.exit(0);
});

process.on('SIGINT', () => {
  apiLogger.info('SIGINT received, shutting down Bull Board server...');
  process.exit(0);
});
