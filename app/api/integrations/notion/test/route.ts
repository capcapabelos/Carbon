// app/api/integrations/gmail/test/route.ts
import { NextResponse } from 'next/server';
import { Client } from '@notionhq/client';
import { query } from '@/lib/db';

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        // 1. Retrieve stored token
        const conn = await query(
            `SELECT access_token as token 
       FROM api_connections 
       WHERE user_id = $1 AND service_type = 'notion'`,
            [userId]
        );

        if (!conn.rows.length) {
            return NextResponse.json(
                { success: false, message: 'No Notion connection found' },
                { status: 404 }
            );
        }

        const accessToken = conn.rows[0].token;

        // 2. Initialize Notion Client
        const notion = new Client({ auth: accessToken });

        // 3. Make test API call
        const { bot_id: botId } = await notion.users.me({});

        // 4. Verify workspace access
        const databases = await notion.search({
            filter: { value: 'database', property: 'object' },
            page_size: 1
        });

        return NextResponse.json({
            success: true,
            botId,
            accessibleDatabases: databases.results.length,
            workspaceInfo: {
                // Add any workspace-specific info you want to return
                canReadPages: true,
                canWriteContent: true
            }
        });

    } catch (error: any) {
        console.error('Notion test failed:', error);

        // Special handling for Notion API errors
        const errorInfo = {
            message: error.message,
            code: error.code || 'UNKNOWN_ERROR',
            status: error.status || 500
        };
        return NextResponse.json(
            {
                success: false,
                error: errorInfo,
                troubleshooting: {
                    docs: 'https://developers.notion.com/docs/authorization',
                    commonFixes: [
                        'Reconnect integration',
                        'Check permission scopes',
                        'Verify integration is added to Notion workspace'
                    ]
                }
            },
            { status: error.status || 500 }
        );
    }
}

