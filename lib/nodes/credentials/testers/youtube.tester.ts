// lib/nodes/credentials/testers/youtube.tester.ts
// Tester de credenciales para YouTube

import { BaseTester, TestResult } from './base';

export class YouTubeTester extends BaseTester {
  service = 'youtube';
  supportedTypes = ['youTubeOAuth2Api', 'oauth2'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    
    switch (normalizedType) {
      case 'oauth2':
        return this.testOAuth2(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }
  
  private normalizeCredentialType(type: string): string {
    if (type === 'youTubeOAuth2Api' || type === 'oauth2') return 'oauth2';
    return type;
  }
  
  /**
   * Test OAuth2 credentials
   * Requires an access token to fully test, but we can validate the format
   */
  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, accessToken, refreshToken } = credentials;
    
    // Validate required fields
    if (!clientId || !clientSecret) {
      return { success: false, error: 'Client ID and Client Secret are required' };
    }
    
    // Validate Google Client ID format
    if (!clientId.includes('.apps.googleusercontent.com')) {
      return { success: false, error: 'Invalid Google Client ID format' };
    }
    
    // If we have an access token, try to verify it
    if (accessToken) {
      try {
        const response = await this.fetchWithTimeout(
          'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
          {
            headers: {
              'Authorization': `Bearer ${accessToken}`,
              'Accept': 'application/json',
            },
          }
        );

        if (!response.ok) {
          if (response.status === 401) {
            // Token might be expired, but credentials format is valid
            if (refreshToken) {
              return {
                success: true,
                data: {
                  message: 'Access token expired but refresh token available. Credentials are valid.',
                  needsRefresh: true,
                  clientId: clientId.substring(0, 20) + '...',
                },
              };
            }
            return { success: false, error: 'Access token expired and no refresh token available' };
          }
          if (response.status === 403) {
            return { success: false, error: 'Access forbidden - check YouTube API is enabled in Google Cloud Console' };
          }
          return { success: false, error: `YouTube API error: ${response.status}` };
        }

        const data = await response.json();
        const channel = data.items?.[0];

        return {
          success: true,
          data: {
            authenticated: true,
            channel: channel ? {
              id: channel.id,
              title: channel.snippet?.title,
              description: channel.snippet?.description?.substring(0, 100),
              thumbnailUrl: channel.snippet?.thumbnails?.default?.url,
            } : null,
            message: channel 
              ? `Connected to channel: ${channel.snippet?.title}`
              : 'Authenticated successfully (no channel found)',
          },
        };

      } catch (error: any) {
        if (error.name === 'AbortError') {
          return { success: false, error: 'Connection timeout' };
        }
        return { success: false, error: `Connection error: ${error.message}` };
      }
    }
    
    // No access token, just validate format
    return {
      success: true,
      data: {
        message: 'OAuth2 credentials format is valid. Complete OAuth flow to get access token.',
        clientId: clientId.substring(0, 20) + '...',
        hasAccessToken: false,
        hasRefreshToken: !!refreshToken,
      },
    };
  }
}

export const youtubeTester = new YouTubeTester();
