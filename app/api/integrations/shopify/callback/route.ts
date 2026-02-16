// app/api/integrations/shopify/callback/route.ts
/**
 * Shopify OAuth Callback v3.0
 *
 * v3.0: Uses oauth_callback=shopify for new wizard flow, redirects to /dashboard/integraciones
 */

import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import axios from 'axios';
import supabaseAdmin from '@/lib/db/client';

const TABLE_NAME = 'api_connections';
const SHOPIFY_API_VERSION = '2025-04';
const DASHBOARD_PATH = '/dashboard/integraciones';

const WEBHOOK_TOPICS = [
  "products/create", "products/update", "products/delete",
  "inventory_levels/update",
  "orders/create", "orders/updated", "orders/paid", "orders/cancelled",
  "checkouts/create",
  "customers/create", "customers/update",
  "app/uninstalled",
];

function verifyHmac(query: Record<string, string>, hmac: string, secret: string): boolean {
  const message = Object.keys(query)
    .sort()
    .filter(key => key !== 'hmac')
    .map(key => `${key}=${query[key]}`)
    .join('&');
  const calculatedHmac = crypto.createHmac('sha256', secret).update(message).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(calculatedHmac), Buffer.from(hmac));
}

async function subscribeWebhook(shop: string, accessToken: string, topic: string) {
  const response = await axios.post(
    `https://${shop}/admin/api/${SHOPIFY_API_VERSION}/webhooks.json`,
    {
      webhook: {
        topic,
        address: `${process.env.WEBHOOK_BASE_URL}/api/integrations/shopify/webhooks/listener`,
        format: "json",
      },
    },
    { headers: { 'X-Shopify-Access-Token': accessToken, 'Content-Type': 'application/json' } },
  );
  if (response.status !== 201) throw new Error(`Failed to subscribe ${topic}`);
  return { topic, success: true, id: response.data.webhook.id };
}

export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams;
  const params = Object.fromEntries(searchParams.entries());
  const { code, shop, state, hmac } = params;
  const userId = state;
  const apiSecret = process.env.SHOPIFY_API_SECRET;
  const apiKey = process.env.SHOPIFY_API_KEY;

  const dashboardUrl = new URL(`${process.env.NEXT_PUBLIC_BASE_URL}${DASHBOARD_PATH}`);
  dashboardUrl.searchParams.set('oauth_callback', 'shopify');

  if (!shop || !code || !userId || !hmac || !apiKey || !apiSecret) {
    dashboardUrl.searchParams.set('status', 'error');
    dashboardUrl.searchParams.set('error', 'missing_params');
    return NextResponse.redirect(dashboardUrl);
  }

  // HMAC verification
  if (!verifyHmac(params as Record<string, string>, hmac, apiSecret)) {
    console.error(`❌ HMAC verification failed for: ${shop}`);
    dashboardUrl.searchParams.set('status', 'error');
    dashboardUrl.searchParams.set('error', 'hmac_verification_failed');
    return NextResponse.redirect(dashboardUrl);
  }

  try {
    // Exchange code for access token
    const tokenResponse = await axios.post(
      `https://${shop}/admin/oauth/access_token`,
      { client_id: apiKey, client_secret: apiSecret, code },
      { headers: { 'Content-Type': 'application/json' } },
    );

    const accessToken = tokenResponse.data.access_token;
    const scopes = tokenResponse.data.scope;

    // Save to Supabase
    const { error: dbError } = await supabaseAdmin.from(TABLE_NAME).upsert({
      user_id: userId, service_type: 'shopify', shop_domain: shop,
      access_token: accessToken, refresh_token: tokenResponse.data.refresh_token || null,
      connection_status: 'connected', scopes,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,service_type' });

    if (dbError) throw new Error(`DB Error: ${dbError.message}`);

    // Subscribe webhooks
    const webhookPromises = WEBHOOK_TOPICS.map(topic =>
      subscribeWebhook(shop, accessToken, topic).catch(e => {
        console.error(`❌ Webhook ${topic} failed:`, e.message);
        return { topic, success: false, error: e.message };
      }),
    );
    await Promise.all(webhookPromises);

    dashboardUrl.searchParams.set('status', 'success');
    dashboardUrl.searchParams.set('service', 'shopify');
    return NextResponse.redirect(dashboardUrl);

  } catch (error) {
    console.error('❌ Shopify callback error:', error);
    const errorMessage = error instanceof Error ? error.message : 'shopify_connection_failed';
    if (userId) {
      try {
        await supabaseAdmin.from(TABLE_NAME).upsert({
          user_id: userId, service_type: 'shopify', shop_domain: shop || 'unknown',
          connection_status: 'error', error: errorMessage, updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });
      } catch (dbError) {
        console.error('DB error save failed:', dbError);
      }
    }
    dashboardUrl.searchParams.set('status', 'error');
    dashboardUrl.searchParams.set('error', errorMessage);
    return NextResponse.redirect(dashboardUrl);
  }
}

export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }