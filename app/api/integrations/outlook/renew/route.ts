import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';

const GRAPH_BASE_URL = 'https://graph.microsoft.com/v1.0/subscriptions';
// 2800 minutos son aprox 46 horas. Microsoft permite hasta 70 horas para mensajes.
const RENEWAL_MINUTES = 2800; 

export async function POST(request: Request) {
    // 🛡️ 1. Verificación de Seguridad con la nueva clave
    const authHeader = request.headers.get('authorization');
    const expectedToken = `Bearer ${process.env.CRON_SECRET_OUTLOOK}`;

    if (!process.env.CRON_SECRET_OUTLOOK || authHeader !== expectedToken) {
        console.error('[Cron Renewal] Unauthorized attempt or missing CRON_SECRET_OUTLOOK');
        return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    try {
        // 2. Buscar suscripciones que expiren pronto (próximas 24 horas)
        const { data: expiringSubs, error: dbError } = await supabaseAdmin
            .from('outlook_subscriptions')
            .select('*')
            .lt('expiration_datetime', new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());

        if (dbError) throw dbError;

        if (!expiringSubs || expiringSubs.length === 0) {
            return NextResponse.json({ message: 'No subscriptions need renewal.' }, { status: 200 });
        }

        const report = {
            total_found: expiringSubs.length,
            renewed: 0,
            cleaned_up: 0,
            failed: 0,
            errors: [] as string[]
        };

        // 3. Procesar renovaciones en paralelo (limitado para no saturar)
        for (const sub of expiringSubs) {
            try {
                // A. Obtener token de acceso fresco (maneja el refresh_token internamente)
                const { accessToken, error: tokenError } = await getAccessTokenForService(sub.user_id, 'outlook');

                if (tokenError || !accessToken) {
                    throw new Error(`Token refresh failed for user ${sub.user_id}`);
                }

                // B. Calcular nueva fecha
                const newExpiration = new Date(Date.now() + RENEWAL_MINUTES * 60 * 1000).toISOString();

                // C. PATCH a Microsoft Graph
                const response = await fetch(`${GRAPH_BASE_URL}/${sub.subscription_id}`, {
                    method: 'PATCH',
                    headers: {
                        'Authorization': `Bearer ${accessToken}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        expirationDateTime: newExpiration
                    })
                });

                if (response.status === 404) {
                    // La suscripción ya no existe en Microsoft, procedemos a borrarla de nuestra DB
                    await supabaseAdmin
                        .from('outlook_subscriptions')
                        .delete()
                        .eq('subscription_id', sub.subscription_id);
                    
                    report.cleaned_up++;
                    continue;
                }

                if (!response.ok) {
                    const errorData = await response.json();
                    throw new Error(errorData.error?.message || `Graph API error ${response.status}`);
                }

                const updatedSub = await response.json();

                // D. Actualizar nuestra base de datos con la nueva fecha de Microsoft
                const { error: updateError } = await supabaseAdmin
                    .from('outlook_subscriptions')
                    .update({ 
                        expiration_datetime: updatedSub.expirationDateTime,
                        updated_at: new Date().toISOString()
                    })
                    .eq('subscription_id', sub.subscription_id);

                if (updateError) throw updateError;

                report.renewed++;

            } catch (error: any) {
                report.failed++;
                report.errors.push(`Sub ${sub.subscription_id}: ${error.message}`);
                console.error(`[Cron Renewal] Failed for ${sub.subscription_id}:`, error.message);
            }
        }

        return NextResponse.json({
            success: true,
            report
        });

    } catch (globalError: any) {
        console.error('[Cron Renewal] Global Failure:', globalError.message);
        return NextResponse.json({ error: globalError.message }, { status: 500 });
    }
}

// Bloqueo de otros métodos
export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }