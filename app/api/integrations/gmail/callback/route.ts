// app/api/integrations/gmail/callback/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { getGmailOAuthClient } from '@/lib/google-auth';

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    // Aseguramos que userId se declare fuera del try-catch para que sea accesible en el catch
    let userId: string | null = searchParams.get('state');
    const errorFromGoogle = searchParams.get('error'); // Renombrado para evitar conflicto con la variable 'error' del catch

    try {
        // Check for OAuth error first (from Google's redirect)
        if (errorFromGoogle) {
            console.error('Gmail OAuth error from Google redirect:', errorFromGoogle);
            // Intentar guardar el error incluso si el userId es nulo aquí, si es posible
            if (userId) {
                await query(
                    `INSERT INTO api_connections (user_id, service_type, connection_status, error)
                     VALUES ($1, 'gmail', $2, $3)
                     ON CONFLICT (user_id, service_type)
                     DO UPDATE SET
                       connection_status = EXCLUDED.connection_status,
                       error = EXCLUDED.error,
                       updated_at = NOW()`,
                    [
                        userId,
                        'error',
                        `OAuth error from Google: ${errorFromGoogle}`
                    ]
                );
            }
            return NextResponse.redirect(
                new URL(`/settings?error=${encodeURIComponent(errorFromGoogle)}&tab=connections`, request.url)
            );
        }

        if (!code || !userId) {
            console.warn('Missing code or userId in Gmail callback. userId:', userId, 'code:', code);
            // Si userId es nulo aquí, no podemos guardar el error asociado a un usuario específico.
            // Solo redirigimos con un error genérico.
            return NextResponse.redirect(
                new URL('/settings?error=invalid_request&tab=connections', request.url)
            );
        }

        const client = getGmailOAuthClient();

        const { tokens } = await client.getToken({
            code,
            redirect_uri: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`
        });

        console.log('Received Gmail tokens:', tokens);

        await query(
            `INSERT INTO api_connections (user_id, service_type, connection_status, access_token, refresh_token, expires_at)
             VALUES ($1, 'gmail', 'connected', $2, $3, $4)
             ON CONFLICT (user_id, service_type)
             DO UPDATE SET
               access_token = EXCLUDED.access_token,
               refresh_token = EXCLUDED.refresh_token,
               connection_status = EXCLUDED.connection_status,
               expires_at = EXCLUDED.expires_at,
               updated_at = NOW()`,
            [
                userId,
                tokens.access_token,
                tokens.refresh_token || null,
                tokens.expiry_date ? new Date(tokens.expiry_date) : null
            ]
        );

        return NextResponse.redirect(
            new URL('/dashboard/settings?gmail_connected=true&tab=connections', request.url)
        );
    } catch (error) {
        console.error('Gmail OAuth callback error during token exchange or DB update:', error);

        const errorMessage = error instanceof Error ? error.message : 'gmail_connection_failed';

        // Intentar guardar el error en la base de datos.
        // Si userId es null, no se puede asociar a un usuario específico,
        // pero al menos el console.error ya lo ha registrado.
        if (userId) { // Solo intenta guardar el error si tenemos un userId válido
            try {
                await query(
                    `INSERT INTO api_connections (user_id, service_type, connection_status, error)
                     VALUES ($1, 'gmail', $2, $3)
                     ON CONFLICT (user_id, service_type)
                     DO UPDATE SET
                       connection_status = EXCLUDED.connection_status,
                       error = EXCLUDED.error,
                       updated_at = NOW()`,
                    [
                        userId,
                        'error',
                        errorMessage
                    ]
                );
            } catch (dbError) {
                console.error('Failed to save error to database for userId:', userId, 'DB Error:', dbError);
                // Si incluso la escritura del error falla, solo podemos loguear y proceder
            }
        }

        return NextResponse.redirect(
            new URL(`/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url)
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