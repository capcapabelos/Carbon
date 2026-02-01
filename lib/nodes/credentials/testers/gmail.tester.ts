import { BaseTester, type TestResult } from './base';

class GmailTester extends BaseTester {
  service = 'gmail';
  // SOLUCIÓN TS2515: Implementar miembro abstracto
  supportedTypes = ['gmailOAuth2', 'oauth2', 'oAuth2', 'serviceAccount'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    try {
      switch (credentialType) {
        case 'gmailOAuth2':
        case 'oauth2':
        case 'oAuth2':
          return this.testOAuth2(credentials);
        
        case 'serviceAccount':
          return this.testServiceAccount(credentials);
        
        default:
          return { success: false, error: `Unknown credential type: ${credentialType}` };
      }
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
  
  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, accessToken } = credentials;
    
    if (!clientId || !clientSecret) {
      return { success: false, error: 'Client ID and Client Secret are required' };
    }
    
    if (!clientId.includes('.apps.googleusercontent.com')) {
      return { 
        success: false, 
        error: 'Invalid Google Client ID format. Must end with .apps.googleusercontent.com' 
      };
    }
    
    if (accessToken) {
      const response = await fetch('https://www.googleapis.com/gmail/v1/users/me/profile', {
        headers: { 'Authorization': `Bearer ${accessToken}` },
      });
      
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.error?.message || `Authentication failed: ${response.status}`,
        };
      }
      
      const data = await response.json();
      return {
        success: true,
        // SOLUCIÓN TS2353: 'message' no existe, usamos 'data'
        data: { message: `Connected as: ${data.emailAddress}` },
      };
    }
    
    return {
      success: true,
      data: { message: 'OAuth2 credentials configured. Complete authorization flow to test.' },
    };
  }
  
  private async testServiceAccount(credentials: Record<string, any>): Promise<TestResult> {
    const { serviceAccountEmail, privateKey } = credentials;
    
    if (!serviceAccountEmail || !privateKey) {
      return { success: false, error: 'Service Account Email and Private Key are required' };
    }
    
    if (!serviceAccountEmail.includes('@') || !serviceAccountEmail.includes('.iam.gserviceaccount.com')) {
      return { success: false, error: 'Invalid Service Account Email format' };
    }
    
    return {
      success: true,
      data: { message: 'Service Account credentials configured.' },
    };
  }
}

export const gmailTester = new GmailTester();