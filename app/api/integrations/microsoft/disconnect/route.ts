// app/api/integrations/microsoft/disconnect/route.ts
import { NextResponse } from 'next/server';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function DELETE(_request: Request) {
    try {
        const ctx = await requirePermission('write');
        if (!ctx.ok) return ctx.response;
        const { userId, workspaceId } = ctx;
        
        // 1. ELIMINAR EL REGISTRO DE LA BASE DE DATOS
        const { error } = await supabaseAdmin
            .from('api_connections') 
            .delete()
            
            .eq('service_type', 'outlook'); // <-- Usar el service_type correcto

        if (error) {
            console.error('Error disconnecting Microsoft from Supabase DB:', error);
            return NextResponse.json({ message: error.message || 'Failed to disconnect connection status' }, { status: 500 });
        }

        // 2. Opcional: Si Microsoft Graph lo requiere (no es obligatorio para el disconnect básico)
        // podrías añadir aquí una llamada a Microsoft para revocar el token, aunque la eliminación 
        // del registro de refresh_token en tu DB es el paso más importante.

        return NextResponse.json({
            connected: false,
        });
    } catch (error) {
        console.error('Error disconnecting Outlook connection:', error);
        return NextResponse.json(
            { message: 'Failed to disconnect Outlook connection' },
            { status: 500 }
        );
    }
}
// Bloquear otros métodos
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
