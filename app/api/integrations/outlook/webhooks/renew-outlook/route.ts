import { NextResponse, NextRequest } from 'next/server';
import { supabase } from '@/lib/token-db'; // Cliente Supabase (debe usar Service Role Key)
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
                // Solo enviamos la nueva fecha de expiración
                expirationDateTime: newExpirationDate,
            }),
        }
    );
    
    if (!response.ok) {
        const errorData = await response.json();
        const errorMessage = errorData.error?.message || response.statusText;
        
        // 🎯 CLAVE: Si es 404 (suscripción expirada), lanzamos un error específico.
        if (response.status === 404) {
             throw new Error(`SUBSCRIPTION_NOT_FOUND: ${subscriptionId} has expired or been deleted by Graph.`);
        }
        
        // Para cualquier otro error (ej. 403, 500)
        throw new Error(`Graph API renewal failed (${response.status}) for ${subscriptionId}: ${errorMessage}`);
    }
    
    return newExpirationDate;
}


export async function POST(request: NextRequest) {
    let subscriptionsFound = 0;

    try {
        // 1. Verificación de Seguridad (CRUCIAL)
        const secret = request.headers.get('X-Cron-Secret');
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
            return NextResponse.json({ message: 'No subscriptions to renew', renewedCount: 0 });
        }
        
        console.log(`Found ${subscriptionsFound} subscriptions to renew.`);

        const renewalPromises = subscriptions!.map(async (sub) => {
            // El ID de Suscripción de Graph es la columna 'id' de Supabase
            const outlookSubscriptionId = sub.id; 
            const user_id = sub.user_id;
            let success = false;
            let error = null;

            try {
                // Obtener Access Token (Esto fuerza el refresh JIT)
                const { accessToken, error: tokenError } = await getAccessTokenForService(user_id, 'outlook');
                if (tokenError || !accessToken) {
                    // Si el token falla, lanzamos un error de TOKEN_FAILURE para ser capturado en el catch.
                    throw new Error(`TOKEN_FAILURE: Access token unavailable. Error: ${tokenError}`);
                }
                
                // Renovar en Microsoft Graph
                const newDate = await renewSubscriptionInGraph(outlookSubscriptionId, accessToken);
                
                // Actualizar la fecha de expiración en tu DB (Supabase)
                const { error: updateError } = await supabase
                    .from('outlook_subscriptions')
                    .update({ expiration_date: newDate })
                    .eq('id', outlookSubscriptionId); // Usamos el ID de Supabase para la actualización
                
                if (updateError) {
                    throw new Error(`DB update failed: ${updateError.message}`);
                }
                
                success = true;
                console.log(`Successfully renewed ${sub.resource} for user ${user_id}. New expiration: ${newDate}`);
                return { success, subscriptionId: outlookSubscriptionId, resource: sub.resource };

            } catch (e: any) {
                error = e.message;

                // 🎯 LÓGICA DE AUTOCURACIÓN Y NOTIFICACIÓN
                if (e.message.startsWith('SUBSCRIPTION_NOT_FOUND:') || e.message.startsWith('TOKEN_FAILURE:')) {
                    
                    // 1. ELIMINAR REGISTRO MUERTO DE DB
                    console.warn(`PURGING: ${e.message}. Deleting dead subscription from Supabase.`);
                    const { error: deleteError } = await supabase
                        .from('outlook_subscriptions')
                        .delete()
                        .eq('id', outlookSubscriptionId);
                        
                    if (deleteError) {
                         console.error(`CRITICAL: Failed to delete dead subscription ${outlookSubscriptionId}.`);
                         // No lanzamos error aquí, permitimos que el proceso de purga continúe reportando el fallo.
                    }

                    // 2. ACTUALIZAR EL ESTADO DE CONEXIÓN DEL USUARIO
                    // Esto asume que tienes una tabla 'api_connections' para el estado global.
                    await supabase
                        .from('api_connections')
                        .update({ connection_status: 'expired' }) // Marcar como "requiere re-auth"
                        .eq('user_id', user_id);
                        
                    // Se recomienda disparar una notificación aquí (no implementada en este archivo).
                    console.warn(`ACTION REQUIRED: User ${user_id} Outlook connection is dead. Marked user as 'expired'.`);
                }
                
                return { success, subscriptionId: outlookSubscriptionId, error, resource: sub.resource };
            }
        });

        const results = await Promise.all(renewalPromises);
        const renewedCount = results.filter(r => r.success).length;
        const failedCount = subscriptionsFound - renewedCount;

        // ***** INICIO DE MODIFICACIÓN PARA DIAGNÓSTICO *****
        
        // Si fallamos en la renovación o en el token, devolvemos 500, PERO con el detalle de los fallos.
        if (failedCount > 0) {
            // Filtramos solo los que fallaron para limpiar la vista
            const failures = results.filter(r => !r.success);
            
            console.error(`CRON FAILURE: ${failedCount} subscriptions failed renewal or were purged. Detailed errors returned in JSON.`);

            return NextResponse.json({
                error: 'CRON_FAILURE',
                message: `Renewal failed for ${failedCount} subscriptions. Check 'failures_details' for specifics.`,
                renewedCount: renewedCount,
                failedCount: failedCount,
                failures_details: failures // <--- ESTO CONTIENE LA CAUSA RAÍZ
            }, { status: 500 }); // Mantenemos el 500 para notificar a EasyCron

        }
        // ***** FIN DE MODIFICACIÓN PARA DIAGNÓSTICO *****


        // Devolvemos 200 OK si todas las suscripciones se renovaron con éxito.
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