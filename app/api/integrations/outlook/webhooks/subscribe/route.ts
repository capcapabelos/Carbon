// app/api/integrations/outlook/webhooks/subscribe/route.ts

import { NextResponse } from 'next/server';
import { supabase } from '@/lib/token-db'; 
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; 

const GRAPH_SUBSCRIPTION_URL = 'https://graph.microsoft.com/v1.0/subscriptions';
const MAX_SUBSCRIPTION_MINUTES = 2800; 
const OUTLOOK_RESOURCES = ['/me/messages', '/me/events'];

export async function POST(request: Request) {
    const { userId } = await request.json();

    if (!userId) {
        return NextResponse.json({ message: 'User ID is required' }, { status: 400 });
    }

    const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'outlook');
    
    if (tokenError || !accessToken) {
        return NextResponse.json({ message: 'Auth failed' }, { status: 401 });
    }

    const currentEnv = process.env.NODE_ENV === 'production' ? 'prod' : 'dev';
    let results = { success: 0, failed: 0 };

    for (const resource of OUTLOOK_RESOURCES) {
        try {
            const clientState = `${userId}-${Math.random().toString(36).substring(2)}`;
            const expirationDateTime = new Date(Date.now() + MAX_SUBSCRIPTION_MINUTES * 60 * 1000).toISOString();
            const notificationUrl = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/outlook/webhooks/listener`;

            const graphResponse = await fetch(GRAPH_SUBSCRIPTION_URL, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${accessToken}`, 
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    changeType: 'created,updated,deleted',
                    notificationUrl, 
                    resource, 
                    expirationDateTime,
                    clientState
                })
            });
            
            const data = await graphResponse.json();
            if (!graphResponse.ok) throw new Error(data.error?.message);

            // GUARDADO CON DISTINCIÓN DE USUARIO Y ENTORNO
            await supabase.from('outlook_subscriptions').insert({
                user_id: userId,
                subscription_id: data.id,
                resource,
                change_type: 'created,updated,deleted',
                notification_url: notificationUrl,
                expiration_datetime: data.expirationDateTime,
                client_state: clientState,
                environment: currentEnv // <--- Crítico para el Cron
            });

            results.success++;
        } catch (e) {
            results.failed++;
        }
    }

    return NextResponse.json(results);
}