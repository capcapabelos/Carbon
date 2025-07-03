// app/api/connections/gmail/connect/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

const facebookConfig = {
  clientId: process.env.FACEBOOK_APP_ID,
  clientSecret: process.env.FACEBOOK_APP_SECRET,
  redirectUri: process.env.INSTAGRAM_REDIRECT_URI,
  scopes: ['instagram_basic', 'pages_manage_posts', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement', 'instagram_manage_insights', 'instagram_manage_comments'
  ]
};

export async function POST(request: Request) {
  try {
    const { userId } = await request.json();

    if (!userId) {
      return NextResponse.json(
        { message: 'User ID is required' },
        { status: 400 }
      );
    }

    // Shopify OAuth setup
    const authUrl = `https://www.facebook.com/v12.0/dialog/oauth?client_id=${facebookConfig.clientId}&redirect_uri=${facebookConfig.redirectUri}&scope=${facebookConfig.scopes.join(',')}&state=${userId}`

    // Store tokens in database
    await query(
      `INSERT INTO api_connections (user_id, service_type, connection_status)
                                             VALUES ($1, 'instagram', $2)
                                             ON CONFLICT (user_id, service_type) 
                                             DO UPDATE SET 
                                               connection_status = EXCLUDED.connection_status,
                                               updated_at = NOW()`,
      [
        userId,
        'pending',
      ]
    );

    return NextResponse.json({ authUrl });
  } catch (error) {
    console.error('OAuth initiation error:', error);
    return NextResponse.json(
      { message: 'Failed to initiate OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

// Explicitly declare other unsupported methods
export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}