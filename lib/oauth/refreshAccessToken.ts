// lib/oauth/refreshAccessToken.ts
import { google } from 'googleapis';

type RefreshResult = {
    accessToken: string;
    expiresAt: Date;
};

export async function refreshAccessToken(provider: string, refreshToken: string): Promise<RefreshResult> {
    switch (provider) {
        case 'calendar':
        case 'gmail':
        case 'drive':
            let clientId: string | undefined;
            let clientSecret: string | undefined;
            let redirectUri: string | undefined;

            if (provider === 'gmail') {
                clientId = process.env.GOOGLE_GMAIL_CLIENT_ID;
                clientSecret = process.env.GOOGLE_GMAIL_CLIENT_SECRET;
                redirectUri = process.env.GOOGLE_GMAIL_REDIRECT_URI; 
            } else if (provider === 'calendar') {
                clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID;
                clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET;
                redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI;
            } else if (provider === 'drive') {
                clientId = process.env.GOOGLE_DRIVE_CLIENT_ID;
                clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET;
                // Importante: Asegúrate de que esta variable de entorno se llame GOOGLE_DRIVE_REDIRECT_URI
                // en Vercel, o el nombre que hayas decidido para Drive.
                // En tu configuración de Vercel actual la tienes como GOOGLE_REDIRECT_URI.
                // Si la mantienes así, el código deberá ser:
                // redirectUri = process.env.GOOGLE_REDIRECT_URI;
                // Pero es más claro si la renombras a GOOGLE_DRIVE_REDIRECT_URI.
                redirectUri = process.env.GOOGLE_DRIVE_REDIRECT_URI; // <-- Te recomiendo usar este nombre en Vercel
            }

            // Verificación crucial para asegurar que las variables existan
            if (!clientId || !clientSecret || !redirectUri) {
                console.error(`Missing specific Google OAuth environment variables for provider: ${provider}`);
                throw new Error(`Missing Google OAuth environment variables for ${provider}`);
            }

            const oauth2Client = new google.auth.OAuth2(
                clientId,
                clientSecret,
                redirectUri
            );
            oauth2Client.setCredentials({ refresh_token: refreshToken });

            const { credentials } = await oauth2Client.refreshAccessToken();
            if (!credentials.access_token || !credentials.expiry_date) {
                throw new Error('Missing credentials from token refresh');
            }

            return {
                accessToken: credentials.access_token,
                expiresAt: new Date(credentials.expiry_date),
            };

        // Aquí irían los casos para otros proveedores como Shopify, LinkedIn, Facebook, Instagram, Notion
        // con sus propias lógicas de refresco, si no son Google OAuth.

        default:
            console.error(`Attempted to refresh token for unsupported provider: ${provider}`);
            throw new Error(`Unsupported OAuth provider: ${provider}`);
    }
}