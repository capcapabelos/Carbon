/**
 * Test Script for Slack Webhook Listener
 * 
 * This script tests the Slack webhook listener endpoint to verify:
 * 1. The endpoint is reachable
 * 2. Signature verification is working correctly
 * 3. URL verification challenge response
 * 4. Event handling
 */

import crypto from 'crypto';

// Configuration
const SLACK_SIGNING_SECRET = process.env.SLACK_SIGNING_SECRET || '5fe7b0735c2e82430ac0e703280cc55b';
const WEBHOOK_URL = process.env.SLACK_WEBHOOK_URL || 'https://c5aa3aebfde3.ngrok-free.app/api/integrations/slack/webhooks/listener';

/**
 * Generate a valid Slack signature for testing
 */
function generateSlackSignature(body: string, timestamp: string): string {
    const base = `v0:${timestamp}:${body}`;
    const hmac = crypto.createHmac('sha256', SLACK_SIGNING_SECRET);
    hmac.update(base);
    return `v0=${hmac.digest('hex')}`;
}

/**
 * Test 1: URL Verification Challenge
 */
async function testUrlVerification() {
    console.log('\n🧪 Test 1: URL Verification Challenge');
    console.log('=' .repeat(50));
    
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify({
        token: 'test_token',
        challenge: 'test_challenge_string',
        type: 'url_verification'
    });
    
    const signature = generateSlackSignature(body, timestamp);
    
    try {
        const response = await fetch(WEBHOOK_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-slack-signature': signature,
                'x-slack-request-timestamp': timestamp
            },
            body: body
        });
        
        const data = await response.json();
        
        if (response.ok && data.challenge === 'test_challenge_string') {
            console.log('✅ PASSED: URL verification challenge response is correct');
            console.log(`   Response: ${JSON.stringify(data)}`);
            return true;
        } else {
            console.log('❌ FAILED: URL verification challenge failed');
            console.log(`   Status: ${response.status}`);
            console.log(`   Response: ${JSON.stringify(data)}`);
            return false;
        }
    } catch (error: any) {
        console.log('❌ FAILED: Network error or endpoint unreachable');
        console.log(`   Error: ${error.message}`);
        return false;
    }
}

/**
 * Test 2: Invalid Signature Rejection
 */
async function testInvalidSignature() {
    console.log('\n🧪 Test 2: Invalid Signature Rejection');
    console.log('=' .repeat(50));
    
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify({
        type: 'event_callback',
        event: {
            type: 'message',
            text: 'Test message'
        }
    });
    
    const invalidSignature = 'v0=invalid_signature';
    
    try {
        const response = await fetch(WEBHOOK_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-slack-signature': invalidSignature,
                'x-slack-request-timestamp': timestamp
            },
            body: body
        });
        
        if (response.status === 403) {
            console.log('✅ PASSED: Invalid signature correctly rejected (403)');
            return true;
        } else {
            console.log('❌ FAILED: Invalid signature not rejected properly');
            console.log(`   Expected: 403, Got: ${response.status}`);
            return false;
        }
    } catch (error: any) {
        console.log('❌ FAILED: Network error');
        console.log(`   Error: ${error.message}`);
        return false;
    }
}

/**
 * Test 3: Valid Event Message
 */
async function testValidEventMessage() {
    console.log('\n🧪 Test 3: Valid Event Message');
    console.log('=' .repeat(50));
    
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify({
        token: 'test_token',
        team_id: 'T12345678',
        api_app_id: 'A12345678',
        type: 'event_callback',
        event: {
            type: 'message',
            channel: 'C12345678',
            user: 'U12345678',
            text: 'Hello! This is a test message with urgente keyword',
            ts: '1234567890.123456'
        },
        event_time: parseInt(timestamp)
    });
    
    const signature = generateSlackSignature(body, timestamp);
    
    try {
        const response = await fetch(WEBHOOK_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-slack-signature': signature,
                'x-slack-request-timestamp': timestamp
            },
            body: body
        });
        
        if (response.status === 200) {
            console.log('✅ PASSED: Valid event message accepted (200 OK)');
            console.log('   Check your server logs for message processing confirmation');
            return true;
        } else {
            console.log('❌ FAILED: Valid event message not accepted');
            console.log(`   Status: ${response.status}`);
            const text = await response.text();
            console.log(`   Response: ${text}`);
            return false;
        }
    } catch (error: any) {
        console.log('❌ FAILED: Network error');
        console.log(`   Error: ${error.message}`);
        return false;
    }
}

/**
 * Test 4: Check Endpoint Accessibility
 */
async function testEndpointAccessibility() {
    console.log('\n🧪 Test 4: Endpoint Accessibility (GET request)');
    console.log('=' .repeat(50));
    
    try {
        const response = await fetch(WEBHOOK_URL, {
            method: 'GET'
        });
        
        const data = await response.json();
        
        if (response.status === 405 && data.message?.includes('not allowed')) {
            console.log('✅ PASSED: Endpoint is reachable and properly rejects GET requests');
            return true;
        } else {
            console.log('⚠️  WARNING: Endpoint reachable but unexpected response');
            console.log(`   Status: ${response.status}`);
            console.log(`   Response: ${JSON.stringify(data)}`);
            return false;
        }
    } catch (error: any) {
        console.log('❌ FAILED: Endpoint not accessible');
        console.log(`   Error: ${error.message}`);
        console.log('   Make sure:');
        console.log('   1. Next.js dev server is running (npm run dev)');
        console.log('   2. ngrok is running (ngrok http 3000)');
        console.log('   3. WEBHOOK_URL is correct in .env');
        return false;
    }
}

/**
 * Test 5: Old Timestamp Rejection
 */
async function testOldTimestampRejection() {
    console.log('\n🧪 Test 5: Old Timestamp Rejection (> 5 minutes)');
    console.log('=' .repeat(50));
    
    // Generate a timestamp from 6 minutes ago
    const sixMinutesAgo = Math.floor(Date.now() / 1000) - (60 * 6);
    const timestamp = sixMinutesAgo.toString();
    const body = JSON.stringify({
        type: 'event_callback',
        event: {
            type: 'message',
            text: 'Test message'
        }
    });
    
    const signature = generateSlackSignature(body, timestamp);
    
    try {
        const response = await fetch(WEBHOOK_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-slack-signature': signature,
                'x-slack-request-timestamp': timestamp
            },
            body: body
        });
        
        if (response.status === 403) {
            console.log('✅ PASSED: Old timestamp correctly rejected (403)');
            return true;
        } else {
            console.log('❌ FAILED: Old timestamp not rejected');
            console.log(`   Expected: 403, Got: ${response.status}`);
            return false;
        }
    } catch (error: any) {
        console.log('❌ FAILED: Network error');
        console.log(`   Error: ${error.message}`);
        return false;
    }
}

/**
 * Main Test Runner
 */
async function runAllTests() {
    console.log('\n╔══════════════════════════════════════════════════╗');
    console.log('║   Slack Webhook Listener Test Suite             ║');
    console.log('╚══════════════════════════════════════════════════╝');
    console.log(`\n📍 Testing endpoint: ${WEBHOOK_URL}`);
    console.log(`🔐 Using signing secret: ${SLACK_SIGNING_SECRET.substring(0, 8)}...`);
    
    const results = {
        passed: 0,
        failed: 0,
        total: 5
    };
    
    // Run all tests
    if (await testEndpointAccessibility()) results.passed++;
    else results.failed++;
    
    if (await testUrlVerification()) results.passed++;
    else results.failed++;
    
    if (await testInvalidSignature()) results.passed++;
    else results.failed++;
    
    if (await testOldTimestampRejection()) results.passed++;
    else results.failed++;
    
    if (await testValidEventMessage()) results.passed++;
    else results.failed++;
    
    // Summary
    console.log('\n' + '='.repeat(50));
    console.log('📊 TEST RESULTS SUMMARY');
    console.log('='.repeat(50));
    console.log(`✅ Passed: ${results.passed}/${results.total}`);
    console.log(`❌ Failed: ${results.failed}/${results.total}`);
    
    if (results.failed === 0) {
        console.log('\n🎉 All tests passed! Your Slack webhook listener is working correctly.');
    } else {
        console.log('\n⚠️  Some tests failed. Please check the errors above.');
    }
    
    console.log('\n📝 Next Steps:');
    console.log('1. Update your Slack App Event Subscription URL to:');
    console.log(`   ${WEBHOOK_URL}`);
    console.log('2. Save and verify the URL in Slack App Dashboard');
    console.log('3. Send a test message in your Slack workspace');
    console.log('4. Check your server logs for incoming events\n');
}

// Run the tests
runAllTests().catch(console.error);
