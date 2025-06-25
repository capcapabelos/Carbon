// app/api/connections/gmail/connect/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { google } from 'googleapis';

const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CALENDAR_CLIENT_ID,
    process.env.GOOGLE_CALENDAR_CLIENT_SECRET,
    process.env.GOOGLE_CALENDAR_REDIRECT_URI
);

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }

        console.log("Redirect URI:", process.env.GOOGLE_CALENDAR_REDIRECT_URI);
        const authUrl = oauth2Client.generateAuthUrl({
            access_type: 'offline',
            scope: [
                // 'https://www.googleapis.com/auth/calendar',
                // OR more granular scopes:
                // 'https://www.googleapis.com/auth/calendar.events', // Manage events
                'https://www.googleapis.com/auth/calendar.readonly', // Read-only
                'email',
                'profile'
            ],
            state: userId,
            prompt: 'consent',
        });


        // Store tokens in database
        await query(
            `INSERT INTO api_connections (user_id, service_type, connection_status)
               VALUES ($1, 'calendar', $2)
               ON CONFLICT (user_id, service_type) 
               DO UPDATE SET 
                 connection_status = EXCLUDED.connection_status,
                 updated_at = NOW()`,
            [
                userId,
                'pending',
            ]
        );

        return NextResponse.json({ authUrl });
    } catch (error) {
        console.error('OAuth initiation error:', error);
        return NextResponse.json(
            { message: 'Failed to initiate OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
            { status: 500 }
        );
    }
}