# Meta Integration (Facebook / Instagram) - Network Connectivity Fix

## 🔴 Problem
Meta webhooks are experiencing network-level connectivity issues. Requests from Meta are **not reaching** the webhook endpoint. This is a network delivery failure, not a code or signature problem.

## 🎯 Root Causes

### 1. **Ngrok URL Changes on Restart**
- Ngrok generates a **new random URL** every time it restarts
- Meta still has the **old URL** configured in the app settings
- **Solution**: Update Meta webhook URL after each ngrok restart OR use a permanent ngrok domain

### 2. **Incorrect Webhook URL in Meta Dashboard**
- The callback URL in Meta Developer Console might be:
  - Pointing to `localhost` (not accessible externally)
  - Using an old/expired ngrok URL
  - Using the wrong path
- **Correct URL format**: `https://<your-ngrok-url>/api/integrations/meta/webhooks`

### 3. **Missing Environment Variables**
- `FACEBOOK_WEBHOOK_VERIFY_TOKEN` not set or incorrect
- `FACEBOOK_APP_SECRET` not set (needed for signature verification)
- These must match what's configured in Meta Developer Console

### 4. **Meta Can't Reach Ngrok Free Tier**
- Free ngrok URLs sometimes have interstitial warning pages
- Meta's webhook validator might fail on these warnings
- **Solution**: Use ngrok with authentication bypass or upgrade to paid plan

## 📋 Step-by-Step Fix

### Step 1: Verify Environment Variables

Check your `.env` file has these variables set:

```bash
# Facebook/Meta Configuration
FACEBOOK_APP_ID=594561926708574
FACEBOOK_APP_SECRET=1910007790cfe2b5b880adf34cfd9e58
FACEBOOK_WEBHOOK_VERIFY_TOKEN=perro
```

✅ **Current Status**: These are already set in your `.env` file.

### Step 2: Ensure Ngrok is Running

```bash
# Check if ngrok is running
ps aux | grep ngrok

# If not running, start it
ngrok http 3000

# Get your current ngrok URL
curl -s http://localhost:4040/api/tunnels | grep -o '"public_url":"https://[^"]*"' | head -1
```

✅ **Current Status**: Ngrok is running at `https://3bfee5e340a2.ngrok-free.app`

### Step 3: Test Your Webhook Endpoint

Run the diagnostic script:

```bash
# Make the script executable
chmod +x scripts/test-meta-webhook.ts

# Run the diagnostic
npx ts-node scripts/test-meta-webhook.ts
```

This will:
- ✅ Check if ngrok is accessible
- ✅ Verify environment variables are set
- ✅ Test the GET endpoint (verification)
- ✅ Test the POST endpoint (event handling)
- ✅ Check external accessibility
- 📋 Provide Meta configuration instructions with your current ngrok URL

### Step 4: Configure Meta Developer Console

1. **Go to Meta Developer Console**
   - Visit: https://developers.facebook.com/apps
   - Select your app: **594561926708574**

2. **Navigate to Webhooks**
   - Click on "Webhooks" in the left sidebar
   - OR go to: https://developers.facebook.com/apps/594561926708574/webhooks/

3. **Configure Webhook Subscription**
   
   For **Facebook Pages**:
   - Click "Add Subscription" under "Page"
   - Enter:
     - **Callback URL**: `https://3bfee5e340a2.ngrok-free.app/api/integrations/meta/webhooks`
     - **Verify Token**: `perro` (must match `FACEBOOK_WEBHOOK_VERIFY_TOKEN`)
   - Select subscription fields:
     - ✅ `messages` - For page messages/DMs
     - ✅ `feed` - For page posts
     - ✅ `message_reads` - For read receipts
     - ✅ `messaging_postbacks` - For button clicks
   - Click **"Verify and Save"**

   For **Instagram**:
   - Click "Add Subscription" under "Instagram"
   - Enter:
     - **Callback URL**: `https://3bfee5e340a2.ngrok-free.app/api/integrations/meta/webhooks`
     - **Verify Token**: `perro`
   - Select subscription fields:
     - ✅ `messages`
     - ✅ `messaging_postbacks`
     - ✅ `message_echoes`
     - ✅ `mentions`
   - Click **"Verify and Save"**

4. **Verify the Subscription**
   - Meta will send a GET request to verify the URL
   - You should see in your logs: `[Facebook Webhook] ✅ URL verificada exitosamente.`
   - The subscription status should show "Active" ✅

### Step 5: Test with a Real Event

After subscribing:

1. **For Facebook Page**: 
   - Send a message to your Facebook Page
   - Check your terminal for webhook logs

2. **For Instagram**:
   - Send a DM to your connected Instagram account
   - Check your terminal for webhook logs

Expected log output:
```
[Meta Webhook] ✅ Evento Verificado Recibido (Cuerpo): {...}
[Facebook Processor] 🚀 INICIANDO Procesamiento Asíncrono: Tipo messages para Page ID: ...
```

## 🔧 Common Issues and Solutions

### Issue 1: "URL Verification Failed"
**Symptoms**: Meta shows "The URL couldn't be validated" or "Connection refused"

**Solutions**:
1. ✅ Ensure ngrok is running: `ps aux | grep ngrok`
2. ✅ Check the ngrok URL is accessible: Visit it in browser
3. ✅ Verify the verify token matches: `echo $FACEBOOK_WEBHOOK_VERIFY_TOKEN`
4. ✅ Check your webhook GET handler returns the challenge correctly

### Issue 2: "Ngrok Warning Page"
**Symptoms**: Meta sees ngrok's "You are about to visit..." warning page

**Solutions**:
1. **Option A - Free ngrok**: Suppress the warning
   ```bash
   ngrok http 3000 --domain=your-reserved-domain.ngrok-free.app
   ```

2. **Option B - Paid ngrok**: Get a permanent subdomain
   - Sign up at https://ngrok.com/pricing
   - Get a permanent URL like `storelyai.ngrok.io`
   - No more URL updates needed!

### Issue 3: "Signature Verification Failed"
**Symptoms**: Logs show `❌ FALLO DE FIRMA: Hashes no coinciden`

**Solutions**:
1. ✅ Verify `FACEBOOK_APP_SECRET` is correct:
   - Go to: https://developers.facebook.com/apps/594561926708574/settings/basic/
   - Copy the "App Secret" (not the App ID)
   - Update `.env` file

2. ✅ Ensure you're reading the raw body correctly (already implemented in route.ts)

### Issue 4: "Events Not Received"
**Symptoms**: Verification works, but no events arrive

**Solutions**:
1. ✅ Check webhook subscription is "Active" in Meta console
2. ✅ Verify you've subscribed to the correct fields
3. ✅ Ensure the Page/Instagram account is connected to your app
4. ✅ Check app is not in Development Mode restrictions
5. ✅ Look for errors in Meta's Webhooks dashboard

## 🚨 Critical: Ngrok URL Management

**⚠️ IMPORTANT**: Free ngrok URLs change every restart!

### Current Ngrok URL
```
https://3bfee5e340a2.ngrok-free.app
```

### When Ngrok Restarts:
1. Get new URL: `curl -s http://localhost:4040/api/tunnels | grep public_url`
2. Update Meta webhook URL in Developer Console
3. Re-verify the subscription

### Permanent Solution Options:

**Option 1: Ngrok Paid Plan** ($8/month)
- Get permanent subdomain: `storelyai.ngrok.io`
- No URL updates needed
- Better for production

**Option 2: Deploy to Production**
- Use Vercel/Netlify production URL
- Example: `https://storelyai.vercel.app/api/integrations/meta/webhooks`
- Permanent, no changes needed

**Option 3: Use Ngrok Reserved Domain** (Free tier)
- Reserve a domain in ngrok dashboard
- Start with: `ngrok http 3000 --domain=<your-reserved-domain>.ngrok-free.app`

## 🔄 Quick Recovery Script

Save this as `scripts/update-meta-webhook.sh`:

```bash
#!/bin/bash

# Get current ngrok URL
NGROK_URL=$(curl -s http://localhost:4040/api/tunnels | grep -o '"public_url":"https://[^"]*"' | head -1 | cut -d'"' -f4)

if [ -z "$NGROK_URL" ]; then
    echo "❌ Ngrok not running!"
    exit 1
fi

WEBHOOK_URL="${NGROK_URL}/api/integrations/meta/webhooks"

echo "🔗 Current Webhook URL:"
echo "   $WEBHOOK_URL"
echo ""
echo "📋 Update this URL in Meta Developer Console:"
echo "   https://developers.facebook.com/apps/594561926708574/webhooks/"
echo ""
echo "📝 Verify Token: perro"
```

Make it executable and run:
```bash
chmod +x scripts/update-meta-webhook.sh
./scripts/update-meta-webhook.sh
```

## ✅ Verification Checklist

Before considering this fixed, verify:

- [ ] Ngrok is running and accessible
- [ ] Environment variables are set correctly
- [ ] Diagnostic script passes all tests
- [ ] Meta webhook URL is updated with current ngrok URL
- [ ] Webhook subscription shows "Active" in Meta console
- [ ] GET verification request succeeds
- [ ] Test event (message/post) triggers webhook
- [ ] Logs show event processing started

## 📊 Testing Your Fix

Run the diagnostic script:
```bash
npx ts-node scripts/test-meta-webhook.ts
```

Expected output:
```
🚀 Meta Webhook Diagnostic Tool
============================================================
🔍 Step 1: Checking Ngrok Status
============================================================
✅ Ngrok is running
   Public URL: https://3bfee5e340a2.ngrok-free.app

============================================================
🔍 Step 2: Checking Environment Variables
============================================================
✅ FACEBOOK_APP_ID: 594561926...
✅ FACEBOOK_APP_SECRET: 1910007790...
✅ FACEBOOK_WEBHOOK_VERIFY_TOKEN: perro...

============================================================
🔍 Step 3: Testing Webhook Endpoint (GET - Verification)
============================================================
✅ Webhook verification endpoint works correctly
   Response: test_challenge_123

============================================================
🔍 Step 4: Testing Webhook Endpoint (POST - Events)
============================================================
✅ Webhook POST endpoint responds correctly
   Status: 200

============================================================
🔍 Step 5: Checking External Access
============================================================
✅ Endpoint is externally accessible
   Status: 200

============================================================
📋 Meta App Configuration Instructions
============================================================
[Instructions with your current ngrok URL]

============================================================
✅ Diagnostic Complete
============================================================
```

## 🎯 Next Steps

1. **Run the diagnostic script** to verify everything is working
2. **Update Meta webhook URL** with the current ngrok URL shown in the diagnostic output
3. **Test with a real event** (send a message to your page)
4. **Monitor logs** for successful event processing
5. **Consider getting a permanent ngrok domain** or deploying to production

## 🆘 Still Having Issues?

If issues persist:

1. **Check Meta's Webhook Logs**:
   - Go to: https://developers.facebook.com/apps/594561926708574/webhooks/
   - Click "Test" button next to your subscription
   - Check the response

2. **Enable Debug Logs**:
   - Logs are already comprehensive in `route.ts`
   - Check terminal output when Meta sends requests

3. **Verify App Permissions**:
   - Ensure your app has necessary permissions
   - Check app is not restricted in Development Mode

4. **Test Locally First**:
   ```bash
   curl -X GET "http://localhost:3000/api/integrations/meta/webhooks?hub.mode=subscribe&hub.verify_token=perro&hub.challenge=test123"
   ```

## 📚 Related Files

- Webhook Handler: `app/api/integrations/meta/webhooks/route.ts`
- Diagnostic Script: `scripts/test-meta-webhook.ts`
- Environment Config: `.env`
- This Documentation: `META_WEBHOOK_FIX.md`

---

**Last Updated**: October 23, 2025
**Current Ngrok URL**: `https://3bfee5e340a2.ngrok-free.app`
**Status**: Ready for configuration
