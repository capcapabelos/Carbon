// app/api/integrations/shopify/disconnect/route.ts

import { NextResponse } from 'next/server';
// Asegúrate de que este import apunte a tu cliente de Supabase con permisos de Admin.
import supabaseAdmin from '@/lib/db/client'; 

export async function DELETE(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const userId = searchParams.get('userId');

        if (!userId) {
            // Error 400: Solicitud incorrecta si falta el ID de usuario
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }

        // Acceso a la base de datos para eliminar el registro de conexión.
        // Usamos .delete() con .eq() para borrar la fila que coincide con el 'userId'
        // y el 'service_type' (Shopify).
        const { error } = await supabaseAdmin
            .from('api_connections') // Tu tabla de conexiones API
            .delete()
            .eq('user_id', userId)
            .eq('service_type', 'shopify'); 

        if (error) {
            console.error('Error disconnecting Shopify from Supabase DB:', error);
            // Si hay un error en la DB, devolvemos un 500
            return NextResponse.json(
                { message: error.message || 'Failed to disconnect connection status' }, 
                { status: 500 }
            );
        }

        // Respuesta exitosa: conexión borrada
        return NextResponse.json({
            message: 'Shopify connection successfully removed.',
            connected: false,
        });
    } catch (error) {
        console.error('Unexpected error during Shopify disconnection:', error);
        return NextResponse.json(
            { message: 'An unexpected error occurred during disconnection.' },
            { status: 500 }
        );
    }
}

// Bloquea explícitamente otros métodos para mantener la seguridad y la claridad del endpoint
export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function GET() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}