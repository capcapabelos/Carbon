# Slack Integration Webhook Testing Guide

## 🔍 Current Issue
Events are not arriving to the local listener endpoint, meaning Slack cannot reach the webhook via ngrok.

## ✅ What's Already Set Up
- ✅ Listener endpoint at `/api/integrations/slack/webhooks/listener`
- ✅ Signature verification implemented (HMAC-SHA256)
- ✅ Event subscriptions configured in Slack dashboard
- ✅ OAuth scopes configured
- ✅ ngrok running on port 3000
- ✅ Next.js dev server running

## 🛠️ Resolution Steps

### 1. Update Environment Variables
The `.env` file has been updated with the current ngrok URL:

```bash
SLACK_CLIENT_ID=9645923668167.9658264899207
SLACK_CLIENT_SECRET=596b44e9709bef7368ce3aa3c6c8aa0e
SLACK_REDIRECT_URI=https://c5aa3aebfde3.ngrok-free.app/api/integrations/slack/callback
SLACK_SIGNING_SECRET=5fe7b0735c2e82430ac0e703280cc55b
SLACK_WEBHOOK_URL=https://c5aa3aebfde3.ngrok-free.app/api/integrations/slack/webhooks/listener
```

⚠️ **Important**: ngrok free plan generates a new URL every time it restarts!

### 2. Test the Webhook Listener Locally

Run the test script to verify everything is working:

```bash
npx tsx scripts/test-slack-webhook.ts
```

This will test:
- ✅ Endpoint accessibility
- ✅ URL verification challenge
- ✅ Signature validation
- ✅ Old timestamp rejection
- ✅ Valid event processing

### 3. Update Slack App Configuration

Go to your Slack App Dashboard: https://api.slack.com/apps

#### A. Update Event Subscriptions URL

1. Navigate to **Features** → **Event Subscriptions**
2. Enable Events: **ON**
3. Update the Request URL to:
   ```
   https://c5aa3aebfde3.ngrok-free.app/api/integrations/slack/webhooks/listener
   ```
4. Slack will send a verification challenge - if your endpoint is working, you'll see ✅ Verified
5. Click **Save Changes**

#### B. Verify Event Subscriptions

Make sure these events are subscribed under **Subscribe to bot events**:

**Required Events:**
- ✅ `message.channels` - Messages in public channels
- ✅ `message.groups` - Messages in private channels
- ✅ `message.im` - Direct messages to bot
- ✅ `message.mpim` - Group direct messages
- ✅ `app_mention` - When bot is mentioned

**Optional Events** (for history/read functionality):
- `channel_history_changed` - When channel history changes
- `group_history_changed` - When private channel history changes
- `im_history_changed` - When DM history changes

#### C. Verify OAuth Scopes

Navigate to **OAuth & Permissions** → **Scopes**

**Bot Token Scopes** (Required):
- ✅ `channels:history` - Read messages in public channels
- ✅ `channels:read` - View basic info about public channels
- ✅ `groups:history` - Read messages in private channels
- ✅ `groups:read` - View basic info about private channels
- ✅ `im:history` - Read messages in DMs
- ✅ `im:read` - View basic info about DMs
- ✅ `mpim:history` - Read messages in group DMs
- ✅ `mpim:read` - View basic info about group DMs
- ✅ `chat:write` - Send messages as bot
- ✅ `users:read` - View users in workspace
- ✅ `channels:join` - Join public channels

**Note**: If you add/remove scopes, you must **reinstall the app** to your workspace.

#### D. Verify Interactivity & Shortcuts (if needed)

If you plan to use interactive components:
1. Navigate to **Interactivity & Shortcuts**
2. Enable Interactivity: **ON**
3. Update Request URL to:
   ```
   https://c5aa3aebfde3.ngrok-free.app/api/integrations/slack/actions
   ```

### 4. Test from Slack

#### Manual Testing:
1. Go to your Slack workspace
2. Invite your bot to a channel: `/invite @YourBotName`
3. Send a test message in the channel
4. Check your terminal logs for incoming webhook events

You should see output like:
```
🔔 ============ SLACK WEBHOOK RECEIVED ============
⏰ Timestamp: 2025-10-21T15:39:22.123Z
📊 Event Type: event_callback
🎯 Event Callback Details:
   - Team ID: T12345678
   - Event Type: message
   - Channel: C12345678
   - User: U12345678
   - Text: Hello bot!
✅ Responding 200 OK (Response time: 45ms)
```

#### Test Keywords:
Send these messages to test different flows:
- "urgente" - Should trigger urgent workflow
- "ayuda" (in DM) - Should get help response from bot

### 5. Common Issues & Solutions

#### Issue: "url_verification failed"
**Solution**: 
- Make sure ngrok is running: `ngrok http 3000`
- Verify the URL in Slack matches the current ngrok URL
- Run the test script to verify the endpoint is reachable

#### Issue: "Invalid signature"
**Solution**:
- Verify `SLACK_SIGNING_SECRET` in `.env` matches Slack App dashboard
- Check that the signing secret hasn't been regenerated in Slack
- Restart your Next.js dev server after updating `.env`

#### Issue: "No logs in terminal"
**Possible causes**:
1. **Wrong ngrok URL** - ngrok URL changed (restart ngrok updates the URL)
2. **Slack can't reach ngrok** - Check ngrok is running and not showing errors
3. **Event subscription URL not updated** - Update in Slack dashboard
4. **Bot not in channel** - Invite bot: `/invite @YourBotName`
5. **Wrong event types subscribed** - Verify event subscriptions in Slack

**Debug steps**:
```bash
# 1. Check ngrok is running and get current URL
curl -s http://localhost:4040/api/tunnels | grep -o '"public_url":"[^"]*"'

# 2. Check ngrok logs for incoming requests
# Visit: http://localhost:4040/inspect/http

# 3. Test endpoint manually
curl -X GET https://c5aa3aebfde3.ngrok-free.app/api/integrations/slack/webhooks/listener

# 4. Run the test script
npx tsx scripts/test-slack-webhook.ts
```

#### Issue: "Challenge verification failed"
**Solution**:
- The endpoint must respond with `{ "challenge": "<received_challenge>" }` within 3 seconds
- Check your server logs - the enhanced logging should show the challenge being received and sent back

### 6. Monitoring & Debugging

#### View ngrok Inspect Interface
Visit: http://localhost:4040/inspect/http

This shows:
- All HTTP requests passing through ngrok
- Request/response details
- Timing information
- Replay feature for debugging

#### View Application Logs
Watch your Next.js terminal for:
```
🔔 ============ SLACK WEBHOOK RECEIVED ============
```

#### Slack Event Delivery Monitor
In Slack App Dashboard:
1. Go to **Event Subscriptions**
2. Scroll to **Event Delivery Monitor**
3. See recent delivery attempts and response codes

### 7. Restart ngrok (when needed)

When you restart ngrok, you get a new URL. Follow these steps:

```bash
# 1. Stop ngrok (Ctrl+C)
# 2. Start ngrok again
ngrok http 3000

# 3. Get new URL
curl -s http://localhost:4040/api/tunnels | python3 -m json.tool

# 4. Update .env file with new URL
# SLACK_REDIRECT_URI=https://NEW_URL.ngrok-free.app/api/integrations/slack/callback
# SLACK_WEBHOOK_URL=https://NEW_URL.ngrok-free.app/api/integrations/slack/webhooks/listener

# 5. Restart Next.js server (Ctrl+C, then npm run dev)

# 6. Update Slack App Dashboard URLs:
#    - Event Subscriptions Request URL
#    - OAuth Redirect URL
#    - Interactivity Request URL (if applicable)

# 7. Run test script
npx tsx scripts/test-slack-webhook.ts
```

### 8. Automated ngrok URL Management (Optional)

To avoid manual updates, consider using ngrok with a custom domain (paid plan) or create a helper script:

```typescript
// scripts/update-slack-urls.ts
import { execSync } from 'child_process';
import fs from 'fs';

function getNgrokUrl(): string {
  const output = execSync('curl -s http://localhost:4040/api/tunnels').toString();
  const tunnels = JSON.parse(output);
  return tunnels.tunnels[0]?.public_url || '';
}

function updateEnvFile(newUrl: string) {
  const envPath = '.env';
  let envContent = fs.readFileSync(envPath, 'utf-8');
  
  envContent = envContent.replace(
    /SLACK_REDIRECT_URI=https:\/\/[^/]+/,
    `SLACK_REDIRECT_URI=${newUrl}`
  );
  
  envContent = envContent.replace(
    /SLACK_WEBHOOK_URL=https:\/\/[^/]+/,
    `SLACK_WEBHOOK_URL=${newUrl}/api/integrations/slack/webhooks/listener`
  );
  
  fs.writeFileSync(envPath, envContent);
  console.log(`✅ Updated .env with ngrok URL: ${newUrl}`);
}

const ngrokUrl = getNgrokUrl();
if (ngrokUrl) {
  updateEnvFile(ngrokUrl);
  console.log('\n📋 Next steps:');
  console.log('1. Restart your Next.js dev server');
  console.log('2. Update Event Subscriptions URL in Slack App Dashboard to:');
  console.log(`   ${ngrokUrl}/api/integrations/slack/webhooks/listener`);
} else {
  console.error('❌ Could not retrieve ngrok URL. Is ngrok running?');
}
```

## 🎯 Success Criteria

Your Slack integration is working correctly when:

1. ✅ Test script shows all tests passing
2. ✅ Slack App Dashboard shows "Verified" next to Event Subscriptions URL
3. ✅ Terminal logs show incoming webhook requests
4. ✅ Messages in Slack channels trigger events
5. ✅ Bot can respond to messages and mentions

## 📚 Additional Resources

- [Slack Events API Documentation](https://api.slack.com/events-api)
- [Slack Request Verification](https://api.slack.com/authentication/verifying-requests-from-slack)
- [ngrok Documentation](https://ngrok.com/docs)
- [Next.js API Routes](https://nextjs.org/docs/api-routes/introduction)

## 🆘 Need Help?

If you're still experiencing issues:

1. Check ngrok inspect interface: http://localhost:4040
2. Review Slack Event Delivery Monitor in App Dashboard
3. Run test script with verbose logging
4. Check server terminal for error messages
5. Verify all environment variables are set correctly

---

**Last Updated**: October 21, 2025  
**ngrok URL**: https://c5aa3aebfde3.ngrok-free.app  
**Webhook Endpoint**: /api/integrations/slack/webhooks/listener
