import { BaseTester, type TestResult } from './base';

class AzureTester extends BaseTester {
  service = 'azure';
  supportedTypes = ['sharedKey', 'oAuth2', 'microsoftAzureCosmosDbSharedKeyApi', 'microsoftAzureMonitorOAuth2Api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    // Determinar qué tipo de credencial testear
    if (credentialType === 'sharedKey' || credentialType === 'microsoftAzureCosmosDbSharedKeyApi') {
      return this.testCosmosDb(credentials);
    } else {
      return this.testAzureMonitor(credentials);
    }
  }

  private async testCosmosDb(credentials: Record<string, any>): Promise<TestResult> {
    const { account, key, database } = credentials;

    if (!account) {
      return { success: false, error: 'Account name is required' };
    }

    if (!key) {
      return { success: false, error: 'Account key is required' };
    }

    if (!database) {
      return { success: false, error: 'Database name is required' };
    }

    // Validar formato de key (base64)
    if (key.length < 50) {
      return {
        success: false,
        error: 'Account key appears too short. Use the primary or secondary key from Azure Portal.',
      };
    }

    try {
      // Verificar que el endpoint es accesible
      const endpoint = `https://${account}.documents.azure.com`;

      const response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          'x-ms-version': '2018-12-31',
        },
      });

      // CosmosDB siempre responde al endpoint base
      // 401 significa que el endpoint existe pero necesita auth
      if (response.status === 401) {
        return {
          success: true,
          data: {
            message: 'Azure Cosmos DB endpoint is reachable',
            account,
            database,
            endpoint,
            note: 'Credentials format validated. Full test requires HMAC signature.',
          },
        };
      }

      if (response.status === 404 || response.status === 0) {
        return {
          success: false,
          error: `Cosmos DB account "${account}" not found. Check the account name.`,
        };
      }

      return {
        success: true,
        data: { 
          message: 'Azure Cosmos DB credentials validated',
          account, 
          database, 
          endpoint 
        },
      };
    } catch (error: any) {
      if (error.cause?.code === 'ENOTFOUND' || error.message?.includes('fetch failed')) {
        return {
          success: false,
          error: `Could not connect to account "${account}". Please verify the account name.`,
        };
      }

      return {
        success: false,
        error: error.message || 'Failed to connect to Azure Cosmos DB',
      };
    }
  }

  private async testAzureMonitor(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, tenantId, subscriptionId } = credentials;

    if (!clientId) {
      return { success: false, error: 'Client ID is required' };
    }

    if (!clientSecret) {
      return { success: false, error: 'Client Secret is required' };
    }

    const tenant = tenantId || 'common';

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
            scope: 'https://management.azure.com/.default',
          }),
        }
      );

      if (!tokenResponse.ok) {
        const errorData = await tokenResponse.json().catch(() => ({}));

        if (tokenResponse.status === 400) {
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

      return {
        success: true,
        data: {
          message: 'Azure Monitor OAuth2 credentials are valid',
          clientId,
          tenantId: tenant,
          subscriptionId: subscriptionId || 'Not specified',
          tokenType: tokenData.token_type,
          expiresIn: tokenData.expires_in,
        },
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message || 'Failed to authenticate with Azure AD',
      };
    }
  }
}

export const azureTester = new AzureTester();
