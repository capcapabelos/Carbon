// lib/nodes/credentials/testers/aws.tester.ts
// Tester de credenciales para AWS (IAM y Assume Role)

import { BaseTester, type TestResult } from './base';

class AwsTester extends BaseTester {
  service = 'aws';
  supportedTypes = ['aws', 'iam', 'awsAssumeRole', 'assumeRole', 'default'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    try {
      const normalizedType = credentialType.toLowerCase();
      
      if (normalizedType === 'awsassumerole' || normalizedType === 'assumerole') {
        return this.testAssumeRole(credentials);
      }
      
      return this.testIamCredentials(credentials);
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
  
  private async testIamCredentials(credentials: Record<string, any>): Promise<TestResult> {
    const { 
      region, 
      accessKeyId, 
      secretAccessKey,
      temporaryCredentials,
      sessionToken,
      customEndpoints,
    } = credentials;
    
    // Validaciones básicas
    if (!region) {
      return { success: false, error: 'Region is required' };
    }
    
    if (!accessKeyId) {
      return { success: false, error: 'Access Key ID is required' };
    }
    
    if (!secretAccessKey) {
      return { success: false, error: 'Secret Access Key is required' };
    }
    
    // Validar formato de Access Key ID (empieza con AKIA, ASIA, etc.)
    const validPrefixes = ['AKIA', 'ASIA', 'AIDA', 'AROA', 'ANPA', 'ANVA', 'AGPA'];
    const hasValidPrefix = validPrefixes.some(prefix => accessKeyId.startsWith(prefix));
    if (!hasValidPrefix && accessKeyId.length >= 4) {
      // Solo warn, no error - puede ser LocalStack o custom
      console.warn('[AWS Tester] Access Key ID does not have standard AWS prefix');
    }
    
    // Validar longitud mínima
    if (accessKeyId.length < 16) {
      return { success: false, error: 'Access Key ID is too short (min 16 characters)' };
    }
    
    if (secretAccessKey.length < 20) {
      return { success: false, error: 'Secret Access Key is too short (min 20 characters)' };
    }
    
    // Validar session token si temporary credentials está habilitado
    if (temporaryCredentials && !sessionToken) {
      return { success: false, error: 'Session Token is required when using Temporary Credentials' };
    }
    
    // Construir mensaje de éxito
    let successMessage = `AWS IAM credentials configured for region ${region}`;
    if (temporaryCredentials) successMessage += ' (temporary credentials)';
    if (customEndpoints) successMessage += ' (custom endpoints)';
    
    // Extraer account ID del access key si es posible (para AKIA...)
    const accessKeyPrefix = accessKeyId.substring(0, 4);
    
    return {
      success: true,
      data: {
        message: successMessage,
        region,
        accessKeyPrefix,
        temporaryCredentials: !!temporaryCredentials,
        customEndpoints: !!customEndpoints,
      },
    };
  }
  
  private async testAssumeRole(credentials: Record<string, any>): Promise<TestResult> {
    const { 
      region, 
      roleArn, 
      externalId,
      roleSessionName,
      useSystemCredentials,
      stsAccessKeyId,
      stsSecretAccessKey,
      customEndpoints,
    } = credentials;
    
    // Validaciones básicas
    if (!region) {
      return { success: false, error: 'Region is required' };
    }
    
    if (!roleArn) {
      return { success: false, error: 'Role ARN is required' };
    }
    
    // Validar formato de Role ARN
    if (!roleArn.startsWith('arn:aws:iam::')) {
      return { 
        success: false, 
        error: 'Role ARN must start with arn:aws:iam::' 
      };
    }
    
    // Validar que el ARN tenga el formato correcto
    const arnParts = roleArn.split(':');
    if (arnParts.length < 6) {
      return { 
        success: false, 
        error: 'Invalid Role ARN format. Expected: arn:aws:iam::ACCOUNT_ID:role/ROLE_NAME' 
      };
    }
    
    if (!roleSessionName) {
      return { success: false, error: 'Role Session Name is required' };
    }
    
    // Si no usa system credentials, validar las credenciales STS
    if (!useSystemCredentials) {
      if (!stsAccessKeyId) {
        return { success: false, error: 'STS Access Key ID is required when not using system credentials' };
      }
      if (!stsSecretAccessKey) {
        return { success: false, error: 'STS Secret Access Key is required when not using system credentials' };
      }
    }
    
    // Extraer account ID del ARN
    const accountId = arnParts[4] || 'unknown';
    const roleName = arnParts[5]?.replace('role/', '') || 'unknown';
    
    // Construir mensaje de éxito
    let successMessage = `AWS Assume Role configured for ${roleName} in account ${accountId} (${region})`;
    if (useSystemCredentials) successMessage += ' (using system credentials)';
    if (externalId) successMessage += ' (with external ID)';
    if (customEndpoints) successMessage += ' (custom endpoints)';
    
    return {
      success: true,
      data: {
        message: successMessage,
        region,
        accountId,
        roleName,
        roleSessionName,
        hasExternalId: !!externalId,
        useSystemCredentials: !!useSystemCredentials,
        customEndpoints: !!customEndpoints,
      },
    };
  }
}

export const awsTester = new AwsTester();
