// hooks/useIntegrationStatus.ts
/**
 * Hook para obtener el estado de TODAS las integraciones
 * 
 * v2.0: Alineación de 'meta' (antes 'facebook') con IntegrationRegistry
 * 
 * Lee del endpoint /api/integrations/status/all que consulta:
 * - api_connections → OAuth services (8)
 * - user_credentials → Credential services (6 databases)
 */

import { useState, useEffect, useCallback, useMemo } from 'react';

// ============================================================================
// TYPES
// ============================================================================

export type ConnectionStatus = 'connected' | 'disconnected' | 'error' | 'pending' | 'loading';

export interface IntegrationStatus {
  connected: ConnectionStatus;
  workspace?: string;
  lastUsed?: Date | null;
  expiresAt?: Date | null;
  isLoading: boolean;
  error?: string | null;
  credentialType?: string;
  credentialId?: string;  // For databases - enables table selector
}

interface APIStatusResponse {
  connected: string;
  lastUsed: string | null;
  expiresAt: string | null;
  error?: string;
  credentialType?: string;
  credentialId?: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

// OAuth services (api_connections) - 8 nativas
// ✅ Cambiado 'facebook' → 'meta' para alinear con IntegrationRegistry
const OAUTH_SERVICES = ['gmail', 'shopify', 'notion', 'meta', 'drive', 'outlook', 'calendar', 'slack'] as const;

// Credential services (user_credentials) - 6 databases
const CREDENTIAL_SERVICES = ['oracle', 'mysql', 'postgresql', 'supabase', 'sqlserver', 'dynamodb'] as const;

// ============================================================================
// HELPER
// ============================================================================

const createDefaultStatus = (isLoading = true): IntegrationStatus => ({
  connected: isLoading ? 'loading' : 'disconnected',
  isLoading,
  lastUsed: null,
  expiresAt: null,
  error: null,
});

// ============================================================================
// HOOK
// ============================================================================

export function useIntegrationStatus(userId: string | null | undefined) {
  // OAuth services
  const [gmail, setGmail] = useState<IntegrationStatus>(createDefaultStatus());
  const [shopify, setShopify] = useState<IntegrationStatus>(createDefaultStatus());
  const [notion, setNotion] = useState<IntegrationStatus>(createDefaultStatus());
  const [meta, setMeta] = useState<IntegrationStatus>(createDefaultStatus());  // ✅ Renombrado de 'facebook'
  const [drive, setDrive] = useState<IntegrationStatus>(createDefaultStatus());
  const [microsoft, setMicrosoft] = useState<IntegrationStatus>(createDefaultStatus());
  const [calendar, setCalendar] = useState<IntegrationStatus>(createDefaultStatus());
  const [slack, setSlack] = useState<IntegrationStatus>(createDefaultStatus());

  // Credential services (databases)
  const [oracle, setOracle] = useState<IntegrationStatus>(createDefaultStatus());
  const [mysql, setMysql] = useState<IntegrationStatus>(createDefaultStatus());
  const [postgresql, setPostgresql] = useState<IntegrationStatus>(createDefaultStatus());
  const [supabaseDb, setSupabaseDb] = useState<IntegrationStatus>(createDefaultStatus());
  const [sqlserver, setSqlserver] = useState<IntegrationStatus>(createDefaultStatus());
  const [dynamodb, setDynamodb] = useState<IntegrationStatus>(createDefaultStatus());

  const [refreshCount, setRefreshCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);

  // Mapping de setters
  // ✅ Cambiado 'facebook' → 'meta'
  const setterMap: Record<string, React.Dispatch<React.SetStateAction<IntegrationStatus>>> = {
    gmail: setGmail,
    shopify: setShopify,
    notion: setNotion,
    meta: setMeta,  // ✅ Cambiado
    drive: setDrive,
    outlook: setMicrosoft,  // API devuelve 'outlook', mapeamos a 'microsoft'
    calendar: setCalendar,
    slack: setSlack,
    oracle: setOracle,
    mysql: setMysql,
    postgresql: setPostgresql,
    supabase: setSupabaseDb,
    sqlserver: setSqlserver,
    dynamodb: setDynamodb,
  };

  const refetch = useCallback(() => {
    setRefreshCount(prev => prev + 1);
  }, []);

  // Reset cuando no hay userId
  useEffect(() => {
    if (!userId) {
      Object.values(setterMap).forEach(setter => {
        setter(createDefaultStatus(false));
      });
      setIsLoading(false);
    }
  }, [userId]);

  // Fetch all statuses
  useEffect(() => {
    if (!userId) return;

    const fetchAllStatuses = async () => {
      setIsLoading(true);
      
      // Set all to loading
      Object.values(setterMap).forEach(setter => {
        setter(prev => ({ ...prev, connected: 'loading', isLoading: true }));
      });

      try {
        const res = await fetch(`/api/integrations/status/all?userId=${userId}`);
        
        if (!res.ok) {
          throw new Error(`HTTP error! status: ${res.status}`);
        }
        
        const data: Record<string, APIStatusResponse> = await res.json();

        // Process each service
        for (const [service, status] of Object.entries(data)) {
          const setter = setterMap[service];
          if (!setter) continue;

          setter({
            connected: status.connected as ConnectionStatus,
            lastUsed: status.lastUsed ? new Date(status.lastUsed) : null,
            expiresAt: status.expiresAt ? new Date(status.expiresAt) : null,
            error: status.error || null,
            credentialType: status.credentialType,
            credentialId: status.credentialId,
            isLoading: false,
          });
        }

      } catch (error: any) {
        console.error('[useIntegrationStatus] Error:', error);
        
        const errorStatus: IntegrationStatus = {
          connected: 'error',
          isLoading: false,
          error: error.message || 'Error fetching status',
        };
        
        Object.values(setterMap).forEach(setter => {
          setter(errorStatus);
        });
      } finally {
        setIsLoading(false);
      }
    };

    fetchAllStatuses();
  }, [userId, refreshCount]);

  // Stats
  // ✅ Cambiado 'facebook' → 'meta'
  const stats = useMemo(() => {
    const oauthStates = [gmail, shopify, notion, meta, drive, microsoft, calendar, slack];
    const dbStates = [oracle, mysql, postgresql, supabaseDb, sqlserver, dynamodb];
    
    const oauthConnected = oauthStates.filter(s => s.connected === 'connected').length;
    const databasesConnected = dbStates.filter(s => s.connected === 'connected').length;

    return {
      oauthConnected,
      databasesConnected,
      totalConnected: oauthConnected + databasesConnected,
      oauthTotal: OAUTH_SERVICES.length,
      databasesTotal: CREDENTIAL_SERVICES.length,
    };
  }, [gmail, shopify, notion, meta, drive, microsoft, calendar, slack, 
      oracle, mysql, postgresql, supabaseDb, sqlserver, dynamodb]);

  // Helper functions
  // ✅ Cambiado 'facebook' → 'meta'
  const isConnected = useCallback((service: string): boolean => {
    const statusMap: Record<string, IntegrationStatus> = {
      gmail, shopify, notion, meta, drive, 
      outlook: microsoft, microsoft, calendar, slack,
      oracle, mysql, postgresql, supabase: supabaseDb, sqlserver, dynamodb,
    };
    return statusMap[service]?.connected === 'connected';
  }, [gmail, shopify, notion, meta, drive, microsoft, calendar, slack,
      oracle, mysql, postgresql, supabaseDb, sqlserver, dynamodb]);

  const getStatus = useCallback((service: string): IntegrationStatus => {
    const statusMap: Record<string, IntegrationStatus> = {
      gmail, shopify, notion, meta, drive, 
      outlook: microsoft, microsoft, calendar, slack,
      oracle, mysql, postgresql, supabase: supabaseDb, sqlserver, dynamodb,
    };
    return statusMap[service] || createDefaultStatus(false);
  }, [gmail, shopify, notion, meta, drive, microsoft, calendar, slack,
      oracle, mysql, postgresql, supabaseDb, sqlserver, dynamodb]);

  return {
    // OAuth services
    gmail,
    shopify,
    notion,
    meta,  // ✅ Cambiado de 'facebook'
    drive,
    microsoft,
    calendar,
    slack,
    
    // Credential services (databases)
    oracle,
    mysql,
    postgresql,
    supabase: supabaseDb,
    sqlserver,
    dynamodb,
    
    // Helpers
    refetch,
    isLoading,
    stats,
    isConnected,
    getStatus,
  };
}

export type UseIntegrationStatusReturn = ReturnType<typeof useIntegrationStatus>;