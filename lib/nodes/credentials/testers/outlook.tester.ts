import { BaseTester, type TestResult } from './base';

class OutlookTester extends BaseTester {
  service = 'outlook';
  supportedTypes = ['oauth2', 'oAuth2', 'microsoftOutlookOAuth2Api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, tenantId, userPrincipalName } = credentials;

    if (!clientId) return { success: false, error: 'Client ID is required' };
    if (!clientSecret) return { success: false, error: 'Client Secret is required' };

    const tenant = tenantId || 'common';

    try {
      const tokenResponse = await fetch(
        `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'client_credentials',
            client_id: clientId,
            client_secret: clientSecret,
            scope: 'https://graph.microsoft.com/.default',
          }),
        }
      );

      if (!tokenResponse.ok) {
        return { success: false, error: 'Authentication failed' };
      }

      const tokenData = await tokenResponse.json();

      if (tokenData.access_token && userPrincipalName) {
        try {
          const mailResponse = await fetch(
            `https://graph.microsoft.com/v1.0/users/${userPrincipalName}/mailFolders`,
            {
              headers: {
                'Authorization': `Bearer ${tokenData.access_token}`,
                'Content-Type': 'application/json',
              },
            }
          );

          if (mailResponse.ok) {
            return {
              success: true,
              data: {
                message: 'Microsoft Outlook credentials are valid',
                mailbox: userPrincipalName,
                tenantId: tenant,
              },
            };
          }
        } catch (graphError) { /* Fallback */ }
      }

      return {
        success: true,
        data: {
          message: 'Microsoft Outlook credentials are valid',
          tenantId: tenant,
        },
      };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
}

export const outlookTester = new OutlookTester();
