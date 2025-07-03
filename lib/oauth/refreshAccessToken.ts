import { google } from 'googleapis';

type RefreshResult = {
    accessToken: string;
    expiresAt: Date;
};

export async function refreshAccessToken(provider: string, refreshToken: string): Promise<RefreshResult> {
    switch (provider) {
        case 'calendar':
            const oauth2Client = new google.auth.OAuth2(
                process.env.GOOGLE_CALENDAR_CLIENT_ID,
                process.env.GOOGLE_CALENDAR_CLIENT_SECRET,
                process.env.GOOGLE_CALENDAR_REDIRECT_URI
            );
            oauth2Client.setCredentials({ refresh_token: refreshToken });

            const { credentials } = await oauth2Client.refreshAccessToken();
            if (!credentials.access_token || !credentials.expiry_date) {
                throw new Error('Missing credentials from token refresh');
            }

            // console.log(new Date(credentials.expiry_date));

            return {
                accessToken: credentials.access_token,
                expiresAt: new Date(credentials.expiry_date),
            };

        // Add other providers here:
        // case 'facebook':
        //   return await refreshFacebookToken(refreshToken);

        default:
            return {accessToken: '', expiresAt: new Date()}
    }
}
