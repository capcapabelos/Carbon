// @/lib/webhooks/gmail/webhook-processor.ts

import { google } from 'googleapis';
import supabaseAdmin from '@/lib/db/client'; 
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; 

/**
 * Función de utilidad para manejar la compleja estructura del payload de Gmail
 * y extraer la parte de texto plano para la clasificación.
 */
function extractEmailBody(payload: any): string {
    if (!payload) return '';

    // Caso 1: Cuerpo directo (puede ser un mensaje simple sin partes)
    if (payload.body?.data) {
        return Buffer.from(payload.body.data, 'base64').toString('utf8');
    }

    // Caso 2: Mensaje con partes (multi-part, el más común)
    if (payload.parts) {
        // Buscar la parte de texto plano (text/plain)
        const textPart = payload.parts.find((part: any) => part.mimeType === 'text/plain');

        if (textPart && textPart.body?.data) {
            // Decodificar Base64 URL Safe
            return Buffer.from(textPart.body.data, 'base64').toString('utf8');
        }

        // Búsqueda recursiva en partes anidadas (ej. mensajes forwardeados, attachments)
        for (const part of payload.parts) {
            const nestedBody = extractEmailBody(part);
            if (nestedBody) return nestedBody;
        }
    }

    return '';
}

// 💡 Mock/Placeholder: Reemplaza esto con tu lógica real de clasificación de IA
async function classifyEmailValue(subject: string, from: string, body: string, importance: string): Promise<{ classification: string, keywords: string }> {
    const subjectLower = subject.toLowerCase();
    const fromLower = from.toLowerCase();
    
    // 🚨 MEJORA 1: Criba de Ruido por Remitente (Lista Negra)
    const noiseDomains = [
        'idealista.com', 'temuemail.com', 'mail.mrfinan.com', 'e.fiverr.com', 
        'e.cnfans.com', 'info@creditilia.es', 'mail.kreditiweb.com', 'hsnstore.com'
    ];
    
    if (noiseDomains.some(domain => fromLower.includes(domain))) {
        return { classification: 'BANAL', keywords: 'known_promo_sender' };
    }
    
    // Lógica de Alto Valor (usando el body ahora)
    if (subjectLower.includes('factura') || body.toLowerCase().includes('invoice')) {
        return { classification: 'FACTURACION', keywords: 'invoice, payment' };
    }
    
    if (subjectLower.includes('propuesta') || importance === 'High') {
        return { classification: 'VENTAS_ALTO_VALOR', keywords: 'proposal, high importance' };
    }
    
    if (subjectLower.includes('newsletter') || subjectLower.includes('promoción')) {
        return { classification: 'BANAL', keywords: 'newsletter' };
    }
    
    return { classification: 'MISC', keywords: 'general' };
}


/**
 * 💌 FUNCIÓN AUXILIAR: Procesa un único mensaje, lo clasifica y dispara la orquestación.
 * @param gmailClient Cliente de la API de Gmail ya autenticado.
 * @param messageId ID del mensaje a procesar.
 * @param userId ID de la aplicación para el usuario.
 */
async function processSingleMessage(gmailClient: any, messageId: string, userId: string) {
    try {
        // 1. Obtener los detalles necesarios para el clasificador
        // 🚨 MEJORA 3: Solicitamos formato 'full' para poder extraer el body
        const messageDetails = await gmailClient.users.messages.get({
            userId: 'me',
            id: messageId,
            format: 'full', 
        });

        // 2. Extracción de encabezados y cuerpo
        const headers = messageDetails.data.payload?.headers || [];
        const getHeaderValue = (name: string) => headers.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

        const subject = getHeaderValue('Subject');
        const from = getHeaderValue('From');
        const importance = getHeaderValue('Importance');
        
        // 🚨 MEJORA 3: Extraemos el body del payload complejo de Gmail
        const emailBody = extractEmailBody(messageDetails.data.payload); 
        
        // 3. Clasificación IA: Criba de Ruido (pasamos 'from' y 'body')
        const { classification, keywords } = await classifyEmailValue(subject, from, emailBody, importance); 
        
        if (classification === 'BANAL' || classification === 'SPAM') {
            console.log(`✅ GMAIL IGNORADO: Clasificada como ${classification}. Asunto: ${subject}`);
            return; // 🛑 Criba de ruido exitosa: salir
        }
        
        // 4. Orquestación de Alto Valor (Lógica de Ciro)
        console.log(`🚀 GMAIL PROCESADO: Alto Valor (${classification}). Keywords: ${keywords}. De: ${from}`);
        
        if (classification.includes('FACTURACION')) {
            console.log(`⚙️ Disparando Workflow de Finanzas para ${userId}.`);
        } else if (classification.includes('VENTAS')) {
            console.log(`✨ Alerta de CRM para ${userId}.`);
        }

    } catch (error: any) {
        // 🚨 MEJORA 2: Robustez contra 404
        if (error.code === 404 || (error.response && error.response.status === 404)) {
            console.warn(`[GMAIL 404 IGNORADO] Mensaje ID ${messageId} no encontrado. Probablemente fue eliminado/movido.`);
            return;
        }

        console.error(`Error processing single Gmail message ${messageId} for user ${userId}:`, error);
    }
}


/**
 * 🔑 FUNCIÓN PRINCIPAL: Procesa la notificación de Gmail recibida del Listener (Pub/Sub).
 */
export async function processGmailWebhookAsync(emailAddress: string, newHistoryId: string) {

    try {
        // 1. OBTENCIÓN DEL CONTEXTO (userId, Token, Old History ID)
        
        const { data: watchData, error: watchError } = await supabaseAdmin
            .from('gmail_watch_channels')
            .select('user_id, history_id')
            .eq('email_address', emailAddress)
            .single();

        if (watchError || !watchData) {
            console.error(`ERROR: User context not found for email: ${emailAddress}.`, watchError);
            return; 
        }

        const userId = watchData.user_id;
        const lastCheckedHistoryId = watchData.history_id; 

        // 1.1. Obtener Access Token (JIT Refresh)
        const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'gmail');
        if (tokenError || !accessToken) {
            console.error(`ERROR: Failed to get Access Token for user ${userId}.`, tokenError);
            return;
        }

        const authClient = new google.auth.OAuth2();
        authClient.setCredentials({ access_token: accessToken });
        const gmail = google.gmail({ version: 'v1', auth: authClient });
        
        // 2. RECUPERAR EL HISTORIAL DE CAMBIOS
        const historyResponse = await gmail.users.history.list({
            userId: 'me',
            startHistoryId: lastCheckedHistoryId,
            historyTypes: ['messageAdded', 'labelAdded', 'labelRemoved'], 
        });

        const history = historyResponse.data.history || [];

        // 3. PROCESAR CADA MENSAJE AÑADIDO/MODIFICADO
        for (const record of history) {
            
            // Procesar mensajes añadidos (Correos Nuevos)
            const addedMessages = record.messagesAdded || []; 
            for (const { message } of addedMessages) {
                if (message?.id) {
                    await processSingleMessage(gmail, message.id, userId);
                }
            }
            
            // Lógica de etiquetas... (se mantiene sin cambios)
            // ...
        }

        // 4. ACTUALIZAR EL historyId
        const latestHistoryId = historyResponse.data.historyId || newHistoryId; // Usar el historyId más reciente
        const { error: updateError } = await supabaseAdmin
            .from('gmail_watch_channels')
            .update({ history_id: latestHistoryId, last_updated: new Date().toISOString() })
            .eq('user_id', userId);

        if (updateError) {
            console.error(`ERROR: Failed to update historyId for user ${userId}. THIS IS CRITICAL.`, updateError);
        }

        console.log(`✅ Gmail webhook processed for user ${userId}. ${history.length} history records checked.`);

    } catch (error) {
        console.error('FATAL ERROR during async Gmail webhook processing:', error);
    }
}