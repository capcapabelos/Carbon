import { NextResponse } from 'next/server';
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; 

const GRAPH_API_CREATE_EVENT = 'https://graph.microsoft.com/v1.0/me/events';

/**
 * Endpoint para crear un evento de calendario usando la cuenta de Outlook del usuario.
 */
export async function POST(request: Request) {
    // startDateTime y endDateTime deben venir en formato ISO 8601 (ej: 2025-10-15T09:00:00)
    const { userId, subject, content, startDateTime, endDateTime, attendees } = await request.json();

    if (!userId || !subject || !startDateTime || !endDateTime) {
        return NextResponse.json({ message: 'Missing required parameters: userId, subject, startDateTime, endDateTime.' }, { status: 400 });
    }

    const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'outlook');
    
    if (tokenError || !accessToken) {
        return NextResponse.json({ message: 'Authentication failed. Please reconnect Outlook.', error: tokenError }, { status: 401 });
    }

    try {
        const eventPayload = {
            subject: subject,
            body: {
                contentType: "HTML",
                content: content || "Scheduled by Ciro AI assistant."
            },
            start: {
                dateTime: startDateTime,
                timeZone: 'Europe/Madrid' // Usar tu zona horaria o hacerla dinámica
            },
            end: {
                dateTime: endDateTime,
                timeZone: 'Europe/Madrid'
            },
            attendees: attendees?.map((email: string) => ({ // Mapear asistentes si existen
                emailAddress: { address: email },
                type: 'required'
            })) || [],
            allowNewTimeProposals: false,
            isOnlineMeeting: false, // Puedes cambiar esto para crear enlaces de Teams/Zoom
        };

        const response = await fetch(GRAPH_API_CREATE_EVENT, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(eventPayload)
        });

        if (response.ok) {
            const eventData = await response.json();
            return NextResponse.json({ success: true, message: 'Calendar event created successfully.', eventId: eventData.id });
        } else {
            const errorData = await response.json();
            console.error('Graph API Error creating event:', errorData);
            return NextResponse.json({ message: 'Failed to create calendar event.', details: errorData.error?.message || response.statusText }, { status: 500 });
        }
    } catch (error) {
        console.error('Internal server error during event creation:', error);
        return NextResponse.json({ message: 'Internal server error.' }, { status: 500 });
    }
}