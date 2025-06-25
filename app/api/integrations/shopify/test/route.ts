// app/api/integrations/gmail/test/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function POST(request: Request) {
  const { userId, shop } = await request.json();

  try {
    const result = await query(
      `SELECT access_token
       FROM api_connections 
       WHERE user_id = $1 AND service_type = 'shopify'`,
      [userId]
    );

    if (!result.rows.length) {
      return NextResponse.json(
        { success: false, message: 'No Shopify connection found' },
        { status: 404 }
      );
    }

    const { shop, access_token } = result.rows[0] ? JSON.parse(result.rows[0].access_token) : {};
    const response = await fetch(`https://${shop}/admin/api/2023-10/shop.json`, {
      headers: {
        'X-Shopify-Access-Token': access_token,
      },
    });
    console.log(response);

    if (!response.ok) throw new Error('Shopify API request failed');
    const shopData = await response.json();

    return NextResponse.json({
      success: true,
      shop: shopData.shop,
      lastTested: new Date().toISOString()
    });
  } catch (error) {
    console.log(error);
    return NextResponse.json(
      {
        success: false,
        message: 'Test failed',
        error: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}