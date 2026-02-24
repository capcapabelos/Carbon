// hooks/useIntegrationStatus.ts
/**
 * Hook para obtener el estado de TODAS las integraciones
 * 
 * v3.1: +Excel, +Azure
 * v3.0: +Box, +Cloudflare, +HubSpot, +Figma
 * 
 * Lee del endpoint /api/integrations/status/all que consulta:
 * - api_connections → OAuth services (9: 8 originales + box)
 * - user_credentials → Credential services (11: 6 databases + cloudflare, hubspot, figma + excel, azure)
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
  credentialId?: string;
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

// OAuth services (api_connections)
const OAUTH_SERVICES = [
  'gmail', 'shopify', 'notion', 'meta', 'drive', 'outlook', 'calendar', 'slack',
  'box',
] as const;

// Credential services (user_credentials)
const CREDENTIAL_SERVICES = [
  'oracle', 'mysql', 'postgresql', 'supabase', 'sqlserver', 'dynamodb',
  'cloudflare', 'hubspot', 'figma',
  'excel', 'azure',  // 🆕 v3.1
] as const;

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
  // ── OAuth services ──
  const [gmail, setGmail] = useState<IntegrationStatus>(createDefaultStatus());
  const [shopify, setShopify] = useState<IntegrationStatus>(createDefaultStatus());
  const [notion, setNotion] = useState<IntegrationStatus>(createDefaultStatus());
  const [meta, setMeta] = useState<IntegrationStatus>(createDefaultStatus());
  const [drive, setDrive] = useState<IntegrationStatus>(createDefaultStatus());
  const [microsoft, setMicrosoft] = useState<IntegrationStatus>(createDefaultStatus());
  const [calendar, setCalendar] = useState<IntegrationStatus>(createDefaultStatus());
  const [slack, setSlack] = useState<IntegrationStatus>(createDefaultStatus());

  // OAuth redirect services
  const [box, setBox] = useState<IntegrationStatus>(createDefaultStatus());

  // ── Credential services (databases) ──
  const [oracle, setOracle] = useState<IntegrationStatus>(createDefaultStatus());
  const [mysql, setMysql] = useState<IntegrationStatus>(createDefaultStatus());
  const [postgresql, setPostgresql] = useState<IntegrationStatus>(createDefaultStatus());
  const [supabaseDb, setSupabaseDb] = useState<IntegrationStatus>(createDefaultStatus());
  const [sqlserver, setSqlserver] = useState<IntegrationStatus>(createDefaultStatus());
  const [dynamodb, setDynamodb] = useState<IntegrationStatus>(createDefaultStatus());

  // API Token credential services
  const [cloudflare, setCloudflare] = useState<IntegrationStatus>(createDefaultStatus());
  const [hubspot, setHubspot] = useState<IntegrationStatus>(createDefaultStatus());
  const [figma, setFigma] = useState<IntegrationStatus>(createDefaultStatus());

  // 🆕 v3.1: Microsoft Excel + Azure
  const [excel, setExcel] = useState<IntegrationStatus>(createDefaultStatus());
  const [azure, setAzure] = useState<IntegrationStatus>(createDefaultStatus());

  const [refreshCount, setRefreshCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);

  // Mapping de setters
  const setterMap: Record<string, React.Dispatch<React.SetStateAction<IntegrationStatus>>> = {
    gmail: setGmail,
    shopify: setShopify,
    notion: setNotion,
    meta: setMeta,
    drive: setDrive,
    outlook: setMicrosoft,  // API devuelve 'outlook', mapeamos a 'microsoft'
    calendar: setCalendar,
    slack: setSlack,
    // OAuth
    box: setBox,
    // Databases
    oracle: setOracle,
    mysql: setMysql,
    postgresql: setPostgresql,
    supabase: setSupabaseDb,
    sqlserver: setSqlserver,
    dynamodb: setDynamodb,
    // API Token
    cloudflare: setCloudflare,
    hubspot: setHubspot,
    figma: setFigma,
    // 🆕 v3.1
    excel: setExcel,
    azure: setAzure,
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
      
      Object.values(setterMap).forEach(setter => {
        setter(prev => ({ ...prev, connected: 'loading', isLoading: true }));
      });

      try {
        const res = await fetch(`/api/integrations/status/all?userId=${userId}`);
        
        if (!res.ok) {
          throw new Error(`HTTP error! status: ${res.status}`);
        }
        
        const data: Record<string, APIStatusResponse> = await res.json();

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
  const stats = useMemo(() => {
    const oauthStates = [gmail, shopify, notion, meta, drive, microsoft, calendar, slack, box];
    const dbStates = [oracle, mysql, postgresql, supabaseDb, sqlserver, dynamodb];
    const tokenStates = [cloudflare, hubspot, figma, excel, azure];
    
    const oauthConnected = oauthStates.filter(s => s.connected === 'connected').length;
    const databasesConnected = dbStates.filter(s => s.connected === 'connected').length;
    const tokenConnected = tokenStates.filter(s => s.connected === 'connected').length;

    return {
      oauthConnected,
      databasesConnected,
      tokenConnected,
      totalConnected: oauthConnected + databasesConnected + tokenConnected,
      oauthTotal: OAUTH_SERVICES.length,
      databasesTotal: CREDENTIAL_SERVICES.length,
    };
  }, [gmail, shopify, notion, meta, drive, microsoft, calendar, slack, box,
      oracle, mysql, postgresql, supabaseDb, sqlserver, dynamodb,
      cloudflare, hubspot, figma, excel, azure]);

  // Helper: isConnected
  const isConnected = useCallback((service: string): boolean => {
    const statusMap: Record<string, IntegrationStatus> = {
      gmail, shopify, notion, meta, drive, 
      outlook: microsoft, microsoft, calendar, slack,
      box,
      oracle, mysql, postgresql, supabase: supabaseDb, sqlserver, dynamodb,
      cloudflare, hubspot, figma,
      excel, azure,
    };
    return statusMap[service]?.connected === 'connected';
  }, [gmail, shopify, notion, meta, drive, microsoft, calendar, slack, box,
      oracle, mysql, postgresql, supabaseDb, sqlserver, dynamodb,
      cloudflare, hubspot, figma, excel, azure]);

  // Helper: getStatus
  const getStatus = useCallback((service: string): IntegrationStatus => {
    const statusMap: Record<string, IntegrationStatus> = {
      gmail, shopify, notion, meta, drive, 
      outlook: microsoft, microsoft, calendar, slack,
      box,
      oracle, mysql, postgresql, supabase: supabaseDb, sqlserver, dynamodb,
      cloudflare, hubspot, figma,
      excel, azure,
    };
    return statusMap[service] || createDefaultStatus(false);
  }, [gmail, shopify, notion, meta, drive, microsoft, calendar, slack, box,
      oracle, mysql, postgresql, supabaseDb, sqlserver, dynamodb,
      cloudflare, hubspot, figma, excel, azure]);

  return {
    // OAuth services (original)
    gmail,
    shopify,
    notion,
    meta,
    drive,
    microsoft,
    calendar,
    slack,
    
    // OAuth redirect services
    box,
    
    // Credential services (databases)
    oracle,
    mysql,
    postgresql,
    supabase: supabaseDb,
    sqlserver,
    dynamodb,
    
    // API Token credential services
    cloudflare,
    hubspot,
    figma,
    
    // 🆕 v3.1
    excel,
    azure,
    
    // Helpers
    refetch,
    isLoading,
    stats,
    isConnected,
    getStatus,
  };
}

export type UseIntegrationStatusReturn = ReturnType<typeof useIntegrationStatus>;