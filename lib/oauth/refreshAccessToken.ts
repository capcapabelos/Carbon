import { google } from 'googleapis';

type RefreshResult = {
  accessToken: string;
  expiresAt: Date;
};

export async function refreshAccessToken(
  provider: string,
  refreshToken: string
): Promise<RefreshResult> {
  switch (provider) {
    case 'gmail': {
      const oauth2Client = new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        process.env.GOOGLE_REDIRECT_URI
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
    }

    default:
      throw new Error(`Provider ${provider} not supported in refreshAccessToken`);
  }
}
