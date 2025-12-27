// app/api/integrations/outlook/webhooks/renew/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; 
import { getAccessTokenForService } from '@/lib/oauth/tokenService';

const GRAPH_BASE_URL = 'https://graph.microsoft.com/v1.0/subscriptions';
const MAX_SUBSCRIPTION_MINUTES = 2800; 

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const cronKey = searchParams.get('cron_key');

    // 1. Validación de seguridad con tu CRON_SECRET_TOKEN
    if (!cronKey || cronKey !== process.env.CRON_SECRET_TOKEN) {
        return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    try {
        const now = new Date();
        // Buscamos las que expiran en las próximas 12 horas
        const expirationWindow = new Date(now.getTime() + 12 * 60 * 60 * 1000).toISOString();
        const currentEnv = process.env.NODE_ENV === 'production' ? 'prod' : 'dev';

        // 2. Obtener lote de suscripciones (Limitamos a 500 por ejecución para no saturar)
        const { data: subscriptions, error: dbError } = await supabaseAdmin
            .from('outlook_subscriptions')
            .select('*')
            .eq('environment', currentEnv)
            .lt('expiration_datetime', expirationWindow)
            .limit(500); 

        if (dbError) throw dbError;
        if (!subscriptions || subscriptions.length === 0) {
            return NextResponse.json({ message: 'No subscriptions pending renewal.' });
        }

        // 3. PROCESAMIENTO CONCURRENTE (Maneja miles de forma eficiente)
        // Usamos Promise.allSettled para que si un usuario falla, el resto continúe.
        const renewalPromises = subscriptions.map(async (sub) => {
            try {
                // El sistema distingue usuarios aquí: pide el token específico de ESTE user_id
                const { accessToken } = await getAccessTokenForService(sub.user_id, 'outlook');
                if (!accessToken) throw new Error(`No token for user ${sub.user_id}`);

                const newExpiry = new Date(now.getTime() + MAX_SUBSCRIPTION_MINUTES * 60 * 1000).toISOString();

                // Petición PATCH a Microsoft
                const res = await fetch(`${GRAPH_BASE_URL}/${sub.subscription_id}`, {
                    method: 'PATCH',
                    headers: {
                        'Authorization': `Bearer ${accessToken}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ expirationDateTime: newExpiry })
                });

                if (!res.ok) throw new Error(`MS Graph Patch failed: ${res.statusText}`);

                // Actualizar DB
                await supabaseAdmin
                    .from('outlook_subscriptions')
                    .update({ expiration_datetime: newExpiry, updated_at: new Date().toISOString() })
                    .eq('subscription_id', sub.subscription_id);

                return { id: sub.subscription_id, status: 'success' };
            } catch (err: any) {
                return { id: sub.subscription_id, status: 'error', message: err.message };
            }
        });

        const results = await Promise.allSettled(renewalPromises);

        return NextResponse.json({
            processed: results.length,
            env: currentEnv,
            timestamp: now.toISOString()
        });

    } catch (error: any) {
        console.error('Global Renewal Error:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}