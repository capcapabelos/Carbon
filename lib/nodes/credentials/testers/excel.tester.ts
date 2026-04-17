import { BaseTester, type TestResult } from './base';

class ExcelTester extends BaseTester {
  service = 'excel';
  supportedTypes = ['oauth2', 'oAuth2', 'microsoftExcelOAuth2Api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, tenantId } = credentials;

    if (!clientId) {
      return { success: false, error: 'Client ID is required' };
    }

    if (!clientSecret) {
      return { success: false, error: 'Client Secret is required' };
    }

    const tenant = tenantId || 'common';

    try {
      const tokenResponse = await fetch(
        `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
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
        if (tokenResponse.status === 400) {
          if (errorData.error === 'invalid_client') {
            return { success: false, error: 'Invalid Client ID or Client Secret' };
          }
          return { success: false, error: errorData.error_description || 'Invalid credentials' };
        }
        return { success: false, error: errorData.error_description || `Azure AD error (${tokenResponse.status})` };
      }

      const tokenData = await tokenResponse.json();

      if (tokenData.access_token) {
        try {
          const drivesResponse = await fetch(
            'https://graph.microsoft.com/v1.0/drives?$top=5',
            {
              headers: {
                'Authorization': `Bearer ${tokenData.access_token}`,
                'Content-Type': 'application/json',
              },
            }
          );

          if (drivesResponse.ok) {
            const drivesData = await drivesResponse.json();
            const drivesCount = drivesData.value?.length || 0;

            return {
              success: true,
              data: {
                message: 'Microsoft Excel 365 credentials are valid',
                tenantId: tenant,
                tokenType: tokenData.token_type,
                expiresIn: tokenData.expires_in,
                drivesAccessible: drivesCount,
                requiredScopes: 'Files.ReadWrite.All',
              },
            };
          }

          if (drivesResponse.status === 403) {
            return {
              success: true,
              data: {
                message: 'Microsoft Excel authentication successful',
                tenantId: tenant,
                tokenType: tokenData.token_type,
                expiresIn: tokenData.expires_in,
                note: 'App may need Files.ReadWrite.All permission',
              },
            };
          }
        } catch (graphError) { /* Fallback */ }
      }

      return {
        success: true,
        data: {
          message: 'Microsoft Excel 365 credentials are valid',
          tenantId: tenant,
          tokenType: tokenData.token_type,
          expiresIn: tokenData.expires_in,
        },
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message || 'Failed to authenticate with Microsoft Excel 365',
      };
    }
  }
}

export const excelTester = new ExcelTester();
