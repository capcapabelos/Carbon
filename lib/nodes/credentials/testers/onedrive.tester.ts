import { BaseTester, type TestResult } from './base';

class OneDriveTester extends BaseTester {
  service = 'onedrive';
  supportedTypes = ['oauth2', 'oAuth2', 'microsoftOneDriveOAuth2Api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, tenantId } = credentials;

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
        return { success: false, error: 'Authentication failed - check Client ID and Secret' };
      }

      const tokenData = await tokenResponse.json();

      if (tokenData.access_token) {
        try {
          const drivesResponse = await fetch(
            'https://graph.microsoft.com/v1.0/drives?$top=10',
            {
              headers: {
                'Authorization': `Bearer ${tokenData.access_token}`,
                'Content-Type': 'application/json',
              },
            }
          );

          if (drivesResponse.ok) {
            const drivesData = await drivesResponse.json();
            return {
              success: true,
              data: {
                message: 'Microsoft OneDrive credentials are valid',
                tenantId: tenant,
                drivesCount: drivesData.value?.length || 0,
              },
            };
          }
        } catch (graphError) { /* Fallback */ }
      }

      return {
        success: true,
        data: {
          message: 'Microsoft OneDrive credentials are valid',
          tenantId: tenant,
        },
      };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
}

export const onedriveTester = new OneDriveTester();
