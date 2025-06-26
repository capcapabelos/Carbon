// app/api/integrations/drive/connect/route.ts  <-- ¡Ruta corregida!
import { NextResponse } from 'next/server';
import { query } from '@/lib/db'; // Asumo que esta ruta es correcta
import { google } from 'googleapis';

// --- NUEVAS VALIDACIONES Y CONSTRUCCIÓN DE REDIRECT_URI DINÁMICA ---

// 1. Validar NEXT_PUBLIC_BASE_URL, que es crucial para la redirectUri
if (!process.env.NEXT_PUBLIC_BASE_URL) {
    throw new Error('Missing NEXT_PUBLIC_BASE_URL environment variable. It is needed to construct the redirect URI for Drive.');
}

// 2. Construir la redirectUri dinámicamente usando NEXT_PUBLIC_BASE_URL
const REDIRECT_URI_DRIVE = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/drive/callback`;

// 3. Validar las variables de CLIENT_ID y SECRET para Drive
if (!process.env.GOOGLE_DRIVE_CLIENT_ID) {
    throw new Error('Missing GOOGLE_DRIVE_CLIENT_ID environment variable.');
}
if (!process.env.GOOGLE_DRIVE_CLIENT_SECRET) {
    throw new Error('Missing GOOGLE_DRIVE_CLIENT_SECRET environment variable.');
}

// 4. Inicializar oauth2Client con las variables validadas y la URI dinámica
const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_DRIVE_CLIENT_ID,
    process.env.GOOGLE_DRIVE_CLIENT_SECRET,
    REDIRECT_URI_DRIVE // Usa la URI dinámica aquí
);
// --- FIN NUEVAS VALIDACIONES Y CONSTRUCCIÓN ---


const SCOPES = [
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/drive.readonly',
    'https://www.googleapis.com/auth/drive',
    'email', // Añadido: Es buena práctica para obtener info básica del usuario
    'profile' // Añadido: Es buena práctica para obtener info básica del usuario
];

export async function POST(request: Request) {
    try {
        const { userId } = await request.json();

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }

        const authUrl = oauth2Client.generateAuthUrl({
            access_type: 'offline',
            scope: SCOPES,
            state: userId,
            prompt: 'consent'
        });

        // Store status in database
        await query(
            `INSERT INTO api_connections (user_id, service_type, connection_status)
                         VALUES ($1, 'drive', $2)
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