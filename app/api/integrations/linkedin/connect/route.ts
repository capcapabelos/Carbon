// app/api/connections/gmail/connect/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { randomBytes } from 'crypto';

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }

        // Generate a unique state value for CSRF protection
        const state = randomBytes(16).toString('hex');
        const redirectUri = process.env.LINKEDIN_REDIRECT_URI;
        
        // Store the state in database before redirecting
        await query(
            `INSERT INTO api_connections (user_id, service_type, connection_status)
               VALUES ($1, 'linkedin', $2)
               ON CONFLICT (user_id, service_type) 
               DO UPDATE SET 
                 connection_status = EXCLUDED.connection_status,
                 updated_at = NOW()`,
            [
                userId,
                'pending'
            ]
        );

        // LinkedIn OAuth URL parameters
        const linkedInAuthUrl = new URL('https://www.linkedin.com/oauth/v2/authorization');
        linkedInAuthUrl.searchParams.append('response_type', 'code');
        linkedInAuthUrl.searchParams.append('client_id', process.env.LINKEDIN_CLIENT_ID!);
        linkedInAuthUrl.searchParams.append('redirect_uri', redirectUri!);
        linkedInAuthUrl.searchParams.append('state', userId);
        linkedInAuthUrl.searchParams.append('scope', 'openid profile email');
        return NextResponse.json({ authUrl: linkedInAuthUrl.toString() });
    } catch (error) {
        console.error('LinkedIn OAuth initiation error:', error);
        return NextResponse.json(
            { message: 'Failed to initiate LinkedIn OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
            { status: 500 }
        );
    }
}