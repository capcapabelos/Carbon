// lib/credentials/testers/git.tester.ts
// Tester de credenciales para Git
// Nota: Git no tiene API HTTP - las credenciales son para comandos CLI

import { BaseTester, TestResult } from './base';

export class GitTester extends BaseTester {
  service = 'git';
  supportedTypes = ['gitPassword', 'git_password', 'password', 'ssh'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    
    switch (normalizedType) {
      case 'password':
        return this.testPassword(credentials);
      case 'ssh':
        return this.testSSH(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }
  
  private normalizeCredentialType(type: string): string {
    if (type === 'gitPassword' || type === 'git_password' || type === 'password') return 'password';
    if (type === 'ssh' || type === 'sshKey') return 'ssh';
    return type;
  }
  
  private async testPassword(credentials: Record<string, any>): Promise<TestResult> {
    const username = credentials.username;
    const password = credentials.password || credentials.token;
    
    if (!username) {
      return { success: false, error: 'Username is required' };
    }
    
    if (!password) {
      return { success: false, error: 'Password or token is required' };
    }

    // Git credentials no se pueden testear directamente sin un repositorio
    // Pero podemos intentar autenticarnos contra GitHub/GitLab API si parece un token
    
    // Detectar si parece un token de GitHub
    if (password.startsWith('ghp_') || password.startsWith('github_pat_')) {
      return this.testGitHubToken(username, password);
    }
    
    // Detectar si parece un token de GitLab (glpat-)
    if (password.startsWith('glpat-')) {
      return this.testGitLabToken(password);
    }

    // Para credenciales genéricas, solo validamos el formato
    return {
      success: true,
      data: {
        message: 'Credentials saved. These will be used to authenticate with your Git remote server (GitHub, GitLab, Bitbucket, etc.) when performing push, pull, fetch, or clone operations on private repositories.',
        username: username,
        tokenType: this.detectTokenType(password),
        note: 'Tip: If you already have GitHub or GitLab credentials configured, you can use those instead.',
      },
    };
  }
  
  private async testGitHubToken(username: string, token: string): Promise<TestResult> {
    try {
      const response = await this.fetchWithTimeout('https://api.github.com/user', {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/vnd.github.v3+json',
          'User-Agent': 'n8n-credential-tester',
        },
      });

      if (!response.ok) {
        return { 
          success: false, 
          error: `GitHub token validation failed: ${response.status}` 
        };
      }

      const user = await response.json();
      
      return {
        success: true,
        data: {
          message: 'GitHub Personal Access Token is valid',
          username: username,
          tokenType: 'GitHub PAT',
          verifiedUser: user.login,
        },
      };
    } catch (error: any) {
      return { 
        success: false, 
        error: `Token validation failed: ${error.message}` 
      };
    }
  }
  
  private async testGitLabToken(token: string): Promise<TestResult> {
    try {
      const response = await this.fetchWithTimeout('https://gitlab.com/api/v4/user', {
        headers: {
          'PRIVATE-TOKEN': token,
        },
      });

      if (!response.ok) {
        return { 
          success: false, 
          error: `GitLab token validation failed: ${response.status}` 
        };
      }

      const user = await response.json();
      
      return {
        success: true,
        data: {
          message: 'GitLab Personal Access Token is valid',
          tokenType: 'GitLab PAT',
          verifiedUser: user.username,
        },
      };
    } catch (error: any) {
      return { 
        success: false, 
        error: `Token validation failed: ${error.message}` 
      };
    }
  }
  
  private testSSH(credentials: Record<string, any>): Promise<TestResult> {
    const privateKey = credentials.privateKey || credentials.sshKey;
    
    if (!privateKey) {
      return Promise.resolve({ 
        success: false, 
        error: 'SSH Private Key is required' 
      });
    }
    
    // Validar formato de clave SSH
    const isValidFormat = 
      privateKey.includes('-----BEGIN') && 
      privateKey.includes('-----END') &&
      (privateKey.includes('RSA PRIVATE KEY') || 
       privateKey.includes('OPENSSH PRIVATE KEY') ||
       privateKey.includes('EC PRIVATE KEY'));
    
    if (!isValidFormat) {
      return Promise.resolve({ 
        success: false, 
        error: 'Invalid SSH private key format' 
      });
    }
    
    return Promise.resolve({
      success: true,
      data: {
        message: 'SSH key format is valid. Full validation requires a git operation.',
        keyType: this.detectSSHKeyType(privateKey),
      },
    });
  }
  
  private detectTokenType(token: string): string {
    if (token.startsWith('ghp_')) return 'GitHub PAT (classic)';
    if (token.startsWith('github_pat_')) return 'GitHub PAT (fine-grained)';
    if (token.startsWith('glpat-')) return 'GitLab PAT';
    if (token.startsWith('gho_')) return 'GitHub OAuth Token';
    if (token.startsWith('ghu_')) return 'GitHub User-to-Server Token';
    if (token.length > 50) return 'Possible API Token';
    return 'Password or Unknown Token';
  }
  
  private detectSSHKeyType(key: string): string {
    if (key.includes('RSA PRIVATE KEY')) return 'RSA';
    if (key.includes('EC PRIVATE KEY')) return 'ECDSA';
    if (key.includes('OPENSSH PRIVATE KEY')) return 'OpenSSH (Ed25519 or other)';
    return 'Unknown';
  }
}

export const gitTester = new GitTester();
