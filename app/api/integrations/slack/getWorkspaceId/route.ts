// app/api/integrations/slack/getWorkspaceId/route.ts

import { NextResponse } from 'next/server';
import { supabase } from '@/lib/token-db'; // Asume que importas el cliente de Supabase

/**
 * Endpoint auxiliar para obtener el ID de Workspace de Slack del usuario conectado.
 * @returns { workspaceId: string } o error.
 */
export async function GET(request: Request) {
    const userId = request.headers.get('X-User-Id');

    if (!userId) {
        return NextResponse.json({ error: 'Missing user ID' }, { status: 400 });
    }

    try {
        // 1. Busca el Workspace ID en la DB usando el userId
        const { data: connection, error: dbError } = await supabase
            .from('api_connections')
            .select('slack_workspace_id') // Asume que esta es la columna
            .eq('user_id', userId)
            .eq('service_type', 'slack')
            .maybeSingle();

        if (dbError || !connection || !connection.slack_workspace_id) {
            return NextResponse.json({ error: 'Slack connection data not found.' }, { status: 404 });
        }

        // 2. Devuelve el Workspace ID
        return NextResponse.json({ 
            workspaceId: connection.slack_workspace_id,
        }, { status: 200 });

    } catch (e) {
        console.error('Database error fetching Slack Workspace ID:', e);
        return NextResponse.json({ error: 'Internal server error.' }, { status: 500 });
    }
}

export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}