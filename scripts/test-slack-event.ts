#!/usr/bin/env tsx
/**
 * Test script to send a sample Slack event to the webhook listener
 * This simulates a real Slack event_callback to test the queue system
 */

import crypto from 'crypto';
import * as dotenv from 'dotenv';

// Load environment variables
dotenv.config({ path: '.env' });

const SLACK_SIGNING_SECRET = process.env.SLACK_SIGNING_SECRET || '8bb81ac3b6cf6d1e6f4efa912b5826ee';
const WEBHOOK_URL = 'http://localhost:3000/api/integrations/slack/webhooks/listener';

console.log('Using Signing Secret:', SLACK_SIGNING_SECRET);

// Sample event_callback payload (similar to what Slack sends)
const eventPayload = {
  token: 'NzhJ9h2nCxMwuuukfL1SWuEm',
  team_id: 'T01234567',
  api_app_id: 'A01234567',
  event: {
    type: 'message',
    channel: 'C01234567',
    user: 'U01234567',
    text: 'Hello from test!',
    ts: '1234567890.123456',
    event_ts: '1234567890.123456',
  },
  type: 'event_callback',
  event_id: 'Ev01234567',
  event_time: Math.floor(Date.now() / 1000),
};

async function sendTestEvent() {
  console.log('🧪 Sending test Slack event...\n');

  const body = JSON.stringify(eventPayload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  
  // Generate signature
  const base = `v0:${timestamp}:${body}`;
  const hmac = crypto.createHmac('sha256', SLACK_SIGNING_SECRET);
  hmac.update(base);
  const signature = `v0=${hmac.digest('hex')}`;

  console.log('Request Details:');
  console.log('  Timestamp:', timestamp);
  console.log('  Signature:', signature);
  console.log('  Event Type:', eventPayload.event.type);
  console.log('  Team ID:', eventPayload.team_id);
  console.log();

  try {
    const response = await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-slack-signature': signature,
        'x-slack-request-timestamp': timestamp,
      },
      body: body,
    });

    console.log('Response:');
    console.log('  Status:', response.status, response.statusText);
    
    if (response.status === 200) {
      console.log('  ✅ Event successfully queued!');
      console.log('\n📊 Check Bull Board to see the job:');
      console.log('  http://localhost:3001');
      console.log('\n💡 Or run: npm run dlq:stats');
    } else {
      const text = await response.text();
      console.log('  ❌ Failed:', text);
    }

  } catch (error) {
    console.error('❌ Error:', error instanceof Error ? error.message : String(error));
  }
}

sendTestEvent();
