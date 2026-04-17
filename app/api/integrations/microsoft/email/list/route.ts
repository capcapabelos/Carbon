import { NextResponse } from 'next/server';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';
import { requirePermission } from '@/lib/graphs/auth';

const GRAPH_API_LIST_MAIL = 'https://graph.microsoft.com/v1.0/me/messages';

/**
 * Endpoint para listar los últimos correos, filtrando opcionalmente por estado.
 */
export async function GET(request: Request) {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const { searchParams } = new URL(request.url);
    const filter = searchParams.get('filter') || 'isRead eq false'; // Por defecto: no leídos
    const top = searchParams.get('top') || '5'; // Por defecto: 5

    const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'outlook');
    
    if (tokenError || !accessToken) {
        return NextResponse.json({ message: 'Authentication failed. Please reconnect Outlook.', error: tokenError }, { status: 401 });
    }

    try {
        const mailEndpoint = `${GRAPH_API_LIST_MAIL}?$filter=${encodeURIComponent(filter)}&$select=subject,from,receivedDateTime,isRead,importance&$top=${top}`;
        
        const response = await fetch(mailEndpoint, {
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Accept': 'application/json'
            }
        });

        if (response.ok) {
            const mailData = await response.json();
            
            const simplifiedMails = mailData.value.map((mail: any) => ({
                id: mail.id,
                subject: mail.subject,
                from: mail.from.emailAddress.name,
                received: mail.receivedDateTime,
                isRead: mail.isRead,
                importance: mail.importance
            }));
            
            return NextResponse.json({ success: true, count: simplifiedMails.length, mails: simplifiedMails });
        } else {
            const errorData = await response.json();
            console.error('Graph API Error listing mail:', errorData);
            return NextResponse.json({ message: 'Failed to list email.', details: errorData.error?.message || response.statusText }, { status: 500 });
        }
    } catch (error) {
        console.error('Internal server error during mail list:', error);
        return NextResponse.json({ message: 'Internal server error.' }, { status: 500 });
    }
}
