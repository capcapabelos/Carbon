// app/api/integrations/notion/test/route.ts
import { NextResponse } from 'next/server';
import { Client } from '@notionhq/client';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        if (!userId) {
            return NextResponse.json(
                { success: false, message: 'User ID is required' },
                { status: 400 }
            );
        }

        // 1. Retrieve stored token - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().select().eq().eq().single()`
        const { data: connectionData, error: dbError } = await supabaseAdmin
            .from('api_connections')
            .select('access_token') // Notion no usa refresh_token o expires_at de la misma manera
            .eq('user_id', userId)
            .eq('service_type', 'notion')
            .single();

        if (dbError && dbError.code !== 'PGRST116') { // PGRST116 = no rows found
            console.error('Error fetching Notion connection from Supabase DB:', dbError);
            return NextResponse.json({ success: false, message: dbError.message || 'Failed to fetch connection' }, { status: 500 });
        }

        if (!connectionData) {
            return NextResponse.json(
                { success: false, message: 'No Notion connection found' },
                { status: 404 }
            );
        }

        const accessToken = connectionData.access_token;

        // 2. Initialize Notion Client (NO CAMBIA)
        const notion = new Client({ auth: accessToken });

        // 3. Make test API call (NO CAMBIA)
        const { id: botId } = await notion.users.me({});

        // 4. Verify workspace access (NO CAMBIA)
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