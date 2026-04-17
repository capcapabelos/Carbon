import { BaseTester, type TestResult } from './base';

class DynamicsTester extends BaseTester {
  service = 'dynamics';
  supportedTypes = ['oauth2', 'oAuth2', 'microsoftDynamicsOAuth2Api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, tenantId, subdomain, region } = credentials;

    if (!clientId) {
      return { success: false, error: 'Client ID is required' };
    }

    if (!clientSecret) {
      return { success: false, error: 'Client Secret is required' };
    }

    const tenant = tenantId || 'common';

    // Construir la URL de Dynamics basada en subdomain y región
    let dynamicsUrl: string;
    if (subdomain) {
      const regionSuffix = region || 'crm';
      dynamicsUrl = `https://${subdomain}.${regionSuffix}.dynamics.com`;
    } else {
      dynamicsUrl = 'https://org.crm.dynamics.com';
    }

    try {
      // Obtener token de acceso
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
            scope: `${dynamicsUrl}/.default`,
          }),
        }
      );

      if (!tokenResponse.ok) {
        const errorData = await tokenResponse.json().catch(() => ({}));

        if (tokenResponse.status === 400) {
          if (errorData.error === 'invalid_resource' || errorData.error_description?.includes('resource')) {
            return {
              success: false,
              error: `Invalid Dynamics CRM subdomain "${subdomain}". Verify the organization URL.`,
            };
          }
          return {
            success: false,
            error: errorData.error_description || 'Invalid client credentials',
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

      // Intentar llamar a WhoAmI para verificar acceso
      if (subdomain && tokenData.access_token) {
        try {
          const apiResponse = await fetch(
            `${dynamicsUrl}/api/data/v9.2/WhoAmI`,
            {
              headers: {
                'Authorization': `Bearer ${tokenData.access_token}`,
                'Accept': 'application/json',
                'OData-MaxVersion': '4.0',
                'OData-Version': '4.0',
              },
            }
          );

          if (apiResponse.ok) {
            const whoAmI = await apiResponse.json();
            return {
              success: true,
              data: {
                message: 'Microsoft Dynamics CRM credentials are valid',
                organizationUrl: dynamicsUrl,
                userId: whoAmI.UserId,
                businessUnitId: whoAmI.BusinessUnitId,
                organizationId: whoAmI.OrganizationId,
              },
            };
          }

          if (apiResponse.status === 401 || apiResponse.status === 403) {
            return {
              success: true,
              data: {
                message: 'Azure AD authentication successful',
                organizationUrl: dynamicsUrl,
                tokenType: tokenData.token_type,
                note: 'API access may require additional permissions in Azure AD',
              },
            };
          }
        } catch (apiError: any) {
          return {
            success: true,
            data: {
              message: 'Azure AD authentication successful',
              organizationUrl: dynamicsUrl,
              tokenType: tokenData.token_type,
            },
          };
        }
      }

      return {
        success: true,
        data: {
          message: 'Microsoft Dynamics CRM credentials are valid',
          organizationUrl: dynamicsUrl,
          tokenType: tokenData.token_type,
          expiresIn: tokenData.expires_in,
        },
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message || 'Failed to authenticate with Microsoft Dynamics CRM',
      };
    }
  }
}

export const dynamicsTester = new DynamicsTester();
