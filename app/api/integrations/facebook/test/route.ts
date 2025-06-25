// app/api/integrations/gmail/test/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function POST(request: Request) {
  const { userId } = await request.json();

  try {
    const result = await query(
      `SELECT access_token,refresh_token,expires_at
       FROM api_connections 
       WHERE user_id = $1 AND service_type = 'facebook'`,
      [userId]
    );

    if (!result.rows.length) {
      return NextResponse.json(
        { success: false, message: 'No Facebook connection found' },
        { status: 404 }
      );
    }

    const connection = result.rows[0];
    const isExpired = connection.expires_at && new Date(connection.expires_at) < new Date();
    // Check if token is expired
    if (isExpired) {
      return NextResponse.json(
        { success: false, message: 'Token expired' },
        { status: 404 }
      );
    }

    const { access_token } = connection;
     // Test connection using Fetch
    const testUrl = new URL('https://graph.facebook.com/me');
    testUrl.searchParams.append('access_token', access_token);
    testUrl.searchParams.append('fields', 'id,name,email');

    const fbResponse = await fetch(testUrl.toString());
    
    if (!fbResponse.ok) {
      const errorData = await fbResponse.json();
      throw new Error(errorData.error?.message || 'Facebook API error');
    }
    console.log(fbResponse);

    const shopData = await fbResponse.json();

    return NextResponse.json({
      success: true,
      shop: shopData,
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