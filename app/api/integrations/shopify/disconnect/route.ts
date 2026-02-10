import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

const TABLE_NAME = 'api_connections';

export async function DELETE(request: Request) {
    const SHOPIFY_API_KEY = process.env.SHOPIFY_API_KEY;
    
    try {
        const { searchParams } = new URL(request.url);
        let userId = searchParams.get('userId');

        if (!userId) {
            try {
                const body = await request.json();
                userId = body.userId;
            } catch { }
        }

        if (!userId || !SHOPIFY_API_KEY) {
            return NextResponse.json({ message: 'Missing user ID or API Key' }, { status: 400 });
        }

        // 1. Obtener datos para revocación
        const { data: connectionData } = await supabaseAdmin
            .from(TABLE_NAME)
            .select('access_token, shop_domain')
            .eq('user_id', userId)
            .eq('service_type', 'shopify')
            .single();

        if (connectionData) {
            // 2. Revocar en Shopify
            const revokeUrl = `https://${connectionData.shop_domain}/admin/oauth/revoke`;
            await fetch(revokeUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    client_id: SHOPIFY_API_KEY,
                    access_token: connectionData.access_token,
                }),
            }).catch(err => console.error("Shopify Revoke Error:", err));
        }

        // 3. Eliminar de DB
        const { error: deleteError } = await supabaseAdmin
            .from(TABLE_NAME)
            .delete()
            .eq('user_id', userId)
            .eq('service_type', 'shopify');

        if (deleteError) throw deleteError;

        return NextResponse.json({ success: true, connected: false });
    } catch (error: any) {
        console.error('Shopify Disconnect Error:', error);
        return NextResponse.json({ message: error.message || 'Error' }, { status: 500 });
    }
}

// Redirigir POST a DELETE
export async function POST(request: Request) {
    return DELETE(request);
}