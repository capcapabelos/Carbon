/**
 * Slack Integration Health Check
 * 
 * This script checks the health of the Slack integration and reports any issues.
 */

import fs from 'fs';
import path from 'path';

interface HealthCheck {
  name: string;
  status: 'pass' | 'fail' | 'warning';
  message: string;
  fix?: string;
}

const checks: HealthCheck[] = [];

/**
 * Check environment variables
 */
function checkEnvironmentVariables(): void {
  const requiredVars = [
    'SLACK_CLIENT_ID',
    'SLACK_CLIENT_SECRET',
    'SLACK_SIGNING_SECRET',
    'SLACK_REDIRECT_URI',
    'SLACK_WEBHOOK_URL'
  ];
  
  const envPath = path.join(process.cwd(), '.env');
  
  if (!fs.existsSync(envPath)) {
    checks.push({
      name: 'Environment Variables',
      status: 'fail',
      message: '.env file not found',
      fix: 'Create a .env file in the project root'
    });
    return;
  }
  
  const envContent = fs.readFileSync(envPath, 'utf-8');
  const missingVars = requiredVars.filter(varName => !envContent.includes(varName));
  
  if (missingVars.length > 0) {
    checks.push({
      name: 'Environment Variables',
      status: 'fail',
      message: `Missing variables: ${missingVars.join(', ')}`,
      fix: 'Add the missing variables to your .env file'
    });
  } else {
    // Check if URLs are using current ngrok URL
    const ngrokUrlMatch = envContent.match(/SLACK_REDIRECT_URI=https:\/\/([^/]+)/);
    if (ngrokUrlMatch) {
      checks.push({
        name: 'Environment Variables',
        status: 'pass',
        message: `All required variables present. Using ngrok URL: ${ngrokUrlMatch[1]}`
      });
    } else {
      checks.push({
        name: 'Environment Variables',
        status: 'pass',
        message: 'All required variables present'
      });
    }
  }
}

/**
 * Check if ngrok is running
 */
async function checkNgrok(): Promise<void> {
  try {
    const response = await fetch('http://localhost:4040/api/tunnels');
    if (!response.ok) {
      throw new Error('ngrok API not responding');
    }
    
    const data = await response.json();
    const tunnel = data.tunnels?.[0];
    
    if (tunnel && tunnel.public_url) {
      checks.push({
        name: 'ngrok Status',
        status: 'pass',
        message: `Running on ${tunnel.public_url}`
      });
    } else {
      checks.push({
        name: 'ngrok Status',
        status: 'fail',
        message: 'No active tunnels found',
        fix: 'Start ngrok: ngrok http 3000'
      });
    }
  } catch (error) {
    checks.push({
      name: 'ngrok Status',
      status: 'fail',
      message: 'ngrok is not running',
      fix: 'Start ngrok: ngrok http 3000'
    });
  }
}

/**
 * Check if Next.js dev server is running
 */
async function checkNextServer(): Promise<void> {
  try {
    const response = await fetch('http://localhost:3000/api/integrations/slack/webhooks/listener', {
      method: 'GET'
    });
    
    if (response.status === 405) {
      checks.push({
        name: 'Next.js Server',
        status: 'pass',
        message: 'Running on port 3000'
      });
    } else {
      checks.push({
        name: 'Next.js Server',
        status: 'warning',
        message: `Unexpected response status: ${response.status}`,
        fix: 'Verify the webhook listener endpoint is properly configured'
      });
    }
  } catch (error) {
    checks.push({
      name: 'Next.js Server',
      status: 'fail',
      message: 'Not running or not responding',
      fix: 'Start Next.js: npm run dev'
    });
  }
}

/**
 * Check if listener endpoint file exists
 */
function checkListenerEndpoint(): void {
  const listenerPath = path.join(
    process.cwd(),
    'app',
    'api',
    'integrations',
    'slack',
    'webhooks',
    'listener',
    'route.ts'
  );
  
  if (fs.existsSync(listenerPath)) {
    const content = fs.readFileSync(listenerPath, 'utf-8');
    
    // Check for key functions
    const hasSignatureVerification = content.includes('verifySlackSignature');
    const hasUrlVerification = content.includes('url_verification');
    const hasEventProcessing = content.includes('processSlackEventAsync');
    
    if (hasSignatureVerification && hasUrlVerification && hasEventProcessing) {
      checks.push({
        name: 'Webhook Listener',
        status: 'pass',
        message: 'Endpoint exists with all required functionality'
      });
    } else {
      const missing = [];
      if (!hasSignatureVerification) missing.push('signature verification');
      if (!hasUrlVerification) missing.push('URL verification');
      if (!hasEventProcessing) missing.push('event processing');
      
      checks.push({
        name: 'Webhook Listener',
        status: 'warning',
        message: `Missing: ${missing.join(', ')}`,
        fix: 'Review the listener implementation'
      });
    }
  } else {
    checks.push({
      name: 'Webhook Listener',
      status: 'fail',
      message: 'Listener endpoint file not found',
      fix: 'Create the listener endpoint at app/api/integrations/slack/webhooks/listener/route.ts'
    });
  }
}

/**
 * Check URL consistency
 */
async function checkUrlConsistency(): Promise<void> {
  try {
    // Get ngrok URL
    const ngrokResponse = await fetch('http://localhost:4040/api/tunnels');
    const ngrokData = await ngrokResponse.json();
    const ngrokUrl = ngrokData.tunnels?.[0]?.public_url;
    
    if (!ngrokUrl) {
      checks.push({
        name: 'URL Consistency',
        status: 'warning',
        message: 'Cannot verify - ngrok not running'
      });
      return;
    }
    
    // Check .env file
    const envPath = path.join(process.cwd(), '.env');
    const envContent = fs.readFileSync(envPath, 'utf-8');
    
    const redirectUriMatch = envContent.match(/SLACK_REDIRECT_URI=(https:\/\/[^\s]+)/);
    const webhookUrlMatch = envContent.match(/SLACK_WEBHOOK_URL=(https:\/\/[^\s]+)/);
    
    const issues = [];
    
    if (redirectUriMatch && !redirectUriMatch[1].includes(ngrokUrl)) {
      issues.push('SLACK_REDIRECT_URI uses different URL');
    }
    
    if (webhookUrlMatch && !webhookUrlMatch[1].includes(ngrokUrl)) {
      issues.push('SLACK_WEBHOOK_URL uses different URL');
    }
    
    if (issues.length > 0) {
      checks.push({
        name: 'URL Consistency',
        status: 'fail',
        message: issues.join(', '),
        fix: 'Run: ./scripts/setup-slack-urls.sh to update URLs'
      });
    } else {
      checks.push({
        name: 'URL Consistency',
        status: 'pass',
        message: 'All URLs match current ngrok URL'
      });
    }
  } catch (error) {
    checks.push({
      name: 'URL Consistency',
      status: 'warning',
      message: 'Cannot verify URL consistency'
    });
  }
}

/**
 * Display results
 */
function displayResults(): void {
  console.log('\n╔═══════════════════════════════════════════════════════╗');
  console.log('║      Slack Integration Health Check Report           ║');
  console.log('╚═══════════════════════════════════════════════════════╝\n');
  
  const passCount = checks.filter(c => c.status === 'pass').length;
  const failCount = checks.filter(c => c.status === 'fail').length;
  const warnCount = checks.filter(c => c.status === 'warning').length;
  
  checks.forEach(check => {
    const icon = check.status === 'pass' ? '✅' : check.status === 'fail' ? '❌' : '⚠️';
    console.log(`${icon} ${check.name}`);
    console.log(`   ${check.message}`);
    if (check.fix) {
      console.log(`   💡 Fix: ${check.fix}`);
    }
    console.log('');
  });
  
  console.log('═══════════════════════════════════════════════════════');
  console.log(`\n📊 Summary: ${passCount} passed, ${failCount} failed, ${warnCount} warnings\n`);
  
  if (failCount === 0 && warnCount === 0) {
    console.log('🎉 All checks passed! Your Slack integration is ready.\n');
    console.log('Next steps:');
    console.log('1. Update Slack App Dashboard with current URLs');
    console.log('2. Run: npx tsx scripts/test-slack-webhook.ts');
    console.log('3. Test in Slack workspace\n');
  } else if (failCount > 0) {
    console.log('❌ Critical issues found. Please fix the failed checks above.\n');
  } else {
    console.log('⚠️  Minor issues found. Review warnings above.\n');
  }
  
  console.log('For detailed setup instructions, see:');
  console.log('• SLACK_WEBHOOK_SETUP.md');
  console.log('• SLACK_INTEGRATION_CHECKLIST.md\n');
}

/**
 * Main function
 */
async function runHealthCheck(): Promise<void> {
  console.log('Running health checks...\n');
  
  // Run all checks
  checkEnvironmentVariables();
  checkListenerEndpoint();
  await checkNgrok();
  await checkNextServer();
  await checkUrlConsistency();
  
  // Display results
  displayResults();
}

// Run the health check
runHealthCheck().catch(console.error);
