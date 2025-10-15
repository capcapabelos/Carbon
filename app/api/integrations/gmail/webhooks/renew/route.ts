// app/api/integrations/gmail/webhooks/renew/route.ts
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
// Importamos la función que realiza la suscripción (watch) para reutilizar la lógica
import { POST as watchPOST } from '../watch/route'; 

/**
 * Endpoint para renovar TODAS las suscripciones de Gmail 'watch' activas.
 * Debe ser llamado por un Cron Job (ej. Vercel Cron).
 */
export async function POST(request: Request) {
    console.log("--- INICIANDO RENOVACIÓN DE GMAIL WATCH CHANNELS ---");
    let renewals = 0;
    let failures = 0;
    const renewalMarginDays = 1; // Renovamos si quedan menos de 1 día (24 horas) para expirar.

    try {
        // 1. Obtener TODAS las suscripciones cuya última actualización fue hace más de 6 días (7 - 1)
        const thresholdDate = new Date();
        thresholdDate.setDate(thresholdDate.getDate() - (7 - renewalMarginDays)); 
        
        const { data: watchChannels, error: dbError } = await supabaseAdmin
            .from('gmail_watch_channels')
            .select('user_id, last_updated')
            .eq('watch_status', 'active')
            .lte('last_updated', thresholdDate.toISOString()); // Solo renovar si tiene 6 días o más

        if (dbError) {
            console.error('Error al obtener canales de watch de la DB:', dbError);
            return NextResponse.json({ message: 'Error de DB', success: false }, { status: 500 });
        }
        
        // 2. Iterar sobre cada canal y renovarlo
        for (const channel of watchChannels) {
            const userId = channel.user_id;

            try {
                // Para renovar, simplemente llamamos al endpoint de 'watch' que ya creaste.
                // Esto realiza la llamada a gmail.users.watch y actualiza la DB.
                const mockRequest = new Request('http://localhost', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ userId: userId })
                });

                // Llamar a tu función POST del archivo 'watch/route.ts'
                const watchResponse = await watchPOST(mockRequest);
                const responseData = await watchResponse.json();

                if (watchResponse.status === 200 && responseData.success) {
                    console.log(`✅ Watch Channel renovado para userId: ${userId}. Nuevo HistoryID: ${responseData.historyId}`);
                    renewals++;
                } else {
                    console.error(`❌ Renovación de watch fallida para ${userId}. Mensaje: ${responseData.message}`);
                    failures++;
                }

            } catch (error) {
                console.error(`FATAL ERROR procesando renovación para userId ${userId}:`, error);
                failures++;
            }
        }
    } catch (globalError) {
        console.error('Error fatal al iniciar el proceso de renovación de Gmail:', globalError);
        failures++;
    }

    console.log("--- RENOVACIÓN DE GMAIL FINALIZADA ---");
    return NextResponse.json({ 
        message: 'Proceso de renovación masiva de Gmail watch completado.', 
        renewals_count: renewals, 
        failures_count: failures 
    });
}