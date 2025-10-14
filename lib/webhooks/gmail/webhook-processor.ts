// @/lib/gmail/webhook-processor.ts

import { google } from 'googleapis';
// Asume que este cliente de Supabase se ha inicializado con privilegios de administrador para el servidor
import supabaseAdmin from '@/lib/db/client'; 
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; 

// 💡 Mock/Placeholder: Reemplaza esto con tu lógica real de clasificación de IA
// Debe tomar el asunto, cuerpo y prioridad, y devolver una clasificación (ej: 'FACTURACION', 'VENTAS', 'BANAL').
async function classifyEmailValue(subject: string, body: string, importance: string): Promise<{ classification: string, keywords: string }> {
    // Lógica de clasificación muy simplificada para el ejemplo
    if (subject.toLowerCase().includes('factura') || body.toLowerCase().includes('invoice')) {
        return { classification: 'FACTURACION', keywords: 'invoice, payment' };
    }
    if (subject.toLowerCase().includes('propuesta') || importance === 'High') {
        return { classification: 'VENTAS_ALTO_VALOR', keywords: 'proposal, high importance' };
    }
    if (subject.toLowerCase().includes('newsletter')) {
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
        // 1. Obtener los detalles necesarios para el clasificador (Subject, From, Importance)
        const messageDetails = await gmailClient.users.messages.get({
            userId: 'me',
            id: messageId,
            // Utilizamos 'metadata' para evitar descargar el cuerpo completo (por defecto) y ahorrar recursos.
            format: 'metadata', 
            // Pedimos los encabezados clave para la clasificación
            metadataHeaders: ['Subject', 'From', 'Importance'] 
        });

        // 2. Extracción de encabezados
        const headers = messageDetails.data.payload?.headers || [];
        const getHeaderValue = (name: string) => headers.find((h: any) => h.name === name)?.value || '';

        const subject = getHeaderValue('Subject');
        const from = getHeaderValue('From');
        const importance = getHeaderValue('Importance');

        // Nota: Por eficiencia, el cuerpo se deja vacío. 
        const emailBody = ''; 
        
        // 3. Clasificación IA: Criba de Ruido
        const { classification, keywords } = await classifyEmailValue(subject, emailBody, importance); 
        
        if (classification === 'BANAL' || classification === 'SPAM') {
            console.log(`✅ GMAIL IGNORADO: Clasificada como ${classification}. Asunto: ${subject}`);
            return; // 🛑 Criba de ruido exitosa: salir
        }
        
        // 4. Orquestación de Alto Valor (Lógica de Ciro)
        console.log(`🚀 GMAIL PROCESADO: Alto Valor (${classification}). Keywords: ${keywords}. De: ${from}`);
        
        // Aquí se dispararía la lógica de negocio real (ej: notificar a Slack, crear tarea en Notion, etc.)
        if (classification.includes('FACTURACION')) {
            console.log(`⚙️ Disparando Workflow de Finanzas para ${userId}.`);
        } else if (classification.includes('VENTAS')) {
            console.log(`✨ Alerta de CRM para ${userId}.`);
        }

    } catch (error) {
        console.error(`Error processing single Gmail message ${messageId} for user ${userId}:`, error);
        // El error es interno y no debe propagarse al Listener principal.
    }
}


/**
 * 🔑 FUNCIÓN PRINCIPAL: Procesa la notificación de Gmail recibida del Listener (Pub/Sub).
 * Esta función es llamada sin 'await' por el Listener.
 * @param emailAddress El correo electrónico del usuario afectado, proporcionado por la notificación de Gmail.
 * @param newHistoryId El ID del historial más reciente notificado por Gmail.
 */
export async function processGmailWebhookAsync(emailAddress: string, newHistoryId: string) {

    try {
        // 1. OBTENCIÓN DEL CONTEXTO (userId, Token, Old History ID)
        
        const { data: watchData, error: watchError } = await supabaseAdmin
            .from('gmail_watch_channels')
            .select('user_id, history_id')
            .eq('email_address', emailAddress) // Asume que guardaste el email en la tabla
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
        // 🚨 CORRECCIÓN: Se utilizan los tipos de eventos válidos por la API:
        // messageAdded, labelAdded, y labelRemoved (que cubren la mayoría de las 'modificaciones').
        const historyResponse = await gmail.users.history.list({
            userId: 'me',
            startHistoryId: lastCheckedHistoryId,
            historyTypes: ['messageAdded', 'labelAdded', 'labelRemoved'], 
            // Importante: No incluir el historial del lastCheckedHistoryId (ya se procesó)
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

            // Opcional: Procesar mensajes modificados (cambios de etiquetas)
            // Se debe revisar si hubo un cambio de label (leído, archivado, etc.)
            const modifiedMessages = record.messagesModified || [];
            for (const { message } of modifiedMessages) {
                if (message?.id) {
                    // Lógica para manejar cambios de estado
                    console.log(`[Modificado] Manejando actualización de estado para mensaje: ${message.id}`);
                }
            }
        }

        // 4. ACTUALIZAR EL historyId
        // Guardamos el historyId nuevo para que la próxima notificación sepa dónde empezar.
        const { error: updateError } = await supabaseAdmin
            .from('gmail_watch_channels')
            .update({ history_id: newHistoryId, last_updated: new Date().toISOString() })
            .eq('user_id', userId);

        if (updateError) {
            console.error(`ERROR: Failed to update historyId for user ${userId}. THIS IS CRITICAL.`, updateError);
            // El failure de historyId causará reprocesamiento en el siguiente webhook.
        }

        console.log(`✅ Gmail webhook processed for user ${userId}. ${history.length} history records checked.`);

    } catch (error) {
        // Fallos irrecuperables (token expirado, error de red grave, etc.).
        console.error('FATAL ERROR during async Gmail webhook processing:', error);
    }
}