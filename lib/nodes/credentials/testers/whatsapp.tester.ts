// lib/nodes/credentials/testers/whatsapp.tester.ts

import { BaseTester, type TestResult } from './base';

const WHATSAPP_API_BASE = 'https://graph.facebook.com/v18.0';

class WhatsAppTester extends BaseTester {
  service = 'whatsapp';
  supportedTypes = ['accessToken', 'oAuth2', 'whatsAppApi', 'whatsAppTriggerApi'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    // Para OAuth2 (Trigger API)
    if (credentialType === 'oAuth2' || credentialType === 'whatsAppTriggerApi') {
      return this.testOAuth2(credentials);
    }

    // Para Access Token (API normal)
    return this.testAccessToken(credentials);
  }

  private async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const accessToken = credentials.accessToken;
    const businessAccountId = credentials.businessAccountId;

    if (!accessToken) {
      return {
        success: false,
        error: 'Access Token is required',
      };
    }

    if (!businessAccountId) {
      return {
        success: false,
        error: 'Business Account ID is required',
      };
    }

    try {
      // Verificar el token obteniendo info del business account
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
        if (data.error?.type === 'OAuthException') {
          return {
            success: false,
            error: 'Invalid access token',
          };
        }
        return {
          success: false,
          error: data.error?.message || 'WhatsApp API error',
        };
      }

      return {
        success: true,
        message: 'WhatsApp API credentials are valid',
        data: {
          businessAccountId: data.id,
          businessName: data.name,
          templateNamespace: data.message_template_namespace,
        },
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message || 'Failed to connect to WhatsApp API',
      };
    }
  }

  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const clientId = credentials.clientId;
    const clientSecret = credentials.clientSecret;

    if (!clientId) {
      return {
        success: false,
        error: 'Client ID is required',
      };
    }

    if (!clientSecret) {
      return {
        success: false,
        error: 'Client Secret is required',
      };
    }

    try {
      // Obtener token de aplicación para verificar credenciales
      const response = await fetch(
        'https://graph.facebook.com/v19.0/oauth/access_token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            client_id: clientId,
            client_secret: clientSecret,
            grant_type: 'client_credentials',
          }),
        }
      );

      const data = await response.json();

      if (!response.ok || data.error) {
        return {
          success: false,
          error: data.error?.message || 'Invalid OAuth2 credentials',
        };
      }

      return {
        success: true,
        message: 'WhatsApp OAuth2 credentials are valid',
        data: {
          appTokenType: data.token_type,
          hasAccessToken: !!data.access_token,
        },
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message || 'Failed to verify OAuth2 credentials',
      };
    }
  }
}

export const whatsappTester = new WhatsAppTester();