import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

if (!process.env.NEXT_PUBLIC_BASE_URL) {
    throw new Error('Missing NEXT_PUBLIC_BASE_URL environment variable.');
}
if (!process.env.OUTLOOK_CLIENT_ID) {
    throw new Error('Missing OUTLOOK_CLIENT_ID environment variable.');
}

// Ruta física exacta según tu estructura de carpetas
const OUTLOOK_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/microsoft/callback`;

const SCOPES = [
    'Mail.ReadWrite',
    'Calendars.ReadWrite',
    'User.Read',
    'Mail.Send',
    'offline_access' 
];

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        if (!userId) {
            return NextResponse.json({ message: 'User ID is required' }, { status: 400 });
        }

        const authUrl = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?` +
            `client_id=${process.env.OUTLOOK_CLIENT_ID}&` +
            `response_type=code&` +
            `redirect_uri=${encodeURIComponent(OUTLOOK_REDIRECT_URI)}&` +
            `scope=${encodeURIComponent(SCOPES.join(' '))}&` +
            `state=${userId}&` +
            `prompt=select_account`;

        // Marcamos como pendiente en la DB
        await supabaseAdmin.from('api_connections').upsert({
            user_id: userId,
            service_type: 'outlook',
            connection_status: 'pending',
            updated_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });

        return NextResponse.json({ authUrl });
    } catch (error) {
        console.error('Outlook OAuth initiation error:', error);
        return NextResponse.json({ message: 'Failed to initiate Outlook OAuth' }, { status: 500 });
    }
}

export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }