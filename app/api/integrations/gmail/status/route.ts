import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@vercel/postgres';

export async function POST(req: NextRequest) {
  let userId: string | undefined = undefined;

  try {
    const body = await req.json();
    userId = body.userId;
  } catch (err) {
    console.warn('⚠️ No se pudo parsear el body JSON en /gmail/status:', err);
  }

  console.log('🔍 Gmail status check for userId:', userId);

  if (!userId) {
    return NextResponse.json({ connected: false });
  }

  const { rows } = await sql`
    SELECT * FROM user_integrations
    WHERE user_id = ${userId} AND provider = 'gmail'
    LIMIT 1;
  `;

  const isConnected = rows.length > 0;
  console.log('📡 Gmail connected:', isConnected);

  return NextResponse.json({ connected: isConnected });
}
