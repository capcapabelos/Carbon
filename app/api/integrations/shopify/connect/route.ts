// app/api/integrations/shopify/connect/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');
    const shop = searchParams.get('shop'); // Este es el dominio NUEVO que debe ingresar el usuario

    if (!userId || !shop) {
        return NextResponse.json(
            { error: 'Missing user ID or shop domain' },
            { status: 400 }
        );
    }

    // Shopify OAuth setup (NO CAMBIA)
    const redirectUri = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/shopify/callback`;
    const scopes = ['read_products', 'write_products', 'read_orders', 'write_inventory']; // Ajusta los scopes
    const installUrl = `https://${shop}/admin/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_SHOPIFY_API_KEY
        }&scope=${scopes.join(',')}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${userId}`;

    // Store status in database: USANDO UPSERT PARA ESTABLECER EL NUEVO DOMINIO
    // Si el registro existe, lo actualiza con el nuevo dominio y el estado 'pending'.
    await supabaseAdmin
        .from('api_connections') // Tu tabla de conexiones API
        .upsert(
            {
                user_id: userId,
                service_type: 'shopify', 
                connection_status: 'pending', // Siempre se pone en 'pending' al iniciar el flujo
                shop_domain: shop, // 🔑 CLAVE: Se actualiza el dominio de la tienda a la nueva
                access_token: null, // Borra el token anterior si existía (limpieza adicional)
                scopes: null, // Limpia los scopes anteriores
                updated_at: new Date().toISOString(),
                created_at: new Date().toISOString(), // Usado solo para nuevas inserciones
            },
            {
                onConflict: 'user_id,service_type', // Columnas para detectar conflicto
            }
        )
        .select(); 

    // Redirige al usuario a la URL de instalación/autorización de Shopify
    return NextResponse.redirect(installUrl);
}

// Bloquea explícitamente otros métodos para mantener la seguridad.
export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}