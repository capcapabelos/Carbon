#!/usr/bin/env tsx
// Test Slack signature verification

import crypto from 'crypto';

// From your .env file
const SLACK_SIGNING_SECRET = '8bb81ac3b6cf6d1e6f4efa912b5826ee';

// Example from ngrok (one of the failing requests)
const timestamp = '1761719522';
const body = '{"token":"NzhJ9h2nCxMwuuukfL1SWuEm","challenge":"PgncNqlw0CmNtOEoMcrpBnq7LchdpQK8Qxibn5dENJ1d7HnciBk0","type":"url_verification"}';
const receivedSignature = 'v0=daa30d60686c628c70f172ebce805b4d11751a3b463eff2b4fd2cd90afc43b33';

// Create the signature base
const base = `v0:${timestamp}:${body}`;

// Generate expected signature
const hmac = crypto.createHmac('sha256', SLACK_SIGNING_SECRET);
hmac.update(base);
const expectedSignature = `v0=${hmac.digest('hex')}`;

console.log('\n🔍 Slack Signature Verification Test');
console.log('='.repeat(80));
console.log('\nInput:');
console.log('  Timestamp:', timestamp);
console.log('  Body:', body);
console.log('  Signing Secret:', SLACK_SIGNING_SECRET);
console.log('\nSignature Comparison:');
console.log('  Received:  ', receivedSignature);
console.log('  Expected:  ', expectedSignature);
console.log('  Match:     ', receivedSignature === expectedSignature ? '✅ YES' : '❌ NO');

// Check if timestamp is too old
const fiveMinutesAgo = Math.floor(Date.now() / 1000) - (60 * 5);
const timestampNum = parseInt(timestamp, 10);
const isTimestampValid = timestampNum >= fiveMinutesAgo;

console.log('\nTimestamp Validation:');
console.log('  Request Time:', new Date(timestampNum * 1000).toISOString());
console.log('  Current Time:', new Date().toISOString());
console.log('  5 Min Ago:   ', new Date(fiveMinutesAgo * 1000).toISOString());
console.log('  Valid:       ', isTimestampValid ? '✅ YES' : '❌ NO (too old)');

console.log('\n' + '='.repeat(80));

// Try with alternative signing secrets (the commented ones in .env)
const alternativeSecrets = [
  '5fe7b0735c2e82430ac0e703280cc55b',
  '6f5ceddf3b9e12394c0746550437f776',
];

console.log('\n🔍 Testing Alternative Signing Secrets:');
alternativeSecrets.forEach((secret, index) => {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(base);
  const sig = `v0=${hmac.digest('hex')}`;
  const match = sig === receivedSignature;
  console.log(`\n  Alternative ${index + 1}: ${secret}`);
  console.log(`    Match: ${match ? '✅ YES - USE THIS ONE!' : '❌ NO'}`);
});

console.log('\n');
