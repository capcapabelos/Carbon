// app/api/integrations/gmail/status/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId');

  try {
    const result = await query(
      `SELECT 
         access_token,refresh_token,
         last_used_at,expires_at,connection_status
       FROM api_connections 
       WHERE user_id = $1 AND service_type = 'instagram'`,
      [userId]
    );

    console.log(result.rows.length);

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
      access_token: result.rows[0]?.access_token,
      refresh_token: result.rows[0]?.refresh_token,
      lastUsed: result.rows[0]?.last_used_at
    });
  } catch (error) {
    console.log(error);
    return NextResponse.json(
      { connected: false, error: 'Database error' },
      { status: 500 }
    );
  }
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
