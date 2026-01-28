// hooks/useCredentials.ts
// Hook para gestionar credenciales del usuario

import { useState, useCallback, useEffect } from 'react';
import { useAuth } from '@clerk/nextjs';

// ============================================================================
// TYPES
// ============================================================================

export interface Credential {
  id: string;
  service_type: string;
  credential_type: string;
  hasCredentials: boolean;
  created_at: string;
  updated_at: string;
}

export interface CredentialTestResult {
  success: boolean;
  error?: string;
  data?: any;
}

export interface UseCredentialsOptions {
  serviceType?: string;
  autoFetch?: boolean;
}

export interface UseCredentialsReturn {
  credentials: Credential[];
  isLoading: boolean;
  error: string | null;
  
  // Actions
  fetchCredentials: (serviceType?: string) => Promise<Credential[]>;
  saveCredentials: (serviceType: string, credentialType: string, credentials: Record<string, any>) => Promise<boolean>;
  testCredentials: (serviceType: string, credentialType: string, credentials: Record<string, any>) => Promise<CredentialTestResult>;
  deleteCredentials: (serviceType: string, credentialType: string) => Promise<boolean>;
  
  // Helpers
  hasCredentialsFor: (serviceType: string, credentialType?: string) => boolean;
  getCredential: (serviceType: string, credentialType?: string) => Credential | undefined;
}

// ============================================================================
// HELPER: Normalizar serviceType
// n8n-nodes-base.discord → discord
// ============================================================================

function normalizeServiceType(rawServiceType: string): string {
  if (!rawServiceType) return '';
  
  // Si viene como n8n-nodes-base.xxx, extraer xxx
  if (rawServiceType.includes('.')) {
    const parts = rawServiceType.split('.');
    return parts[parts.length - 1].toLowerCase();
  }
  
  return rawServiceType.toLowerCase();
}

// ============================================================================
// HOOK
// ============================================================================

export function useCredentials(options: UseCredentialsOptions = {}): UseCredentialsReturn {
  const { serviceType: rawServiceType, autoFetch = true } = options;
  const serviceType = normalizeServiceType(rawServiceType || '');
  const { userId } = useAuth();
  
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ============================================================================
  // FETCH CREDENTIALS
  // ============================================================================
  
  const fetchCredentials = useCallback(async (forService?: string): Promise<Credential[]> => {
    if (!userId) {
      setError('User not authenticated');
      return [];
    }

    setIsLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      const svc = normalizeServiceType(forService || serviceType);
      if (svc) {
        params.set('serviceType', svc);
      }

      const response = await fetch(`/api/credentials?${params.toString()}`, {
        headers: {
          'X-User-Id': userId,
        },
      });

      const result = await response.json();

      if (!result.success) {
        throw new Error(result.error || 'Failed to fetch credentials');
      }

      setCredentials(result.data);
      return result.data;

    } catch (err: any) {
      setError(err.message);
      return [];
    } finally {
      setIsLoading(false);
    }
  }, [userId, serviceType]);

  // ============================================================================
  // SAVE CREDENTIALS
  // ============================================================================
  
  const saveCredentials = useCallback(async (
    svcType: string,
    credType: string,
    creds: Record<string, any>
  ): Promise<boolean> => {
    if (!userId) {
      setError('User not authenticated');
      return false;
    }

    const normalizedSvc = normalizeServiceType(svcType);
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/credentials', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': userId,
        },
        body: JSON.stringify({
          serviceType: normalizedSvc,
          credentialType: credType,
          credentials: creds,
        }),
      });

      const result = await response.json();

      if (!result.success) {
        throw new Error(result.error || 'Failed to save credentials');
      }

      // Actualizar estado local
      setCredentials(prev => {
        const existingIndex = prev.findIndex(
          c => c.service_type === normalizedSvc && c.credential_type === credType
        );
        
        if (existingIndex >= 0) {
          const updated = [...prev];
          updated[existingIndex] = result.data;
          return updated;
        }
        
        return [...prev, result.data];
      });

      return true;

    } catch (err: any) {
      setError(err.message);
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  // ============================================================================
  // TEST CREDENTIALS
  // ============================================================================
  
  const testCredentials = useCallback(async (
    svcType: string,
    credType: string,
    creds: Record<string, any>
  ): Promise<CredentialTestResult> => {
    const normalizedSvc = normalizeServiceType(svcType);
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/credentials/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          serviceType: normalizedSvc,
          credentialType: credType,
          credentials: creds,
        }),
      });

      const result = await response.json();
      return result;

    } catch (err: any) {
      return { success: false, error: err.message };
    } finally {
      setIsLoading(false);
    }
  }, []);

  // ============================================================================
  // DELETE CREDENTIALS
  // ============================================================================
  
  const deleteCredentials = useCallback(async (
    svcType: string,
    credType: string
  ): Promise<boolean> => {
    if (!userId) {
      setError('User not authenticated');
      return false;
    }

    const normalizedSvc = normalizeServiceType(svcType);
    setIsLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams({
        serviceType: normalizedSvc,
        credentialType: credType,
      });

      const response = await fetch(`/api/credentials?${params.toString()}`, {
        method: 'DELETE',
        headers: {
          'X-User-Id': userId,
        },
      });

      const result = await response.json();

      if (!result.success) {
        throw new Error(result.error || 'Failed to delete credentials');
      }

      // Actualizar estado local
      setCredentials(prev => 
        prev.filter(c => !(c.service_type === normalizedSvc && c.credential_type === credType))
      );

      return true;

    } catch (err: any) {
      setError(err.message);
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  // ============================================================================
  // HELPERS
  // ============================================================================
  
  const hasCredentialsFor = useCallback((svcType: string, credType?: string): boolean => {
    const normalizedSvc = normalizeServiceType(svcType);
    return credentials.some(c => 
      c.service_type === normalizedSvc && 
      (credType ? c.credential_type === credType : true) &&
      c.hasCredentials
    );
  }, [credentials]);

  const getCredential = useCallback((svcType: string, credType?: string): Credential | undefined => {
    const normalizedSvc = normalizeServiceType(svcType);
    return credentials.find(c => 
      c.service_type === normalizedSvc && 
      (credType ? c.credential_type === credType : true)
    );
  }, [credentials]);

  // ============================================================================
  // AUTO FETCH
  // ============================================================================
  
  useEffect(() => {
    if (autoFetch && userId) {
      fetchCredentials();
    }
  }, [autoFetch, userId, fetchCredentials]);

  return {
    credentials,
    isLoading,
    error,
    fetchCredentials,
    saveCredentials,
    testCredentials,
    deleteCredentials,
    hasCredentialsFor,
    getCredential,
  };
}

export default useCredentials;