# Slack Integration - Complete Checklist

## ✅ Phase 1: Local Environment Setup

- [x] **ngrok is running**
  - Running on port 3000
  - Current URL: `https://c5aa3aebfde3.ngrok-free.app`
  
- [x] **Next.js dev server is running**
  - Running on port 3000
  - Development mode with turbo
  
- [x] **Environment variables configured**
  - `SLACK_CLIENT_ID` ✅
  - `SLACK_CLIENT_SECRET` ✅
  - `SLACK_SIGNING_SECRET` ✅
  - `SLACK_REDIRECT_URI` ✅ (updated to current ngrok URL)
  - `SLACK_WEBHOOK_URL` ✅ (newly added)

- [x] **Webhook listener endpoint created**
  - Path: `/app/api/integrations/slack/webhooks/listener/route.ts`
  - POST method implemented ✅
  - Signature verification ✅
  - URL verification challenge ✅
  - Event routing ✅
  - Enhanced logging ✅

- [x] **Test script created**
  - Path: `/scripts/test-slack-webhook.ts`
  - All tests passing (5/5) ✅

- [x] **Setup automation script created**
  - Path: `/scripts/setup-slack-urls.sh`
  - Executable permissions set ✅

---

## ⚠️ Phase 2: Slack App Dashboard Configuration

### Step 1: Update Event Subscriptions URL

- [ ] **Navigate to Slack App Dashboard**
  - Go to: https://api.slack.com/apps
  - Select your app (App ID: 9645923668167.9658264899207)

- [ ] **Update Event Subscriptions**
  - Go to **Features** → **Event Subscriptions**
  - Enable Events: **ON**
  - Update Request URL to:
    ```
    https://c5aa3aebfde3.ngrok-free.app/api/integrations/slack/webhooks/listener
    ```
  - Wait for ✅ Verified status
  - Click **Save Changes**

### Step 2: Verify Event Subscriptions

- [ ] **Check subscribed bot events**
  - Under "Subscribe to bot events", verify these are enabled:
    - [ ] `message.channels`
    - [ ] `message.groups`
    - [ ] `message.im`
    - [ ] `message.mpim`
    - [ ] `app_mention`

- [ ] **Add additional events (optional for history reading)**
  - [ ] `channel_history_changed`
  - [ ] `group_history_changed`
  - [ ] `im_history_changed`

- [ ] **Save changes if any events were added**

### Step 3: Verify OAuth & Permissions

- [ ] **Navigate to OAuth & Permissions**
  - Go to **Features** → **OAuth & Permissions**

- [ ] **Verify Bot Token Scopes**
  - [ ] `channels:history`
  - [ ] `channels:read`
  - [ ] `groups:history`
  - [ ] `groups:read`
  - [ ] `im:history`
  - [ ] `im:read`
  - [ ] `mpim:history`
  - [ ] `mpim:read`
  - [ ] `chat:write`
  - [ ] `users:read`
  - [ ] `channels:join`

- [ ] **Update OAuth Redirect URL**
  - Update Redirect URL to:
    ```
    https://c5aa3aebfde3.ngrok-free.app/api/integrations/slack/callback
    ```
  - Click **Save URLs**

- [ ] **Reinstall app if scopes changed**
  - If you added/removed scopes, click "Reinstall to Workspace"
  - Authorize the app with new permissions

### Step 4: Verify App Credentials (Optional but Recommended)

- [ ] **Navigate to Basic Information**
  - Go to **Settings** → **Basic Information**

- [ ] **Verify Signing Secret**
  - Check that Signing Secret matches your `.env` file
  - If it doesn't match, update `.env` and restart Next.js server

---

## 🧪 Phase 3: Testing

### Pre-Test Verification

- [ ] **Run automated tests**
  ```bash
  npx tsx scripts/test-slack-webhook.ts
  ```
  - All tests should pass (5/5) ✅

- [ ] **Check ngrok inspector**
  - Visit: http://localhost:4040/inspect/http
  - Verify it's accessible and showing HTTP requests

- [ ] **Check Next.js server logs**
  - Terminal should show server is running
  - No errors in console

### Live Testing in Slack

- [ ] **Test 1: Bot invitation to channel**
  - Go to a test channel in Slack
  - Invite bot: `/invite @YourBotName`
  - Verify bot joined successfully

- [ ] **Test 2: Send a regular message**
  - Send any message in the channel
  - Check terminal logs for webhook event
  - Should see: `🔔 ============ SLACK WEBHOOK RECEIVED ============`

- [ ] **Test 3: Send "urgente" message**
  - Send a message containing "urgente"
  - Check logs for: `🚨 Clasificado como urgente. Disparando workflow.`

- [ ] **Test 4: Send DM to bot**
  - Send a direct message: "ayuda"
  - Bot should respond with help message

- [ ] **Test 5: Mention bot**
  - In a channel, mention bot: `@YourBotName hello`
  - Check logs for app_mention event

### Troubleshooting Tests

If tests fail, check:

- [ ] **ngrok URL matches in all locations**
  - `.env` file
  - Slack Event Subscriptions
  - Slack OAuth Redirect URLs

- [ ] **Signing secret is correct**
  - Matches between `.env` and Slack dashboard

- [ ] **Bot has required permissions**
  - All scopes are granted
  - App has been reinstalled after scope changes

- [ ] **Bot is in the channel**
  - Bot must be invited to private channels
  - Public channels may need explicit invitation

---

## 📊 Success Indicators

You'll know everything is working when:

1. ✅ **Slack App Dashboard shows "Verified"**
   - Green checkmark next to Event Subscriptions URL

2. ✅ **Terminal shows incoming webhooks**
   - Every Slack message triggers logs
   - Response times are < 100ms

3. ✅ **ngrok inspector shows requests**
   - POST requests to `/api/integrations/slack/webhooks/listener`
   - Status 200 responses

4. ✅ **Bot responds to messages**
   - DM with "ayuda" gets a response
   - Messages with "urgente" are flagged

5. ✅ **No retry attempts from Slack**
   - Check Event Delivery Monitor in Slack dashboard
   - No failed deliveries or retries

---

## 🔄 When ngrok Restarts (Quick Reference)

Every time ngrok restarts, you get a new URL. Quick fix:

```bash
# 1. Run the automated setup script
./scripts/setup-slack-urls.sh

# 2. Update Slack App Dashboard URLs (cannot be automated)
#    - Event Subscriptions Request URL
#    - OAuth Redirect URL

# 3. Restart Next.js server
# Press Ctrl+C in dev server terminal, then:
npm run dev

# 4. Test again
npx tsx scripts/test-slack-webhook.ts
```

---

## 📞 Getting Help

If you're stuck:

1. Check **ngrok inspector**: http://localhost:4040/inspect/http
2. Check **Slack Event Delivery Monitor** in App Dashboard
3. Review **server logs** for error messages
4. Run **test script** to identify which component is failing
5. Verify **all environment variables** are set correctly

---

## 📝 Notes

- Current ngrok URL: `https://c5aa3aebfde3.ngrok-free.app`
- Webhook endpoint: `/api/integrations/slack/webhooks/listener`
- Test script: `scripts/test-slack-webhook.ts`
- Setup script: `scripts/setup-slack-urls.sh`
- Full guide: `SLACK_WEBHOOK_SETUP.md`

**Last Updated**: October 21, 2025

---

**Status**: ✅ Local environment ready | ⚠️ Slack dashboard configuration pending
