import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function DELETE(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        let userId = searchParams.get('userId');

        // Soporte para userId en el cuerpo (POST) si no viene en la URL
        if (!userId) {
            try {
                const body = await request.json();
                userId = body.userId;
            } catch { /* sin body */ }
        }

        if (!userId) {
            return NextResponse.json({ message: 'User ID is required' }, { status: 400 });
        }

        const { error } = await supabaseAdmin
            .from('api_connections')
            .delete()
            .eq('user_id', userId)
            .eq('service_type', 'facebook');

        if (error) {
            console.error(' Error disconnecting Meta:', error);
            return NextResponse.json({ message: error.message }, { status: 500 });
        }

        return NextResponse.json({ success: true, connected: false });
    } catch (error) {
        console.error('Unexpected error in Meta disconnect:', error);
        return NextResponse.json({ message: 'Internal server error' }, { status: 500 });
    }
}

// Esto soluciona el error 405: Redirige el POST al DELETE
export async function POST(request: Request) {
    return DELETE(request);
}