import { NextResponse } from 'next/server';
// Asumimos que tienes los helpers de token para obtener un token válido
import { getAccessTokenForService } from '@/lib/oauth/tokenService';
import { requirePermission } from '@/lib/graphs/auth';

const GRAPH_API_SENDMAIL = 'https://graph.microsoft.com/v1.0/me/sendMail';

/**
 * Endpoint para enviar un correo electrónico usando la cuenta de Outlook del usuario.
 */
export async function POST(request: Request) {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const { to, subject, body } = await request.json();

    if (!to || !subject || !body) {
        return NextResponse.json({ message: 'Missing required parameters: to, subject, body.' }, { status: 400 });
    }

    // 1. Obtener un Access Token válido (JIT Refresh)
    const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'outlook');
    
    if (tokenError || !accessToken) {
        return NextResponse.json(
            { message: 'Authentication failed. Please reconnect Outlook.', error: tokenError }, 
            { status: 401 }
        );
    }

    try {
        // 2. Construir el cuerpo de la solicitud (Payload de Microsoft Graph)
        const mailPayload = {
            message: {
                subject: subject,
                body: {
                    contentType: "HTML", // Puedes usar Text o HTML
                    content: body
                },
                toRecipients: [{
                    emailAddress: { address: to }
                }],
            },
            saveToSentItems: true // Guardar en la carpeta de elementos enviados
        };

        // 3. Llamar a Microsoft Graph API
        const response = await fetch(GRAPH_API_SENDMAIL, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(mailPayload)
        });

        // 4. Manejar la respuesta
        if (response.ok) {
            // Un envío exitoso devuelve 202 Accepted (No Content)
            return NextResponse.json({ success: true, message: 'Email sent successfully via Outlook.' });
        } else {
            const errorData = await response.json();
            console.error('Graph API Error sending email:', errorData);
            return NextResponse.json({ message: 'Failed to send email via Graph API.', details: errorData.error?.message || response.statusText }, { status: 500 });
        }
    } catch (error) {
        console.error('Internal server error during email send:', error);
        return NextResponse.json({ message: 'Internal server error.' }, { status: 500 });
    }
}

export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
