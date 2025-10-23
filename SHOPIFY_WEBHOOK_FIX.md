# Shopify Webhook HMAC Signature Verification - Troubleshooting Guide

## The Problem
You're getting an HMAC signature mismatch error when Shopify sends webhooks to your app. This means the signature calculated by your server doesn't match what Shopify sent.

## Common Causes & Solutions

### 1. **INCORRECT WEBHOOK SECRET** (Most Common)
The `SHOPIFY_API_SECRET` in your `.env` is **NOT** the same as the webhook secret.

#### How to Get the Correct Webhook Secret:

**Option A: From Shopify Partner Dashboard (for Custom Apps)**
1. Go to your [Shopify Partner Dashboard](https://partners.shopify.com/)
2. Click on your app "StorelyAI"
3. Go to "Configuration" → "Webhooks"
4. Look for the **"Webhook subscriptions signing secret"** or **"Client secret"**
5. Copy this value

**Option B: From Shopify Admin (for Private Apps)**
1. Log into your Shopify store admin
2. Go to Settings → Apps and sales channels → Develop apps
3. Click on your app
4. Go to "API credentials" tab
5. Look for **"API secret key"** (this is what you need for webhooks)

**Option C: Using Shopify CLI**
```bash
shopify app config use
# This will show your app configuration including the correct secret
```

#### Update Your .env File:
```env
# Add this new variable with the correct webhook secret
SHOPIFY_WEBHOOK_SECRET=YOUR_ACTUAL_WEBHOOK_SECRET_HERE

# Keep your existing API secret (used for OAuth)
SHOPIFY_API_SECRET=8c6b55fd7d2a0f30cc06b67e5f2f41d4
```

### 2. **BODY PARSING ISSUE**
The webhook body must be read as raw bytes exactly as received from Shopify, before any JSON parsing.

✅ **Already Fixed** - The route now:
- Reads body with `request.text()` before verification
- Includes runtime configuration to ensure proper body handling

### 3. **CHARACTER ENCODING ISSUE**
Sometimes the body encoding can cause issues.

**Try this alternative verification method:**

Update `/lib/webhooks/security/shopify/security.ts` to also try buffer-based verification:

```typescript
// Try both UTF-8 string and raw buffer approaches
const generatedHashBuffer = crypto
    .createHmac('sha256', SHOPIFY_WEBHOOK_SECRET)
    .update(Buffer.from(rawBody, 'utf8'))
    .digest();
```

### 4. **USING THE WRONG ENDPOINT**
Your `shopify.app.toml` shows:
```toml
uri = "https://storelyai.vercel.app/api/shopify/webhooks"
```

But your actual endpoint is:
```
/api/integrations/shopify/webhooks/listener
```

**ACTION REQUIRED:** Update `shopify.app.toml`:
```toml
[[webhooks.subscriptions]]
uri = "https://storelyai.vercel.app/api/integrations/shopify/webhooks/listener"
compliance_topics = [ "customers/data_request", "customers/redact", "shop/redact" ]
```

Then redeploy your webhooks:
```bash
shopify app config push
```

## Testing the Fix

### Step 1: Update Environment Variable
```bash
# Add to your .env file
SHOPIFY_WEBHOOK_SECRET=your_actual_secret_here
```

### Step 2: Restart Your Development Server
```bash
# Stop your current server (Ctrl+C)
npm run dev
# or
yarn dev
```

### Step 3: Test with a Real Webhook
Trigger a webhook from Shopify (e.g., create a product) and check the console logs.

You should now see:
```
🔐 [SHOPIFY_SECURITY] Using webhook secret (xxxxxxxx...) for verification
🔐 [SHOPIFY_SECURITY] Raw body length: 1795 bytes
🔐 [SHOPIFY_SECURITY] Raw body first 100 chars: {"id":123...
✅ [SHOPIFY_SECURITY] Signature verified successfully.
```

### Step 4: Test with Shopify CLI (Recommended)
```bash
shopify app webhook trigger --topic products/create --api-version 2025-04
```

## Still Not Working?

### Debug Checklist:
1. ✅ Using the correct webhook secret (not API secret)
2. ✅ Reading raw body before any parsing
3. ✅ Webhook URL in Shopify matches your actual endpoint
4. ✅ Environment variables loaded correctly (restart server after changes)
5. ✅ No middleware interfering with body parsing

### Advanced Debugging:

Enable super verbose logging by adding this to `security.ts`:

```typescript
console.log('🔐 [DEBUG] Full raw body:', rawBody);
console.log('🔐 [DEBUG] Secret being used:', SHOPIFY_WEBHOOK_SECRET);
console.log('🔐 [DEBUG] HMAC from header:', hmacHeader);
```

**⚠️ WARNING:** Remove these logs in production as they expose sensitive data!

## Quick Reference: Environment Variables

```env
# OAuth Authentication (used for installing the app)
SHOPIFY_API_KEY=a0f3598698f796710ae6252e2417b103
SHOPIFY_API_SECRET=8c6b55fd7d2a0f30cc06b67e5f2f41d4

# Webhook Verification (what you need for HMAC)
SHOPIFY_WEBHOOK_SECRET=YOUR_WEBHOOK_SECRET_HERE  # ← ADD THIS!
```

## Additional Resources
- [Shopify Webhook Signature Verification](https://shopify.dev/docs/apps/build/webhooks/subscribe/https#step-5-verify-the-webhook)
- [Shopify CLI Configuration](https://shopify.dev/docs/apps/tools/cli/configuration)
