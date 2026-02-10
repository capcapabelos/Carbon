/**
 * Slack Disconnect Route
 * * Sigue el patrón de Notion para:
 * 1. Soportar métodos POST y DELETE.
 * 2. Extraer el userId tanto de URL como de Body.
 * 3. Limpiar la conexión en la tabla api_connections.
 */

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

const TABLE_NAME = 'api_connections';

export async function DELETE(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        let userId = searchParams.get('userId');

        // SOPORTE DUAL: Intentamos leer userId del body si no está en la URL
        // Esto es vital para cuando el frontend envía un POST con JSON
        if (!userId) {
            try {
                const body = await request.json();
                userId = body.userId;
            } catch {
                // El cuerpo está vacío o no es JSON válido
            }
        }

        if (!userId) {
            return NextResponse.json(
                { success: false, error: 'User ID is required' },
                { status: 400 }
            );
        }

        // ── 1. LIMPIEZA DE BASE DE DATOS ──
        // Al eliminar el registro, la app pierde acceso al Bot Token inmediatamente
        const { error: deleteError } = await supabaseAdmin
            .from(TABLE_NAME)
            .delete()
            .eq('user_id', userId)
            .eq('service_type', 'slack');

        if (deleteError) {
            console.error('[Slack Disconnect] Error deleting connection:', deleteError);
            return NextResponse.json(
                { success: false, error: deleteError.message || 'Failed to disconnect Slack' },
                { status: 500 }
            );
        }

        console.log(`[Slack Disconnect] ✅ Successfully disconnected Slack for user: ${userId}`);

        return NextResponse.json({
            success: true,
            connected: false,
            message: 'Slack connection removed successfully.'
        });

    } catch (error) {
        console.error('[Slack Disconnect] Unexpected error:', error);
        return NextResponse.json(
            { success: false, error: 'An unexpected error occurred' },
            { status: 500 }
        );
    }
}

/**
 * CAMBIO CLAVE: Manejo de POST
 * Redirige las peticiones POST a la lógica de DELETE para evitar el error 405.
 */
export async function POST(request: Request) {
    return DELETE(request);
}

// Bloqueo explícito de otros métodos
export async function GET() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}