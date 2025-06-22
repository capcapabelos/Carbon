// app/api/integrations/gmail/test/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

import { google } from 'googleapis';

const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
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

        // Get stored tokens from database
        const result = await query(
            'SELECT access_token, refresh_token FROM api_connections WHERE user_id = $1 AND service_type = $2',
            [userId, 'drive']
        );

        if (result.rows.length === 0) {
            return NextResponse.json(
                { message: 'No Drive connection found' },
                { status: 404 }
            );
        }
        console.log(result.rows[0]);

        const { access_token, refresh_token } = result.rows[0];

        // Initialize OAuth client

        oauth2Client.setCredentials({
            access_token: access_token.access_token,
            refresh_token: refresh_token.refresh_token
        });

        const drive = google.drive({ version: 'v3', auth: oauth2Client });
        const response = await drive.files.list({
            pageSize: 1,
            fields: 'files(id,name)'
        });

        return NextResponse.json({
            success: true,
            files: response.data.files,
            message: 'Connection test successful'
        });

    } catch (error) {
        console.error('Connection test failed:', error);
        return NextResponse.json(
            {
                success: false,
                message: 'Connection test failed',
                error: error instanceof Error ? error.message : 'Unknown error'
            },
            { status: 500 }
        );
    }
}

