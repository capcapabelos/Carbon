#!/usr/bin/env ts-node
/**
 * Meta Webhook Diagnostic Tool
 * 
 * This script tests the Meta webhook endpoint to diagnose connectivity issues.
 * It verifies:
 * 1. Ngrok is running and accessible
 * 2. Environment variables are configured
 * 3. Webhook endpoint is reachable
 * 4. Signature verification works correctly
 */

import crypto from 'crypto';

const COLORS = {
  reset: '\x1b[0m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
};

function log(message: string, color: string = COLORS.reset) {
  console.log(`${color}${message}${COLORS.reset}`);
}

function logSection(title: string) {
  console.log('\n' + '='.repeat(60));
  log(title, COLORS.cyan);
  console.log('='.repeat(60));
}

async function checkNgrok() {
  logSection('🔍 Step 1: Checking Ngrok Status');
  
  try {
    const response = await fetch('http://localhost:4040/api/tunnels');
    const data: any = await response.json();
    
    if (data.tunnels && data.tunnels.length > 0) {
      const httpsTunnel = data.tunnels.find((t: any) => t.public_url.startsWith('https://'));
      if (httpsTunnel) {
        log(`✅ Ngrok is running`, COLORS.green);
        log(`   Public URL: ${httpsTunnel.public_url}`, COLORS.blue);
        return httpsTunnel.public_url;
      }
    }
    
    log('❌ No HTTPS tunnel found', COLORS.red);
    log('   Please start ngrok with: ngrok http 3000', COLORS.yellow);
    return null;
  } catch (error) {
    log('❌ Cannot connect to ngrok API', COLORS.red);
    log('   Is ngrok running? Start it with: ngrok http 3000', COLORS.yellow);
    return null;
  }
}

async function checkEnvironment() {
  logSection('🔍 Step 2: Checking Environment Variables');
  
  const requiredVars = [
    'FACEBOOK_APP_ID',
    'FACEBOOK_APP_SECRET',
    'FACEBOOK_WEBHOOK_VERIFY_TOKEN',
  ];
  
  let allPresent = true;
  
  for (const varName of requiredVars) {
    if (process.env[varName]) {
      log(`✅ ${varName}: ${process.env[varName]?.substring(0, 10)}...`, COLORS.green);
    } else {
      log(`❌ ${varName}: NOT SET`, COLORS.red);
      allPresent = false;
    }
  }
  
  return allPresent;
}

async function testWebhookEndpoint(baseUrl: string) {
  logSection('🔍 Step 3: Testing Webhook Endpoint (GET - Verification)');
  
  const verifyToken = process.env.FACEBOOK_WEBHOOK_VERIFY_TOKEN || 'test_token';
  const challenge = 'test_challenge_123';
  const mode = 'subscribe';
  
  const url = `${baseUrl}/api/integrations/meta/webhooks?hub.mode=${mode}&hub.verify_token=${verifyToken}&hub.challenge=${challenge}`;
  
  log(`Testing URL: ${url}`, COLORS.blue);
  
  try {
    const response = await fetch(url);
    const text = await response.text();
    
    if (response.status === 200 && text === challenge) {
      log('✅ Webhook verification endpoint works correctly', COLORS.green);
      log(`   Response: ${text}`, COLORS.blue);
      return true;
    } else {
      log(`❌ Unexpected response`, COLORS.red);
      log(`   Status: ${response.status}`, COLORS.yellow);
      log(`   Expected: ${challenge}`, COLORS.yellow);
      log(`   Got: ${text}`, COLORS.yellow);
      return false;
    }
  } catch (error: any) {
    log('❌ Failed to connect to webhook endpoint', COLORS.red);
    log(`   Error: ${error.message}`, COLORS.yellow);
    return false;
  }
}

function generateTestSignature(body: string, secret: string): string {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(body);
  return 'sha256=' + hmac.digest('hex');
}

async function testWebhookPost(baseUrl: string) {
  logSection('🔍 Step 4: Testing Webhook Endpoint (POST - Events)');
  
  const appSecret = process.env.FACEBOOK_APP_SECRET;
  if (!appSecret) {
    log('❌ FACEBOOK_APP_SECRET not set, skipping POST test', COLORS.red);
    return false;
  }
  
  const testBody = {
    object: 'page',
    entry: [{
      id: 'test_page_id',
      time: Date.now(),
      changes: [{
        field: 'feed',
        value: {
          item: 'status',
          verb: 'add',
          post_id: 'test_post_123'
        }
      }]
    }]
  };
  
  const bodyString = JSON.stringify(testBody);
  const signature = generateTestSignature(bodyString, appSecret);
  
  const url = `${baseUrl}/api/integrations/meta/webhooks`;
  
  log(`Testing URL: ${url}`, COLORS.blue);
  log(`Test payload: ${bodyString.substring(0, 100)}...`, COLORS.blue);
  
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': signature,
      },
      body: bodyString,
    });
    
    if (response.status === 200) {
      log('✅ Webhook POST endpoint responds correctly', COLORS.green);
      log(`   Status: ${response.status}`, COLORS.blue);
      return true;
    } else {
      log(`⚠️  Unexpected status code`, COLORS.yellow);
      log(`   Status: ${response.status}`, COLORS.yellow);
      const text = await response.text();
      log(`   Response: ${text}`, COLORS.yellow);
      return false;
    }
  } catch (error: any) {
    log('❌ Failed to POST to webhook endpoint', COLORS.red);
    log(`   Error: ${error.message}`, COLORS.yellow);
    return false;
  }
}

function printMetaSetupInstructions(ngrokUrl: string) {
  logSection('📋 Meta App Configuration Instructions');
  
  const webhookUrl = `${ngrokUrl}/api/integrations/meta/webhooks`;
  const verifyToken = process.env.FACEBOOK_WEBHOOK_VERIFY_TOKEN || 'YOUR_VERIFY_TOKEN';
  
  log('To configure Meta webhooks:', COLORS.cyan);
  log('');
  log('1. Go to https://developers.facebook.com/apps', COLORS.yellow);
  log(`2. Select your app (ID: ${process.env.FACEBOOK_APP_ID || 'YOUR_APP_ID'})`, COLORS.yellow);
  log('3. In the left sidebar, click "Webhooks"', COLORS.yellow);
  log('4. Click "Add Subscription" for the product (Page, Instagram, etc.)', COLORS.yellow);
  log('5. Enter the following details:', COLORS.yellow);
  log('');
  log(`   Callback URL: ${webhookUrl}`, COLORS.green);
  log(`   Verify Token: ${verifyToken}`, COLORS.green);
  log('');
  log('6. Select the fields you want to subscribe to:', COLORS.yellow);
  log('   - For Pages: messages, feed, message_reads', COLORS.blue);
  log('   - For Instagram: messages, messaging_postbacks, message_echoes', COLORS.blue);
  log('7. Click "Verify and Save"', COLORS.yellow);
  log('');
  log('⚠️  IMPORTANT: Ngrok URLs change every restart!', COLORS.red);
  log('   You must update the callback URL in Meta when ngrok restarts.', COLORS.red);
  log('');
  log('💡 TIP: Use a paid ngrok plan for a permanent subdomain:', COLORS.cyan);
  log('   https://ngrok.com/pricing', COLORS.blue);
}

async function checkExternalAccess(ngrokUrl: string) {
  logSection('🔍 Step 5: Checking External Access (Meta\'s Perspective)');
  
  const webhookUrl = `${ngrokUrl}/api/integrations/meta/webhooks`;
  
  log('Testing if Meta can reach your webhook...', COLORS.blue);
  log(`URL: ${webhookUrl}`, COLORS.blue);
  
  try {
    // Try to access it without ngrok warning headers
    const response = await fetch(webhookUrl + '?hub.mode=subscribe&hub.verify_token=test&hub.challenge=test', {
      headers: {
        'User-Agent': 'facebookexternalua', // Simulate Meta's user agent
      }
    });
    
    if (response.status === 200 || response.status === 403) {
      log('✅ Endpoint is externally accessible', COLORS.green);
      log(`   Status: ${response.status}`, COLORS.blue);
      
      if (response.status === 403) {
        log('   (403 is expected with wrong verify token)', COLORS.yellow);
      }
      return true;
    } else {
      log(`⚠️  Unexpected response: ${response.status}`, COLORS.yellow);
      return false;
    }
  } catch (error: any) {
    log('❌ Cannot access endpoint externally', COLORS.red);
    log(`   Error: ${error.message}`, COLORS.yellow);
    return false;
  }
}

async function main() {
  log('\n🚀 Meta Webhook Diagnostic Tool', COLORS.magenta);
  log('This tool will help diagnose Meta webhook connectivity issues\n', COLORS.magenta);
  
  // Step 1: Check Ngrok
  const ngrokUrl = await checkNgrok();
  if (!ngrokUrl) {
    log('\n❌ Cannot proceed without ngrok. Please start it and try again.', COLORS.red);
    process.exit(1);
  }
  
  // Step 2: Check Environment
  const envOk = await checkEnvironment();
  if (!envOk) {
    log('\n⚠️  Missing environment variables. Please set them in .env', COLORS.yellow);
  }
  
  // Step 3: Test GET endpoint
  await testWebhookEndpoint(ngrokUrl);
  
  // Step 4: Test POST endpoint
  await testWebhookPost(ngrokUrl);
  
  // Step 5: Check external access
  await checkExternalAccess(ngrokUrl);
  
  // Print setup instructions
  printMetaSetupInstructions(ngrokUrl);
  
  logSection('✅ Diagnostic Complete');
  log('Review the results above to identify any issues.', COLORS.green);
  log('If all checks pass, configure your Meta app with the URL shown above.', COLORS.green);
}

main().catch(console.error);
