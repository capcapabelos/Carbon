// app/api/integrations/slack/callback/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

// Nota: Asume que las siguientes variables de entorno están cargadas en Vercel
if (!process.env.NEXT_PUBLIC_BASE_URL) { throw new Error('Missing NEXT_PUBLIC_BASE_URL environment variable.'); }
// 🔑 CLAVES CRÍTICAS DE SLACK: Client ID y Client Secret
if (!process.env.SLACK_CLIENT_ID) { throw new Error('Missing SLACK_CLIENT_ID environment variable.'); }
if (!process.env.SLACK_CLIENT_SECRET) { throw new Error('Missing SLACK_CLIENT_SECRET environment variable.'); }

const SLACK_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/slack/callback`;
// Endpoint para el intercambio de código (TOKEN) de Slack
const SLACK_TOKEN_ENDPOINT = 'https://slack.com/api/oauth.v2.access';
// --- Fin Variables de Entorno ---


export async function GET(request: Request) {
    let userId: string | null = null;
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    userId = searchParams.get('state'); // user_id viene en el 'state'

    try {
        const errorFromSlack = searchParams.get('error');

        // --- Manejo de errores iniciales ---
        if (errorFromSlack) {
            console.error('Slack OAuth error from redirect:', errorFromSlack);
            return NextResponse.redirect(
                new URL(`/dashboard/settings?error=${encodeURIComponent(errorFromSlack)}&tab=connections`, request.url)
            );
        }

        if (!code || !userId) {
            console.error('Missing authorization code or user ID in Slack callback URL.');
            return NextResponse.redirect(
                new URL('/dashboard/settings?error=missing_code_or_user_id&tab=connections', request.url)
            );
        }

        // 1. Intercambiar código por tokens (Slack)
        const response = await fetch(SLACK_TOKEN_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            // 🔑 CORRECCIÓN: Usamos el operador '!' para aserción de existencia.
            body: new URLSearchParams({
                client_id: process.env.SLACK_CLIENT_ID!,
                client_secret: process.env.SLACK_CLIENT_SECRET!,
                code: code!, // 'code' se verifica en la línea 40.
                redirect_uri: SLACK_REDIRECT_URI,
            }).toString(),
        });

        const tokens = await response.json();

        if (!tokens.ok || !tokens.access_token || !tokens.team?.id) {
            console.error('Error exchanging Slack code for tokens:', tokens);
            throw new Error(tokens.error || 'Failed to exchange Slack code.');
        }

        // 2. Almacenar tokens y Workspace ID en Supabase
        await supabaseAdmin
            .from('api_connections')
            .upsert(
                {
                    user_id: userId,
                    service_type: 'slack', 
                    connection_status: 'connected',
                    access_token: tokens.access_token, 
                    slack_workspace_id: tokens.team.id, // Guardar el ID del Workspace
                    updated_at: new Date().toISOString(),
                    created_at: new Date().toISOString(), 
                },
                { onConflict: 'user_id,service_type' }
            )
            .select()
            .single();

        // 3. Redirigir al usuario al dashboard
        return NextResponse.redirect(
            new URL('/dashboard/settings?slack_connected=true&tab=connections', request.url)
        );
        
    } catch (error) {
        console.error('Slack OAuth callback error:', error);
        const errorMessage = error instanceof Error ? error.message : 'slack_connection_failed';

        return NextResponse.redirect(
            new URL(`/dashboard/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url)
        );
    }
}

// Bloquea otros métodos (se mantiene)
export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }