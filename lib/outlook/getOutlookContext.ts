// lib/outlook/getOutlookContext.ts

import { getAccessTokenForService } from '@/lib/oauth/tokenService'; 
import { classifyEmailValue } from '@/lib/outlook/classifyEmailValue'; 
import { supabase } from '@/lib/token-db'; 

const GRAPH_API_BASE_URL = 'https://graph.microsoft.com/v1.0';

/**
 * Obtiene información proactiva y concisa del Outlook del usuario (correos, calendario).
 * Implementa el cribado de valor, el filtro de eventos ya procesados, y marca los correos
 * notificados como 'leídos' en Outlook para evitar anclajes.
 * @param userId ID del usuario (Clerk ID).
 * @returns Un string de texto plano con el contexto de ALTO VALOR o un string vacío.
 */
export async function getOutlookContext(userId: string): Promise<string> {
    
    // 1. Obtener un Access Token válido (JIT Refresh)
    const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'outlook');
    
    if (tokenError || !accessToken) {
        console.log("No hay token válido de Outlook; omitiendo contexto proactivo.");
        return "";
    }

    try {
        const headers = { 'Authorization': `Bearer ${accessToken}`, 'Accept': 'application/json' };
        
        // 2. Obtener IDs de Correos YA PROCESADOS
        const { data: processedEvents } = await supabase
            .from('ciro_processed_events')
            .select('email_id')
            .eq('user_id', userId);

        const processedIds = processedEvents ? processedEvents.map(e => e.email_id) : [];

        // 3. Consulta de Correos (Incluye 'body' para el cribado)
        const mailEndpoint = `${GRAPH_API_BASE_URL}/me/mailFolders/inbox/messages?` +
                             `$filter=isRead eq false&` +
                             `$select=id,subject,from,body,receivedDateTime,importance&` + 
                             `$orderby=receivedDateTime desc&` +
                             `$top=10`; 
        
        // 4. Ejecutamos ambas llamadas en paralelo
        const [mailResponse, calendarResponse] = await Promise.all([
            fetch(mailEndpoint, { headers }),
            fetch(
                `${GRAPH_API_BASE_URL}/me/calendar/events?` +
                `$filter=start/dateTime ge '${new Date().toISOString()}' and start/dateTime le '${new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString()}'&` +
                `$select=subject,start,end,location&` +
                `$orderby=start/dateTime asc&` +
                `$top=1`,
                { headers }
            )
        ]);

        const mailData = await mailResponse.json();
        const calendarData = await calendarResponse.json();
        
        let contextParts: string[] = [];
        let valuableMails: any[] = [];
        
        // --- 5. CRIBADO Y LECTURA DEL CUERPO ---
        if (mailData.value && mailData.value.length > 0) {
            
            for (const mail of mailData.value) {
                if (processedIds.includes(mail.id)) {
                    continue; // Saltar correos ya notificados por Ciro
                }

                const emailBody = mail.body?.content || '';
                
                // 🚨 CORRECCIÓN: Incluir el tercer argumento (el remitente)
                const fromAddress = mail.from?.emailAddress?.address || mail.from?.emailAddress?.name || ''; 
                
                // Aplicamos la clasificación de IA
                const { classification, keywords } = await classifyEmailValue(mail.subject, fromAddress, emailBody);
                
                if (classification.startsWith('ALTO_VALOR')) {
                    
                    // 🛑 PASO CRÍTICO 1: Marcar el correo como LEÍDO en Outlook.
                    const markAsReadUrl = `${GRAPH_API_BASE_URL}/me/messages/${mail.id}`;

                    const patchResponse = await fetch(markAsReadUrl, {
                        method: 'PATCH',
                        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
                        body: JSON.stringify({ isRead: true })
                    });
                    
                    if (patchResponse.ok) {
                        console.log(`✅ Correo ${mail.id} marcado como LEÍDO en Outlook para evitar repetición.`);
                    } else {
                        console.error(`❌ Fallo al marcar correo como leído: ${patchResponse.status}`);
                    }
                    
                    // 🛑 PASO CRÍTICO 2: Marcar el correo como notificado en la memoria de Ciro.
                    await supabase.from('ciro_processed_events').upsert({ 
                        email_id: mail.id, 
                        user_id: userId, 
                        status: 'notified'
                    });

                    valuableMails.push({
                        ...mail,
                        classification: classification,
                        fullBody: emailBody,
                        keywords: keywords
                    });
                }
            }
            
            // 6. Formateo: Consolidamos el contexto SÓLO con correos valiosos
            if (valuableMails.length > 0) {
                const mostRecentEmail = valuableMails[0];
                const bodyPreview = mostRecentEmail.fullBody.substring(0, 1500); 

                contextParts.push(`[ESTADO DE CORREO] Tienes ${valuableMails.length} correos NO LEÍDOS Y RELEVANTES en tu Bandeja de Entrada.`);
                contextParts.push(`[URGENCIA] El correo MÁS IMPORTANTE es de ${mostRecentEmail.from.emailAddress.name} con Asunto: "${mostRecentEmail.subject}".`);
                contextParts.push(`[CLASIFICACIÓN AI] Tipo de valor: ${mostRecentEmail.classification}. Palabras clave: ${mostRecentEmail.keywords}.`);
                contextParts.push(`[CONTENIDO COMPLETO DEL MENSAJE (LIMITADO A 1500 CHARS)]:\n---\n${bodyPreview}\n---`);
            }
        }

        // --- 7. Contexto de Calendario (se mantiene) ---
        if (calendarData.value && calendarData.value.length > 0) {
            const nextEvent = calendarData.value[0];
            const startTime = new Date(nextEvent.start.dateTime).toLocaleTimeString('es-ES', {hour: '2-digit', minute:'2-digit'});
            
            contextParts.push(`[PRÓXIMO EVENTO] Tienes un evento inminente: "${nextEvent.subject}" a las ${startTime}.`);
        }

        if (contextParts.length === 0) {
            return "";
        }
        
        return contextParts.join(' | ');
        
    } catch (error) {
        console.error("Error al llamar a Microsoft Graph o clasificador:", error);
        return ""; 
    }
}