// In your connect.ts or auth utility file
import { OAuth2Client } from 'google-auth-library';

// Initialize with proper redirect URI
export const getOAuthClient = () => {
    if (!process.env.NEXT_PUBLIC_GMAIL_CLIENT_ID) {
        throw new Error('Missing GOOGLE_CLIENT_ID environment variable');
    }
    if (!process.env.GMAIL_CLIENT_SECRET) {
        throw new Error('Missing GOOGLE_CLIENT_SECRET environment variable');
    }
    const redirectUri = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`;

    return new OAuth2Client(
        process.env.NEXT_PUBLIC_GMAIL_CLIENT_ID,
        process.env.GMAIL_CLIENT_SECRET,
        redirectUri
    );
};