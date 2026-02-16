// app/api/integrations/shopify/webhooks/subscribe/route.ts

import { NextResponse } from 'next/server';
import { supabase } from '@/lib/logger/token-db';

const SHOPIFY_WEBHOOK_TOPICS = [
    'orders/create',
    'orders/updated',
    'products/create',
    'products/update',
    'inventory_levels/update',
];

const SHOPIFY_WEBHOOKS_ENDPOINT = `/admin/api/${process.env.SHOPIFY_API_VERSION}/webhooks.json`;

export async function POST(request: Request) {
    const { userId } = await request.json();

    if (!userId) {
        return NextResponse.json({ message: 'User ID is required' }, { status: 400 });
    }

    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, shop_domain')
      .eq('user_id', userId)
      .eq('service_type', 'shopify')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token || !connectionData.shop_domain) {
        return NextResponse.json(
            { success: false, message: 'Shopify connection data missing or invalid.' },
            { status: 401 }
        );
    }

    const { access_token, shop_domain } = connectionData;
    const shopifyBaseUrl = `https://${shop_domain}`;

    let successCount = 0;
    let failureMessages = [];

    for (const topic of SHOPIFY_WEBHOOK_TOPICS) {
        try {
            const subscriptionPayload = {
                webhook: {
                    topic: topic,
                    address: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/shopify/webhooks/listener`,
                    format: 'json',
                    api_version: process.env.SHOPIFY_API_VERSION,
                }
            };

            const fullUrl = `${shopifyBaseUrl}${SHOPIFY_WEBHOOKS_ENDPOINT}`;

            const restResponse = await fetch(fullUrl, {
                method: 'POST',
                headers: {
                    'X-Shopify-Access-Token': access_token,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(subscriptionPayload)
            });

            const subscriptionData = await restResponse.json();

            if (!restResponse.ok) {
                const errorMessage = subscriptionData.errors ? JSON.stringify(subscriptionData.errors) : subscriptionData.error || 'Unknown error';
                throw new Error(`Shopify API failed for topic ${topic}: ${errorMessage}`);
            }

            successCount++;

        } catch (error: any) {
            console.error(`Failed to subscribe to ${topic} for shop ${shop_domain}:`, error.message);
            failureMessages.push(`${topic} error: ${error.message}`);
        }
    }

    if (successCount > 0) {
        return NextResponse.json({
            success: true,
            message: `Successfully subscribed to ${successCount} out of ${SHOPIFY_WEBHOOK_TOPICS.length} webhooks.`,
            failures: failureMessages
        });
    } else {
        return NextResponse.json(
            { success: false, message: 'Failed to subscribe to any Shopify webhook.', failures: failureMessages },
            { status: 500 }
        );
    }
}

export async function GET() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}