// app/api/integrations/instagram/disconnect/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function DELETE(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const userId = searchParams.get('userId');

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }
        // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().delete()`
        const { error } = await supabaseAdmin
            .from('api_connections') // Tu tabla de conexiones API
            .delete()
            .eq('user_id', userId)
            .eq('service_type', 'instagram'); // Asegúrate de que esta columna sea 'service_type' en tu DB

        if (error) {
            console.error('Error disconnecting Instagram from Supabase DB:', error);
            return NextResponse.json({ message: error.message || 'Failed to disconnect connection status' }, { status: 500 });
        }

        return NextResponse.json({
            connected: false,
        });
    } catch (error) {
        console.error('Error checking Instagram connection:', error);
        return NextResponse.json(
            { message: 'Failed to disconnect connection status' },
            { status: 500 }
        );
    }
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function GET() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

// Explicitly declare other unsupported methods
export async function POST() {
    return NextResponse.json(
        { message: 'Method not allowed' },
        { status: 405 }
    );
}