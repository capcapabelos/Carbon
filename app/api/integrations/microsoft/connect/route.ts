import { NextResponse } from 'next/server';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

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

export async function POST(_request: Request) {
    try {
        const ctx = await requirePermission('write');
        if (!ctx.ok) return ctx.response;
        const { userId, workspaceId } = ctx;

        // State carries (userId, workspaceId) so the callback can bind the
        // resulting connection to the correct workspace — same user may be in
        // several. Base64url-encoded JSON. Also works as CSRF nonce because
        // Microsoft echoes it back untouched.
        const statePayload = Buffer.from(
            JSON.stringify({ u: userId, w: workspaceId, t: Date.now() }),
            'utf8',
        ).toString('base64url');

        const authUrl = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?` +
            `client_id=${process.env.OUTLOOK_CLIENT_ID}&` +
            `response_type=code&` +
            `redirect_uri=${encodeURIComponent(OUTLOOK_REDIRECT_URI)}&` +
            `scope=${encodeURIComponent(SCOPES.join(' '))}&` +
            `state=${statePayload}&` +
            `prompt=select_account`;

        // Mark the connection as pending. onConflict is (workspace_id, created_by,
        // service_type) so re-initiating from the same workspace/user overwrites
        // cleanly instead of duplicating rows.
        await supabaseAdmin.from('api_connections').upsert({
            workspace_id: workspaceId,
            created_by: userId,
            service_type: 'outlook',
            connection_status: 'pending',
            updated_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
        }, { onConflict: 'workspace_id,created_by,service_type' });

        return NextResponse.json({ authUrl });
    } catch (error) {
        console.error('Outlook OAuth initiation error:', error);
        return NextResponse.json({ message: 'Failed to initiate Outlook OAuth' }, { status: 500 });
    }
}

export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
