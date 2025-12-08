// app/api/integrations/shopify/disconnect/route.ts

import { NextResponse } from 'next/server';
// Asegúrate de que este import apunte a tu cliente de Supabase con permisos de Admin.
import supabaseAdmin from '@/lib/db/client'; 

const TABLE_NAME = 'api_connections';

export async function DELETE(request: Request) {
    // Necesitamos SHOPIFY_API_KEY para revocar el token
    const SHOPIFY_API_KEY = process.env.SHOPIFY_API_KEY; 
    
    try {
        const { searchParams } = new URL(request.url);
        const userId = searchParams.get('userId');

        if (!userId || !SHOPIFY_API_KEY) {
            // Error 400: Solicitud incorrecta si falta el ID de usuario o la clave API
            return NextResponse.json(
                { message: 'Missing user ID or SHOPIFY_API_KEY environment variable.' },
                { status: 400 }
            );
        }

        // 1. Obtener el token de acceso y el nombre de la tienda (shop) de la DB
        const { data: connectionData, error: fetchError } = await supabaseAdmin
            .from(TABLE_NAME)
            .select('access_token, shop_domain') // Necesitamos ambos para la revocación
            .eq('user_id', userId)
            .eq('service_type', 'shopify')
            .single();

        if (fetchError || !connectionData) {
            console.warn('⚠️ [DISCONNECT] Shopify connection not found for user ID:', userId);
            // Si no se encuentra, asumimos que ya está desconectado y terminamos.
            return NextResponse.json({
                message: 'Shopify connection already disconnected or not found.',
                connected: false,
            });
        }
        
        // 2. ⭐ PASO CRÍTICO: REVOCAR EL TOKEN EN SHOPIFY ⭐
        // Esto invalida el token de acceso en el lado de Shopify.
        const revokeUrl = `https://${connectionData.shop_domain}/admin/oauth/revoke`;
        
        const revokeResponse = await fetch(revokeUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                client_id: SHOPIFY_API_KEY,
                access_token: connectionData.access_token,
            }),
        });

        // Shopify devuelve 200/204 incluso si el token ya está revocado o la revocación es exitosa.
        if (!revokeResponse.ok) {
            // Logeamos el fallo de revocación, pero la desconexión local debe continuar.
            console.error(
                `❌ [DISCONNECT] Failed to revoke token in Shopify (Status: ${revokeResponse.status}). Proceeding with local DB cleanup.`,
                await revokeResponse.text()
            );
        } else {
             console.log('✅ [DISCONNECT] Token successfully revoked by Shopify for shop:', connectionData.shop_domain);
        }

        // 3. Eliminar el registro de conexión de la base de datos (Supabase)
        const { error: deleteError } = await supabaseAdmin
            .from(TABLE_NAME) 
            .delete()
            .eq('user_id', userId)
            .eq('service_type', 'shopify'); 

        if (deleteError) {
            console.error('🚨 [DISCONNECT] Error deleting Shopify connection from Supabase DB:', deleteError);
            return NextResponse.json(
                { message: deleteError.message || 'Failed to clean up local connection status' }, 
                { status: 500 }
            );
        }

        // Respuesta exitosa
        return NextResponse.json({
            message: 'Shopify connection successfully disconnected and token revoked.',
            connected: false,
        });
    } catch (error) {
        console.error('🚨 [DISCONNECT] Unexpected error during Shopify disconnection:', error);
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