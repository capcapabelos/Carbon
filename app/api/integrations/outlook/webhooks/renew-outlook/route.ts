import { NextResponse, NextRequest } from 'next/server';
import { supabase } from '@/lib/token-db'; // Cliente Supabase para el lado del servidor
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; // Función para JIT Refresh

// --- Configuración de Renovación ---
const RENEWAL_DAYS = 3; 
const MS_IN_DAY = 24 * 60 * 60 * 1000;
const GRAPH_SUBSCRIPTION_URL = 'https://graph.microsoft.com/v1.0/subscriptions';
// --- Fin Configuración ---


/**
 * Función que realiza la renovación de la suscripción en Microsoft Graph.
 * El ID de suscripción de Graph es el mismo que el ID de fila en Supabase (columna 'id').
 * @param subscriptionId ID de la suscripción de Graph a renovar.
 * @param accessToken Token de acceso válido y fresco.
 * @returns La nueva fecha de expiración.
 */
async function renewSubscriptionInGraph(subscriptionId: string, accessToken: string): Promise<string> {
    // Calcula la nueva fecha de expiración, 3 días a partir de ahora.
    const newExpirationDate = new Date(Date.now() + RENEWAL_DAYS * MS_IN_DAY).toISOString();
    
    // Realiza la llamada PATCH a Graph API
    const response = await fetch(
        `${GRAPH_SUBSCRIPTION_URL}/${subscriptionId}`, // subscriptionId es la columna 'id' de Supabase
        {
            method: 'PATCH',
            headers: {
                Authorization: `Bearer ${accessToken}`, 
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                expirationDateTime: newExpirationDate,
            }),
        }
    );
    
    // Lanzamos errores detallados (404, 403) para diagnóstico en los logs de producción
    if (!response.ok) {
        const errorData = await response.json();
        const errorMessage = errorData.error?.message || response.statusText;
        throw new Error(`Graph API renewal failed (${response.status}) for ${subscriptionId}: ${errorMessage}`);
    }
    
    return newExpirationDate;
}


export async function POST(request: NextRequest) {
    let subscriptionsFound = 0;

    try {
        // 1. Verificación de Seguridad (CRUCIAL)
        const secret = request.headers.get('X-Cron-Secret');
        // Usamos el operador ! para asegurar que la variable existe (verificada en el línea 15)
        if (secret !== process.env.CRON_SECRET_TOKEN) { 
            return new NextResponse('Unauthorized: Invalid secret token', { status: 401 });
        }

        // 2. Definir el umbral de expiración (24 horas)
        // Buscamos suscripciones que expiren en menos de 24 horas (1 * MS_IN_DAY)
        const expirationThreshold = new Date(Date.now() + 1 * MS_IN_DAY).toISOString();

        // 3. Consultar la DB por suscripciones a renovar
        const { data: subscriptions, error: dbError } = await supabase
            .from('outlook_subscriptions')
            // Seleccionamos las columnas necesarias. La columna 'id' almacena el Subscription ID de Graph.
            .select('id, user_id, expiration_date, resource') 
            .lt('expiration_date', expirationThreshold); // Filtra las que expiran pronto

        if (dbError) {
            console.error('Database query error:', dbError);
            // Devolvemos 500 si la base de datos falla
            return new NextResponse(`Database query failed: ${dbError.message}`, { status: 500 });
        }

        subscriptionsFound = subscriptions?.length || 0;

        if (subscriptionsFound === 0) {
            console.log('No subscriptions found for renewal in the next 24 hours.');
            return NextResponse.json({ message: 'No subscriptions to renew', renewedCount: 0 });
        }
        
        console.log(`Found ${subscriptionsFound} subscriptions to renew.`);

        const renewalPromises = subscriptions!.map(async (sub) => {
            // El ID de Suscripción de Graph es la columna 'id' de Supabase
            const outlookSubscriptionId = sub.id; 
            const user_id = sub.user_id;

            try {
                // Obtener un Access Token fresco (JIT Refresh)
                const { accessToken, error: tokenError } = await getAccessTokenForService(user_id, 'outlook');
                if (tokenError || !accessToken) {
                    // Si el token falla (probablemente refresh_token caducado), lanzamos error para registrarlo.
                    throw new Error(`Token unavailable for user ${user_id}: ${tokenError}`);
                }
                
                // Renovar en Microsoft Graph
                const newDate = await renewSubscriptionInGraph(outlookSubscriptionId, accessToken);
                
                // Actualizar la fecha de expiración en tu DB (Supabase)
                const { error: updateError } = await supabase
                    .from('outlook_subscriptions')
                    .update({ expiration_date: newDate })
                    .eq('id', outlookSubscriptionId); // Usamos el ID de Supabase para la actualización
                
                if (updateError) {
                    throw new Error(`DB update failed for ${outlookSubscriptionId}: ${updateError.message}`);
                }
                
                console.log(`Successfully renewed ${sub.resource} for user ${user_id}. New expiration: ${newDate}`);
                return { success: true, subscriptionId: outlookSubscriptionId, resource: sub.resource };

            } catch (e: any) {
                // Dejamos un log detallado para el diagnóstico del 500
                console.error(`Renewal failed for ${outlookSubscriptionId} (User ${user_id}): ${e.message}`);
                // Devolvemos el error de forma controlada
                return { success: false, subscriptionId: outlookSubscriptionId, error: e.message, resource: sub.resource };
            }
        });

        const results = await Promise.all(renewalPromises);
        const renewedCount = results.filter(r => r.success).length;
        const failedCount = subscriptionsFound - renewedCount;

        // 🎯 CORRECCIÓN CLAVE: Fallar el Job si una o más renovaciones fallaron.
        if (failedCount > 0) {
            console.error(`CRON FAILURE: ${failedCount} subscriptions failed renewal.`);
            // Devolvemos 500 para que EasyCron lo marque como FAILED y se pueda generar una alerta.
            return new NextResponse(
                `Renewal failed for ${failedCount} subscriptions. Check logs for details.`, 
                { status: 500 }
            );
        }

        // Devolvemos 200 OK si todas las suscripciones se renovaron.
        return NextResponse.json({
            message: `Renewal process completed. Renewed ${renewedCount} of ${subscriptionsFound} subscriptions.`,
            renewedCount,
            results,
        });

    } catch (error) {
        // Este catch es solo para errores fatales (ej. fallo de la verificación inicial del secreto).
        console.error('Fatal error during cron job:', error);
        return new NextResponse(`Fatal Internal Server Error: ${error instanceof Error ? error.message : 'Unknown'}`, { status: 500 });
    }
}

// Bloquea otros métodos (por seguridad)
export async function GET() { return new NextResponse('Method not allowed', { status: 405 }); }
export async function PUT() { return new NextResponse('Method not allowed', { status: 405 }); }
export async function DELETE() { return new NextResponse('Method not allowed', { status: 405 }); }