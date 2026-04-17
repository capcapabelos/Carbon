import { BaseTester, type TestResult } from './base';

class GraphSecurityTester extends BaseTester {
  service = 'graphsecurity';
  supportedTypes = ['oauth2', 'oAuth2', 'microsoftGraphSecurityOAuth2Api'];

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
        const errorData = await tokenResponse.json().catch(() => ({}));
        return { success: false, error: errorData.error_description || 'Auth failed' };
      }

      const tokenData = await tokenResponse.json();

      if (tokenData.access_token) {
        try {
          const alertsResponse = await fetch(
            'https://graph.microsoft.com/v1.0/security/alerts_v2?$top=1',
            {
              headers: {
                'Authorization': `Bearer ${tokenData.access_token}`,
                'Content-Type': 'application/json',
              },
            }
          );

          if (alertsResponse.ok) {
            const alertsData = await alertsResponse.json();
            return {
              success: true,
              data: {
                message: 'Microsoft Graph Security credentials are valid',
                tenantId: tenant,
                alertsAccessible: true,
                recentAlerts: alertsData.value?.length || 0,
              },
            };
          }

          if (alertsResponse.status === 403) {
            return {
              success: true,
              data: {
                message: 'Microsoft Graph Security authentication successful',
                note: 'App needs SecurityEvents.ReadWrite.All permission',
                tenantId: tenant,
              },
            };
          }
        } catch (graphError) { /* Fallback */ }
      }

      return {
        success: true,
        data: {
          message: 'Microsoft Graph Security credentials are valid',
          tenantId: tenant,
        },
      };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
}

export const graphSecurityTester = new GraphSecurityTester();
