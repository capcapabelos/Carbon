// app/api/integrations/shopify/connect/route.ts
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; 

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

    // Scopes de Shopify, AHORA INCLUYENDO FACTURACIÓN
    const redirectUri = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/shopify/callback`;
    const scopes = [
        'read_products', 'write_products', 
        'read_orders', 'write_inventory',
        'read_app_subscriptions', // ✅ NECESARIO para leer el plan
        'write_own_subscription'  // ✅ NECESARIO para crear/cambiar el plan
    ]; 
    const installUrl = `https://${shop}/admin/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_SHOPIFY_API_KEY
        }&scope=${scopes.join(',')}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${userId}`;

    // Store status in database
    await supabaseAdmin
        .from('api_connections')
        .upsert(
            {
                user_id: userId,
                service_type: 'shopify', 
                connection_status: 'pending', 
                shop_domain: shop, 
                access_token: null, 
                scopes: scopes.join(','), // Guardar los nuevos scopes
                updated_at: new Date().toISOString(),
                created_at: new Date().toISOString(), 
            },
            {
                onConflict: 'user_id,service_type', 
            }
        )
        .select(); 

    // Redirige al usuario a la URL de instalación/autorización de Shopify
    return NextResponse.redirect(installUrl);
}

// Bloquea explícitamente otros métodos por seguridad
export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}