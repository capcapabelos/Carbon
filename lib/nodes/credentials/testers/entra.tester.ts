import { BaseTester, type TestResult } from './base';

class EntraTester extends BaseTester {
  service = 'entra';
  supportedTypes = ['oauth2', 'oAuth2', 'microsoftEntraOAuth2Api'];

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
      // Obtener token de acceso usando Microsoft Graph scope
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
            return {
              success: false,
              error: 'Invalid Client ID or Client Secret',
            };
          }
          return {
            success: false,
            error: errorData.error_description || 'Invalid credentials',
          };
        }

        if (tokenResponse.status === 401) {
          return {
            success: false,
            error: 'Authentication failed - check Client ID and Secret',
          };
        }

        return {
          success: false,
          error: errorData.error_description || `Azure AD error (${tokenResponse.status})`,
        };
      }

      const tokenData = await tokenResponse.json();

      // Intentar obtener información de la organización
      if (tokenData.access_token) {
        try {
          const orgResponse = await fetch(
            'https://graph.microsoft.com/v1.0/organization',
            {
              headers: {
                'Authorization': `Bearer ${tokenData.access_token}`,
                'Content-Type': 'application/json',
              },
            }
          );

          if (orgResponse.ok) {
            const orgData = await orgResponse.json();
            const org = orgData.value?.[0];

            return {
              success: true,
              data: {
                message: 'Microsoft Entra ID credentials are valid',
                tenantId: org?.id || tenant,
                displayName: org?.displayName,
                verifiedDomains: org?.verifiedDomains?.map((d: any) => d.name).slice(0, 3),
                tokenType: tokenData.token_type,
                expiresIn: tokenData.expires_in,
              },
            };
          }

          if (orgResponse.status === 403) {
            return {
              success: true,
              data: {
                message: 'Microsoft Entra ID authentication successful',
                tenantId: tenant,
                tokenType: tokenData.token_type,
                expiresIn: tokenData.expires_in,
                note: 'App needs Organization.Read.All for full details',
              },
            };
          }
        } catch (graphError) {
          // Fallback a éxito general
        }
      }

      return {
        success: true,
        data: {
          message: 'Microsoft Entra ID credentials are valid',
          tenantId: tenant,
          tokenType: tokenData.token_type,
          expiresIn: tokenData.expires_in,
        },
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message || 'Failed to authenticate with Microsoft Entra ID',
      };
    }
  }
}

export const entraTester = new EntraTester();
