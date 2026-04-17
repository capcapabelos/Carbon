import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';

const GRAPH_URL = 'https://graph.microsoft.com/v1.0/subscriptions';
const RENEWAL_MINUTES = 2800;

// Public URL Microsoft Graph calls with webhook notifications. Driven by
// NEXT_PUBLIC_BASE_URL so the same code works across environments
// (dev tunnel, staging, production) without editing the file.
function getNotificationUrl(): string {
  const base = process.env.NEXT_PUBLIC_BASE_URL;
  if (!base) {
    throw new Error('NEXT_PUBLIC_BASE_URL is not set — cannot register Microsoft webhooks');
  }
  return `${base.replace(/\/+$/, '')}/api/integrations/microsoft/webhooks/listener`;
}

export async function POST(request: Request) {
    const authHeader = request.headers.get('authorization');
    if (authHeader !== `Bearer ${process.env.CRON_SECRET_OUTLOOK}`) {
        return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    try {
        // Buscamos lo que expira en 24h O lo que YA expiró
        const { data: subs, error: dbError } = await supabaseAdmin
            .from('outlook_subscriptions')
            .select('*')
            .lt('expiration_datetime', new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());

        if (dbError) throw dbError;
        if (!subs?.length) return NextResponse.json({ message: 'No subs to process' });

        const report = { renewed: 0, resurrected: 0, failed: 0 };

        for (const sub of subs) {
            try {
                const { accessToken } = await getAccessTokenForService(sub.user_id, 'outlook');
                if (!accessToken) throw new Error('No access token');

                const newExp = new Date(Date.now() + RENEWAL_MINUTES * 60 * 1000).toISOString();
                
                // 1. Intentar EXTENDER (PATCH)
                let response = await fetch(`${GRAPH_URL}/${sub.subscription_id}`, {
                    method: 'PATCH',
                    headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ expirationDateTime: newExp })
                });

                // 2. Si falla (404 o expired), INTENTAR CREAR DE NUEVO (Resurrección)
                if (!response.ok) {
                    console.log(`Sub ${sub.subscription_id} expired. Re-creating...`);
                    
                    response = await fetch(GRAPH_URL, {
                        method: 'POST',
                        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            changeType: 'created,updated,deleted',
                            notificationUrl: getNotificationUrl(),
                            resource: sub.resource,
                            expirationDateTime: newExp,
                            clientState: sub.client_state
                        })
                    });

                    if (!response.ok) throw new Error(`Re-creation failed: ${response.status}`);

                    const newData = await response.json();
                    
                    // Actualizamos con el NUEVO ID de Microsoft
                    await supabaseAdmin.from('outlook_subscriptions')
                        .update({
                            subscription_id: newData.id,
                            expiration_datetime: newData.expirationDateTime,
                            updated_at: new Date().toISOString()
                        })
                        .eq('id', sub.id); // 'id' es el UUID de tu tabla

                    report.resurrected++;
                } else {
                    const data = await response.json();
                    await supabaseAdmin.from('outlook_subscriptions')
                        .update({ expiration_datetime: data.expirationDateTime, updated_at: new Date().toISOString() })
                        .eq('subscription_id', sub.subscription_id);
                    report.renewed++;
                }
            } catch (err) {
                report.failed++;
            }
        }
        return NextResponse.json(report);
    } catch (e: any) {
        return NextResponse.json({ error: e.message }, { status: 500 });
    }
}
