import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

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
        
        // 1. ELIMINAR EL REGISTRO DE LA BASE DE DATOS
        // Esto invalida inmediatamente el Bot Token.
        const { error } = await supabaseAdmin
            .from('api_connections') 
            .delete()
            .eq('user_id', userId)
            .eq('service_type', 'slack'); // Usamos el service_type 'slack'

        if (error) {
            console.error('Error disconnecting Slack from Supabase DB:', error);
            return NextResponse.json({ message: error.message || 'Failed to disconnect connection status' }, { status: 500 });
        }

        // 2. Nota: La revocación explícita del Bot Token en Slack no siempre es necesaria 
        // ya que el token es de "larga duración", pero eliminarlo de la DB es suficiente
        // para cortar el acceso de tu aplicación.

        return NextResponse.json({
            connected: false,
        });
    } catch (error) {
        console.error('Error disconnecting Slack connection:', error);
        return NextResponse.json(
            { message: 'Failed to disconnect Slack connection' },
            { status: 500 }
        );
    }
}

export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }