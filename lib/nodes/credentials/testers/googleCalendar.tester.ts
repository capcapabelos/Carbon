// lib/nodes/credentials/testers/googleCalendar.tester.ts
// Tester para credenciales de Google Calendar

import { BaseTester, type TestResult } from './base';

/**
 * Tester para Google Calendar
 * Verifica que las credenciales OAuth2 funcionen correctamente
 */
export class GoogleCalendarTester extends BaseTester {
  service = 'googleCalendar';
  supportedTypes = ['oauth2'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    // Para OAuth2, verificamos que tengamos un access_token válido
    if (credentialType === 'oauth2') {
      return this.testOAuth2(credentials);
    }

    return {
      success: false,
      error: `Unsupported credential type: ${credentialType}`,
    };
  }

  /**
   * Test OAuth2 credentials
   * Llama a la API de Google Calendar para verificar el token
   */
  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    // Validar campos requeridos
    const validation = this.validateRequired(credentials, ['accessToken']);
    if (!validation.valid) {
      return {
        success: false,
        error: `Missing required field: ${validation.missing}`,
      };
    }

    const { accessToken } = credentials;

    try {
      // Llamar a la API de calendars para verificar el token
      const response = await this.fetchWithTimeout(
        'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1',
        {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
        }
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        
        if (response.status === 401) {
          return {
            success: false,
            error: 'Invalid or expired access token. Please re-authenticate.',
          };
        }

        return {
          success: false,
          error: errorData.error?.message || `API error: ${response.status}`,
        };
      }

      const data = await response.json();

      return {
        success: true,
        data: {
          calendarsCount: data.items?.length || 0,
          message: 'Successfully connected to Google Calendar',
        },
      };

    } catch (error: any) {
      if (error.name === 'AbortError') {
        return {
          success: false,
          error: 'Connection timeout - please try again',
        };
      }

      return {
        success: false,
        error: error.message || 'Failed to connect to Google Calendar',
      };
    }
  }

  /**
   * Test con Client ID y Client Secret (para flujo OAuth inicial)
   * Nota: Este test solo valida formato, el flujo real requiere redirección
   */
  async testClientCredentials(credentials: Record<string, any>): Promise<TestResult> {
    const validation = this.validateRequired(credentials, ['clientId', 'clientSecret']);
    if (!validation.valid) {
      return {
        success: false,
        error: `Missing required field: ${validation.missing}`,
      };
    }

    const { clientId, clientSecret } = credentials;

    // Validar formato de Client ID
    if (!clientId.endsWith('.apps.googleusercontent.com')) {
      return {
        success: false,
        error: 'Invalid Client ID format. Should end with .apps.googleusercontent.com',
      };
    }

    // Validar que el secret no esté vacío
    if (clientSecret.length < 10) {
      return {
        success: false,
        error: 'Client Secret appears to be invalid',
      };
    }

    return {
      success: true,
      data: {
        message: 'Client credentials format is valid. Complete OAuth flow to test connection.',
        requiresOAuth: true,
      },
    };
  }
}

// Singleton export
export const googleCalendarTester = new GoogleCalendarTester();
export default googleCalendarTester;
