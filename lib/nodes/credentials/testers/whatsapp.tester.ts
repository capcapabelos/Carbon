import { BaseTester, type TestResult } from './base';

const WHATSAPP_API_BASE = 'https://graph.facebook.com/v18.0';

class WhatsAppTester extends BaseTester {
  service = 'whatsapp';
  supportedTypes = ['accessToken', 'oAuth2', 'whatsAppApi', 'whatsAppTriggerApi'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    if (credentialType === 'oAuth2' || credentialType === 'whatsAppTriggerApi') {
      return this.testOAuth2(credentials);
    }
    return this.testAccessToken(credentials);
  }

  private async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const { accessToken, businessAccountId } = credentials;

    if (!accessToken || !businessAccountId) {
      return { success: false, error: 'Access Token and Business Account ID are required' };
    }

    try {
      const response = await fetch(
        `${WHATSAPP_API_BASE}/${businessAccountId}?fields=name,id,message_template_namespace`,
        {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
        }
      );

      const data = await response.json();

      if (!response.ok) {
        return { success: false, error: data.error?.message || 'WhatsApp API error' };
      }

      return {
        success: true,
        // SOLUCIÓN TS2353
        data: {
          message: 'WhatsApp API credentials are valid',
          businessAccountId: data.id,
          businessName: data.name,
        },
      };
    } catch (error: any) {
      return { success: false, error: error.message || 'Failed to connect to WhatsApp' };
    }
  }

  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret } = credentials;

    if (!clientId || !clientSecret) return { success: false, error: 'Client ID and Secret are required' };

    try {
      const response = await fetch('https://graph.facebook.com/v19.0/oauth/access_token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'client_credentials',
        }),
      });

      const data = await response.json();

      if (!response.ok || data.error) {
        return { success: false, error: data.error?.message || 'Invalid OAuth2 credentials' };
      }

      return {
        success: true,
        data: {
          message: 'WhatsApp OAuth2 credentials are valid',
          appTokenType: data.token_type,
        },
      };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
}

export const whatsappTester = new WhatsAppTester();
