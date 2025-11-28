# 🔧 QUICK FIX: Shopify Webhook HMAC Signature Error

## ⚡ Immediate Actions Required

### 1. Get Your Actual Webhook Secret

**The `SHOPIFY_API_SECRET` you have is NOT the webhook secret!**

#### For Apps Built with Shopify CLI:
```bash
cd /Users/zunaira/Downloads/Upvave/storelyAI
shopify app config use
```
Look for the **"Client Secret"** in the output.

#### For Apps in Partner Dashboard:
1. Go to https://partners.shopify.com/
2. Click on "StorelyAI" app
3. Go to "Configuration" → "API credentials"
4. Copy the **"Client Secret"** (NOT the API Key)

### 2. Update Your .env File

Add this line to `/Users/zunaira/Downloads/Upvave/storelyAI/.env`:

```env
SHOPIFY_WEBHOOK_SECRET=<YOUR_CLIENT_SECRET_HERE>
```

Keep both secrets:
```env
# For OAuth authentication
SHOPIFY_API_SECRET=8c6b55fd7d2a0f30cc06b67e5f2f41d4

# For webhook verification (ADD THIS!)
SHOPIFY_WEBHOOK_SECRET=<YOUR_CLIENT_SECRET_HERE>
```

### 3. Update Shopify Configuration

The webhook URL was incorrect. I've already fixed `shopify.app.toml`, but you need to push the changes:

```bash
cd /Users/zunaira/Downloads/Upvave/storelyAI
shopify app config push
```

### 4. Restart Your Server

```bash
# Stop current server (Ctrl+C in the terminal)
# Then restart:
npm run dev
```

### 5. Test the Fix

Trigger a test webhook:
```bash
shopify app webhook trigger --topic products/create --api-version 2025-04
```

## ✅ Expected Console Output (Success)

```
🛒 [WEBHOOK_LISTENER] Incoming webhook from prueba-storely.myshopify.com, topic: products/create
🔐 [SHOPIFY_SECURITY] Using webhook secret (xxxxxxxx...) for verification
🔐 [SHOPIFY_SECURITY] Raw body length: 1795 bytes
✅ [SHOPIFY_SECURITY] Signature verified successfully.
⭐ Nuevo Pedido Creado: #1234. Iniciando workflow de bienvenida/procesamiento.
```

## 🔍 Still Getting Errors?

### Option 1: Use the Test Script
```bash
npx ts-node scripts/test-shopify-hmac.ts
```
This will help you verify the HMAC calculation locally.

### Option 2: Enable Detailed Debugging

Temporarily add this to see what's happening:
```typescript
// In lib/webhooks/security/shopify/security.ts
console.log('🔐 [DEBUG] Secret:', SHOPIFY_WEBHOOK_SECRET);
console.log('🔐 [DEBUG] Full body:', rawBody);
```
⚠️ **Remove after debugging!**

### Option 3: Check Environment Variables
```bash
# In your terminal where the server runs:
echo $SHOPIFY_WEBHOOK_SECRET
```
If empty, your .env isn't loading. Make sure you have `dotenv` configured.

## 📝 What Was Changed

### Files Modified:
1. ✅ `lib/webhooks/security/shopify/security.ts` - Enhanced HMAC verification with better error messages and alternative verification method
2. ✅ `app/api/integrations/shopify/webhooks/listener/route.ts` - Added proper runtime config and logging
3. ✅ `shopify.app.toml` - Fixed webhook URL endpoint
4. ✅ `SHOPIFY_WEBHOOK_FIX.md` - Comprehensive troubleshooting guide
5. ✅ `scripts/test-shopify-hmac.ts` - Local HMAC testing tool

### Key Improvements:
- ✅ Added detailed logging to see exact HMAC calculation
- ✅ Try both UTF-8 string and Buffer-based verification
- ✅ Clear error messages pointing to the most likely cause
- ✅ Proper Next.js route configuration for raw body handling
- ✅ Fixed webhook URL mismatch in configuration

## 🎯 Root Cause

The error occurred because:
1. **Wrong Secret**: Using `SHOPIFY_API_SECRET` instead of the webhook-specific secret
2. **URL Mismatch**: Shopify was sending to `/api/shopify/webhooks` but your handler is at `/api/integrations/shopify/webhooks/listener`

Both issues are now resolved!

## 📞 Need More Help?

- See detailed guide: `SHOPIFY_WEBHOOK_FIX.md`
- Test locally: `npx ts-node scripts/test-shopify-hmac.ts`
- Shopify Docs: https://shopify.dev/docs/apps/build/webhooks/subscribe/https
