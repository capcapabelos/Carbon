import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { db, supabase } from '@/lib/token-db';
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken';
import { getGmailOAuthClient } from '@/lib/google-auth';

// ----------------------------------------------------------------------
// FUNCIÓN AUXILIAR: CONVERSIÓN DE ID (CON CORRECCIÓN)
// ----------------------------------------------------------------------

/**
 * Intenta encontrar el ID Canónico (corto) a partir de un ID de Frontend (largo).
 * Utiliza el método users.messages.list con una consulta de búsqueda de texto exacta.
 * @param gmailClient - El cliente autenticado de la API de Gmail.
 * @param longId - El ID largo de la URL de Gmail (el ID de Frontend).
 * @returns El ID Canónico (string) si se encuentra, o null.
 */
async function findCanonicalIdByFrontendId(gmailClient: any, longId: string): Promise<string | null> {
    try {
        // ✨ CORRECCIÓN APLICADA: Usamos una búsqueda de string exacta entre comillas.
        // Esto busca la cadena única del ID largo en el índice de Gmail.
        const searchQuery = `in:all "${longId}"`; 
        
        console.log(`[CONVERSION LOG] Ejecutando búsqueda con Q: ${searchQuery}`);

        const res = await gmailClient.users.messages.list({
            userId: 'me',
            q: searchQuery,
            maxResults: 1 // Solo necesitamos el ID del primer resultado
        });

        const messages = res.data.messages;

        if (messages && messages.length > 0 && messages[0].id) {
            // ¡Este es el ID Canónico que necesitamos!
            return messages[0].id; 
        }

    } catch (error) {
        console.warn("Error durante la búsqueda del ID Canónico (fallo al contactar API):", error);
    }
    return null;
}


// ----------------------------------------------------------------------
// FUNCIÓN PRINCIPAL GET (LÓGICA DEL ROUTE)
// ----------------------------------------------------------------------

export async function GET(req: NextRequest) {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
        return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    let emailId = searchParams.get('email_id'); 

    if (!emailId) {
        return NextResponse.json({ status: "error", message: 'Email ID is required to read a specific email.' }, { status: 400 });
    }

    try {
        // --- CÓDIGO DE RECUPERACIÓN Y REFRESH DE TOKEN ---
        const { data: connectionData, error: fetchError } = await supabase
            .from('api_connections')
            .select('access_token, refresh_token, expires_at')
            .eq('user_id', userId)
            .eq('service_type', 'gmail')
            .single();
        
        if (fetchError || !connectionData || !connectionData.access_token) {
            console.error(`Gmail connection not found for user ${userId}:`, fetchError?.message);
            return NextResponse.json({ status: "error", message: "Gmail integration not connected for this user or tokens missing. Please connect your Gmail account." }, { status: 200 });
        }

        let { access_token, refresh_token, expires_at } = connectionData;
        const currentExpiresAt = expires_at ? new Date(expires_at) : null;
        const needsRefresh = refresh_token && (!currentExpiresAt || currentExpiresAt.getTime() < Date.now() + (5 * 60 * 1000));

        if (needsRefresh) {
            console.log('Gmail access token expired or about to expire, attempting to refresh...');
            try {
                const { accessToken: newAccessToken, expiresAt: newExpiresAt } = await refreshAccessToken('gmail', refresh_token);
                if (newAccessToken && newExpiresAt) {
                    access_token = newAccessToken;
                    expires_at = newExpiresAt.toISOString();
                    await db.collection('api_connections')
                        .doc(`${userId}_gmail`)
                        .update({
                            access_token: newAccessToken,
                            expires_at: expires_at,
                            updated_at: new Date().toISOString(),
                            connection_status: 'connected',
                        });
                    console.log('Gmail token refreshed and updated in DB.');
                } else {
                    console.warn('Failed to get new Gmail token after refresh.');
                    return NextResponse.json({ status: "error", message: "Failed to refresh Gmail access token. Please re-authenticate your Gmail account." }, { status: 403 });
                }
            } catch (refreshErr: any) {
                console.error('Error during Gmail token refresh:', refreshErr);
                return NextResponse.json({ status: "error", message: `Failed to refresh Gmail access token: ${refreshErr.message}. Please re-authenticate your Gmail account.` }, { status: 403 });
            }
        }

        const oauth2Client = getGmailOAuthClient();
        oauth2Client.setCredentials({ access_token, refresh_token, expiry_date: expires_at ? new Date(expires_at).getTime() : undefined, });

        const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
        
        
        // ----------------------------------------------------------
        // ✨ BLOQUE DE LÓGICA DE CONVERSIÓN DE ID
        // ----------------------------------------------------------
        
        if (emailId.length > 25) { 
            console.log(`ID de Frontend detectado: ${emailId}. Intentando convertir a ID Canónico...`);
            
            const canonicalId = await findCanonicalIdByFrontendId(gmail, emailId);

            if (canonicalId) {
                emailId = canonicalId; // ¡Asignamos el ID corto y correcto!
                console.log(`Conversión exitosa. Nuevo ID Canónico: ${emailId}`);
            } else {
                return NextResponse.json({ 
                    status: "error", 
                    message: `Error: El ID de correo '${emailId}' no pudo ser resuelto a un ID canónico válido. Por favor, asegúrate de que el ID pertenezca a un correo existente.`
                }, { status: 200 });
            }
        }
        
        // ----------------------------------------------------------
        // LLAMADA FINAL A LA API con ID verificado o convertido
        // ----------------------------------------------------------
        const res = await gmail.users.messages.get({
            userId: 'me',
            id: emailId, // <-- ¡Aquí usamos el ID ya corregido!
            format: 'full',
        });

        // --- CÓDIGO PARA PROCESAR EL CUERPO DEL MENSAJE (SIN CAMBIOS) ---
        const message = res.data;
        const headers = message.payload?.headers;
        const subject = headers?.find(h => h.name === 'Subject')?.value || 'No Subject';
        const from = headers?.find(h => h.name === 'From')?.value || 'Unknown Sender';
        const date = headers?.find(h => h.name === 'Date')?.value || new Date().toISOString();

        function getMessageBody(payload: any): string {
            let body = '';
            if (payload.parts) {
                for (const part of payload.parts) {
                    if (part.mimeType === 'text/plain' && part.body?.data) {
                        body += Buffer.from(part.body.data, 'base64').toString('utf8');
                    } else if (part.mimeType === 'text/html' && part.body?.data) {
                        body += Buffer.from(part.body.data, 'base64').toString('utf8');
                    } else if (part.parts) {
                        body += getMessageBody(part);
                    }
                }
            } else if (payload.body?.data) {
                body = Buffer.from(payload.body.data, 'base64').toString('utf8');
            }
            return body;
        }

        const bodyContent = getMessageBody(message.payload);

        console.log(`✅ Email ID ${emailId} successfully read for user ${userId}`);
        return NextResponse.json({
            status: "success",
            id: message.id,
            threadId: message.threadId,
            subject: subject,
            from: from,
            date: date,
            body: bodyContent,
        }, { status: 200 });

    } catch (error: any) {
        console.error(`Error final leyendo Gmail email ID ${emailId}:`, error);
        const errorMessage = error.response?.data?.error?.message || error.message || 'Unknown error during Gmail read.';
        return NextResponse.json({ status: "error", message: `Error reading Gmail email: ${errorMessage}` }, { status: 200 });
    }
}