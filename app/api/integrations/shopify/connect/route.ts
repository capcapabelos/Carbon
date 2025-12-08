// app/api/integrations/shopify/connect/route.ts (CORREGIDO)

import { NextResponse } from 'next/server';
// 🛑 CAMBIO CLAVE: Importar el cliente de Supabase consistente con las otras integraciones
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que este path es correcto

// Definimos el nombre de la tabla
const TABLE_NAME = 'api_connections';

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');
    const shop = searchParams.get('shop');

    if (!userId || !shop) {
        return NextResponse.json(
            { error: 'Missing user ID or shop domain' },
            { status: 400 }
        );
    }

    // 1. Shopify OAuth setup
    const redirectUri = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/shopify/callback`;
    
    // ⭐ CORRECCIÓN: Usar la lista completa de scopes definida en shopify.app.toml
    const scopes = [
        'write_inventory',
        'read_inventory',
        'read_orders',
        'read_products',
        'write_products',
        'read_locations'
    ]; 
    // Nota: Los scopes se unen por coma (,) en la URL de Shopify

    const installUrl = `https://${shop}/admin/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_SHOPIFY_API_KEY
        }&scope=${scopes.join(',')}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${userId}`;

    // 2. ⭐ Usamos la sintaxis de Supabase (upsert) para registrar 'pending'
    try {
        await supabaseAdmin
            .from(TABLE_NAME) // Tu tabla de conexiones API
            .upsert(
                {
                    user_id: userId,
                    service_type: 'shopify',
                    connection_status: 'pending',
                    updated_at: new Date().toISOString(), 
                    created_at: new Date().toISOString(), // Para nuevas inserciones
                },
                {
                    onConflict: 'user_id,service_type', // Reutiliza el registro si existe
                }
            )
            .select();
    } catch (error) {
        console.error('Error storing pending Shopify connection status:', error);
        // Seguimos con la redirección ya que el error de DB no debe bloquear el flujo de OAuth
    }

    // 3. Redirige al usuario a la URL de instalación/autorización de Shopify
    return NextResponse.redirect(installUrl);
}

// Explicitly declare other unsupported methods (Sin cambios)
export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}