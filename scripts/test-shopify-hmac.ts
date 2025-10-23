/**
 * Shopify Webhook HMAC Verification Test Script
 * 
 * This script helps you test HMAC signature verification locally
 * to debug webhook signature issues.
 * 
 * Usage:
 * 1. Get a real webhook payload from Shopify (check your server logs)
 * 2. Get the HMAC from the X-Shopify-Hmac-Sha256 header
 * 3. Run: npx ts-node scripts/test-shopify-hmac.ts
 */

import * as crypto from 'crypto';
import * as readline from 'readline';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function question(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => {
      resolve(answer);
    });
  });
}

async function testHMAC() {
  console.log('🔐 Shopify Webhook HMAC Verification Tester\n');
  
  // Get inputs
  const secret = await question('Enter your SHOPIFY_WEBHOOK_SECRET: ');
  console.log('\nEnter the webhook body (paste JSON, then press Enter twice):\n');
  
  let body = '';
  const bodyLines: string[] = [];
  
  rl.on('line', (line) => {
    if (line === '') {
      body = bodyLines.join('\n');
      rl.close();
    } else {
      bodyLines.push(line);
    }
  });
  
  rl.on('close', async () => {
    if (!body) {
      body = bodyLines.join('\n');
    }
    
    const receivedHmac = await question('\nEnter the X-Shopify-Hmac-Sha256 header value: ');
    
    console.log('\n' + '='.repeat(60));
    console.log('🧪 RUNNING HMAC VERIFICATION TEST');
    console.log('='.repeat(60) + '\n');
    
    // Calculate HMAC
    const calculatedHmac = crypto
      .createHmac('sha256', secret)
      .update(body, 'utf8')
      .digest('base64');
    
    // Alternative method using Buffer
    const calculatedHmacAlt = crypto
      .createHmac('sha256', secret)
      .update(Buffer.from(body, 'utf8'))
      .digest('base64');
    
    console.log('📊 Results:');
    console.log('-'.repeat(60));
    console.log(`Secret (first 8 chars): ${secret.substring(0, 8)}...`);
    console.log(`Body length: ${body.length} bytes`);
    console.log(`Body preview: ${body.substring(0, 100)}...`);
    console.log('');
    console.log(`Received HMAC:    ${receivedHmac}`);
    console.log(`Calculated HMAC:  ${calculatedHmac}`);
    console.log(`Calculated (Alt): ${calculatedHmacAlt}`);
    console.log('');
    
    const match = receivedHmac === calculatedHmac;
    const matchAlt = receivedHmac === calculatedHmacAlt;
    
    if (match || matchAlt) {
      console.log('✅ SUCCESS! HMAC signatures match!');
      if (matchAlt && !match) {
        console.log('   (Matched using alternative Buffer method)');
      }
    } else {
      console.log('❌ FAILURE! HMAC signatures DO NOT match!');
      console.log('');
      console.log('🔍 Troubleshooting:');
      console.log('   1. Check that you\'re using SHOPIFY_WEBHOOK_SECRET (not SHOPIFY_API_SECRET)');
      console.log('   2. Ensure the body is EXACTLY as received (no formatting/parsing)');
      console.log('   3. Verify you copied the complete body and header');
      console.log('   4. Check for any whitespace or newline differences');
      console.log('');
      console.log('📖 See SHOPIFY_WEBHOOK_FIX.md for detailed instructions');
    }
    
    console.log('\n' + '='.repeat(60));
    process.exit(match || matchAlt ? 0 : 1);
  });
}

// Run if executed directly
if (require.main === module) {
  testHMAC().catch(console.error);
}

export { testHMAC };
