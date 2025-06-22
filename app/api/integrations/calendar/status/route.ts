// app/api/integrations/gmail/status/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');

    if (!userId) {
      return NextResponse.json(
        { message: 'User ID is required' },
        { status: 400 }
      );
    }

    const result = await query(
      'SELECT access_token, refresh_token, expires_at, last_used_at,connection_status FROM api_connections WHERE user_id = $1 AND service_type = $2',
      [userId, 'calendar']
    );

    if (result.rows.length === 0) {
      return NextResponse.json({
        connected: 'disconnected',
        lastUsed: null,
        expiresAt: null
      });
    }

    const connection = result.rows[0];
    const isExpired = connection.expires_at && new Date(connection.expires_at) < new Date();
    const connected = (connection.connection_status === 'connected' && !isExpired);
    return NextResponse.json({
      connected: (isExpired) ? 'pending' : connected ? 'connected' : (connection.connection_status || 'disconnected'),
      lastUsed: connection.last_used_at,
      expiresAt: connection.expires_at
    });
  } catch (error) {
    console.error('Error checking Gmail connection:', error);
    return NextResponse.json({
      connected: 'disconnected',
      lastUsed: null,
      expiresAt: null
    });
  }
}

// Explicitly declare other unsupported methods
export async function POST() {
  return NextResponse.json(
    { message: 'Method not allowed' },
    { status: 405 }
  );
}