// app/api/chat-sessions/pin/route.ts

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

/**
 * Maneja la solicitud POST para actualizar el estado 'isPinned' de una sesión de chat.
 * * URL invocada por CiroPage.tsx: POST /api/chat-sessions/pin
 */
export async function POST(req: NextRequest) {
    // Nota: Los campos se envían en el body por handlePinSession
    const { sessionId, userId, isPinned } = await req.json(); 

    if (!sessionId || !userId || typeof isPinned !== 'boolean') {
        return NextResponse.json({ error: 'Session ID, User ID, and new pin status (boolean) are required.' }, { status: 400 });
    }

    try {
        // Actualiza el campo is_pinned
        const { error } = await supabaseAdmin
            .from('chat_sessions')
            .update({ is_pinned: isPinned }) // CLAVE: Usa el nuevo estado del pin
            .eq('id', sessionId)
            .eq('user_id', userId);

        if (error) {
            console.error('Supabase pin update error:', error);
            return NextResponse.json({ error: 'Failed to update pin status in database.', details: error.message }, { status: 500 });
        }

        // Devolvemos una respuesta vacía o simple (204 No Content o 200 con mensaje)
        // Usamos 200 con un mensaje simple para coincidir con el flujo de error de CiroPage.tsx.
        return NextResponse.json({ success: true, message: 'Pin status updated successfully.' }, { status: 200 });

    } catch (err) {
        console.error('Unexpected error in chat sessions PIN API:', err);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

/**
 * Deniega otros métodos HTTP (GET, PUT, DELETE) para esta ruta.
 */
export async function GET() {
    return NextResponse.json({ error: 'Method Not Allowed' }, { status: 405 });
}
export async function PUT() {
    return NextResponse.json({ error: 'Method Not Allowed' }, { status: 405 });
}
export async function DELETE() {
    return NextResponse.json({ error: 'Method Not Allowed' }, { status: 405 });
}
