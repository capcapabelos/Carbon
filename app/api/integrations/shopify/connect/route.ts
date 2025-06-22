// app/api/connections/gmail/connect/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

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

  // Shopify OAuth setup
  const redirectUri = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/shopify/callback`;
  const scopes = ['read_products', 'write_products']; // Adjust scopes as needed
  const installUrl = `https://${shop}/admin/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_SHOPIFY_API_KEY
    }&scope=${scopes.join(',')}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${userId}`;

  // Store tokens in database
  await query(
    `INSERT INTO api_connections (user_id, service_type, connection_status)
                                 VALUES ($1, 'shopify', $2)
                                 ON CONFLICT (user_id, service_type) 
                                 DO UPDATE SET 
                                   connection_status = EXCLUDED.connection_status,
                                   updated_at = NOW()`,
    [
      userId,
      'pending',
    ]
  );

  return NextResponse.redirect(installUrl);
}

// Explicitly declare other unsupported methods
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}
