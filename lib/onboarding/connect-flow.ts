// lib/onboarding/connect-flow.ts
/**
 * Phase 2: Adaptive Connect Flow
 * 
 * Bridges the onboarding engine with the existing integration system.
 * Provides:
 * 
 * 1. Smart Integration Recommender — ranks integrations by segment + industry
 * 2. Connection Event Handler — processes OAuth returns and credential saves
 * 3. Empty State Messages — segment-aware messages for dashboard components
 * 4. Skip & Explore logic — handles users who skip data connection
 * 
 * NO UI in this file — it's pure logic consumed by components.
 * 
 * @module lib/onboarding/connect-flow
 */

import {
  type UserSegment,
  type OnboardingProfile,
  INDUSTRY_HINTS,
  getRecommendedIntegrations,
} from './engine';

// ============================================================================
// INTEGRATION RANKING
// ============================================================================

/**
 * Full integration metadata used for onboarding recommendations.
 * This is a lightweight overlay on top of the integration registry.
 * We don't import the registry directly to avoid circular deps;
 * instead we define the subset of metadata we need here.
 */
export interface IntegrationMeta {
  id: string;
  name: string;
  category: 'database' | 'crm' | 'communication' | 'productivity' | 'financial' | 'storage' | 'other';
  complexity: 'one_click' | 'credentials' | 'advanced';  // How hard is it to connect
  data_richness: number;   // 1-10, how much data this typically yields
  time_to_value: number;   // 1-10, how fast does the user see results
  logo?: string;
}

/**
 * Onboarding-specific metadata for known integrations.
 * This augments (not replaces) the registry — only the fields
 * needed for smart recommendation.
 */
export const INTEGRATION_ONBOARDING_META: Record<string, IntegrationMeta> = {
  // ── One-click / OAuth ──
  gmail:       { id: 'gmail',       name: 'Gmail',       category: 'communication', complexity: 'one_click',   data_richness: 7, time_to_value: 9 },
  calendar:    { id: 'calendar',    name: 'Calendar',    category: 'productivity',  complexity: 'one_click',   data_richness: 5, time_to_value: 9 },
  drive:       { id: 'drive',       name: 'Google Drive', category: 'storage',      complexity: 'one_click',   data_richness: 6, time_to_value: 8 },
  slack:       { id: 'slack',       name: 'Slack',       category: 'communication', complexity: 'one_click',   data_richness: 6, time_to_value: 8 },
  hubspot:     { id: 'hubspot',     name: 'HubSpot',     category: 'crm',           complexity: 'one_click',   data_richness: 9, time_to_value: 8 },
  shopify:     { id: 'shopify',     name: 'Shopify',     category: 'financial',     complexity: 'one_click',   data_richness: 9, time_to_value: 8 },
  quickbooks:  { id: 'quickbooks',  name: 'QuickBooks',  category: 'financial',     complexity: 'one_click',   data_richness: 8, time_to_value: 7 },
  salesforce:  { id: 'salesforce',  name: 'Salesforce',  category: 'crm',           complexity: 'one_click',   data_richness: 10, time_to_value: 7 },
  notion:      { id: 'notion',      name: 'Notion',      category: 'productivity',  complexity: 'one_click',   data_richness: 6, time_to_value: 8 },
  github:      { id: 'github',      name: 'GitHub',      category: 'productivity',  complexity: 'one_click',   data_richness: 7, time_to_value: 7 },

  // ── Credentials ──
  postgresql:  { id: 'postgresql',  name: 'PostgreSQL',  category: 'database',      complexity: 'credentials', data_richness: 10, time_to_value: 6 },
  mysql:       { id: 'mysql',       name: 'MySQL',       category: 'database',      complexity: 'credentials', data_richness: 10, time_to_value: 6 },
  sqlserver:   { id: 'sqlserver',   name: 'SQL Server',  category: 'database',      complexity: 'credentials', data_richness: 10, time_to_value: 5 },
  oracle:      { id: 'oracle',      name: 'Oracle',      category: 'database',      complexity: 'credentials', data_richness: 10, time_to_value: 4 },
  mongodb:     { id: 'mongodb',     name: 'MongoDB',     category: 'database',      complexity: 'credentials', data_richness: 9, time_to_value: 5 },

  // ── File upload (always available) ──
  csv_upload:  { id: 'csv_upload',  name: 'CSV / Excel', category: 'other',         complexity: 'one_click',   data_richness: 7, time_to_value: 10 },
};

/**
 * Rank integrations for onboarding, factoring in:
 * - Segment fit (solo users don't need Oracle)
 * - Industry match
 * - Complexity (one-click preferred for first connection)
 * - Time to value (faster = better for onboarding)
 * 
 * Returns top N integration IDs, sorted by score.
 */
export function rankIntegrations(
  segment: UserSegment,
  industry?: string | null,
  excludeConnected?: string[],
  limit = 4,
): IntegrationMeta[] {
  const recommended = getRecommendedIntegrations(segment, industry);
  const connected = new Set(excludeConnected || []);

  // Score each integration
  const scored = Object.values(INTEGRATION_ONBOARDING_META)
    .filter(i => !connected.has(i.id))
    .map(integration => {
      let score = 0;

      // Industry/segment recommendation bonus (+30)
      if (recommended.includes(integration.id)) {
        score += 30;
      }

      // Complexity: prefer easy for first connection
      if (integration.complexity === 'one_click') score += 20;
      else if (integration.complexity === 'credentials') score += 5;

      // Time to value (+0-10)
      score += integration.time_to_value;

      // Data richness (+0-10)
      score += integration.data_richness;

      // Segment-specific adjustments
      if (segment === 'solo' && integration.complexity === 'advanced') score -= 20;
      if (segment === 'enterprise' && integration.category === 'database') score += 10;
      if (['pyme_solo', 'pyme_team'].includes(segment) && integration.category === 'financial') score += 10;

      // CSV always available as fallback, but not primary
      if (integration.id === 'csv_upload') score = Math.max(score - 5, 1);

      return { integration, score };
    })
    .sort((a, b) => b.score - a.score);

  // Always include CSV upload as last option if not in top results
  const top = scored.slice(0, limit).map(s => s.integration);
  const hasCSV = top.some(i => i.id === 'csv_upload');
  if (!hasCSV && limit > 2) {
    top[top.length - 1] = INTEGRATION_ONBOARDING_META['csv_upload'];
  }

  return top;
}

// ============================================================================
// CONNECTION EVENT HANDLER
// ============================================================================

/**
 * Process connection events from the integration system.
 * Called when:
 * - OAuth callback returns with ?onboarding=true
 * - Credential form is submitted successfully
 * - CSV upload completes
 * 
 * This function bridges the integration system with the onboarding engine.
 * It does NOT handle the actual connection — that's the integration system's job.
 * It only handles the onboarding side effects.
 */
export interface ConnectionEvent {
  type: 'oauth_success' | 'credentials_saved' | 'csv_uploaded' | 'connection_failed';
  integrationId: string;
  userId: string;
  tenantId: string;
  metadata?: Record<string, any>;
}

export interface ConnectionResult {
  milestonesToMark: string[];
  nextSuggestion: string | null;
  celebrationMessage: string | null;
}

export function processConnectionEvent(
  event: ConnectionEvent,
  profile: OnboardingProfile,
  segment: UserSegment,
): ConnectionResult {
  const result: ConnectionResult = {
    milestonesToMark: [],
    nextSuggestion: null,
    celebrationMessage: null,
  };

  if (event.type === 'connection_failed') {
    return result; // No milestones to mark on failure
  }

  // Mark first_source_connected if not already
  if (!profile.milestones.first_source_connected) {
    result.milestonesToMark.push('first_source_connected');
    result.celebrationMessage = '¡Primera fuente conectada! Estamos procesando tus datos.';
  }

  // Suggest next action based on what was connected
  const meta = INTEGRATION_ONBOARDING_META[event.integrationId];
  if (meta) {
    if (meta.category === 'communication' && segment !== 'solo') {
      result.nextSuggestion = 'Ahora conecta tu herramienta financiera para ver el cuadro completo.';
    } else if (meta.category === 'financial') {
      result.nextSuggestion = 'Conecta tu CRM o email para vincular clientes con transacciones.';
    } else if (meta.category === 'database') {
      result.nextSuggestion = 'Los datos están fluyendo. El sistema descubrirá patrones automáticamente.';
    }
  }

  return result;
}

// ============================================================================
// EMPTY STATE MESSAGES
// ============================================================================

/**
 * Context-aware empty state messages for when the dashboard has no data.
 * Each component in the Nerve Center can call this to get an appropriate
 * message based on the user's segment and onboarding state.
 */

export type DashboardSection =
  | 'graph'        // The main graph/globe visualization
  | 'vitals'       // The metrics bar
  | 'patterns'     // Insights/patterns panel
  | 'timeline'     // Activity timeline
  | 'command';     // Command bar

export interface EmptyStateMessage {
  title: string;
  description: string;
  action?: {
    label: string;
    route: string;
  };
  icon: string;
}

export function getEmptyStateMessage(
  section: DashboardSection,
  segment: UserSegment,
  profile: OnboardingProfile,
): EmptyStateMessage {
  // If they haven't connected any source yet
  if (!profile.milestones.first_source_connected) {
    const messages: Record<DashboardSection, EmptyStateMessage> = {
      graph: {
        title: 'Tu grafo está vacío',
        description: segment === 'solo'
          ? 'Sube un archivo o conecta una app para ver tus datos aquí.'
          : 'Conecta tu primera fuente de datos para ver tu negocio cobrar vida.',
        action: { label: 'Conectar datos', route: '/dashboard/integraciones' },
        icon: '🕸️',
      },
      vitals: {
        title: 'Sin métricas aún',
        description: 'Las métricas aparecerán cuando tus datos empiecen a fluir.',
        icon: '📊',
      },
      patterns: {
        title: 'Sin insights aún',
        description: 'El sistema descubrirá patrones automáticamente cuando haya datos.',
        icon: '💡',
      },
      timeline: {
        title: 'Sin actividad',
        description: 'La línea temporal mostrará eventos cuando conectes una fuente.',
        icon: '📅',
      },
      command: {
        title: 'Empieza por conectar datos',
        description: 'Escribe "conectar" o pulsa el botón de integraciones.',
        icon: '⌨️',
      },
    };
    return messages[section];
  }

  // Connected but waiting for data
  if (!profile.milestones.first_data_ingested) {
    return {
      title: 'Procesando datos...',
      description: 'Estamos analizando tu información. Esto suele tardar unos segundos.',
      icon: '⏳',
    };
  }

  // Has data but no insights yet
  if (!profile.milestones.first_insight_seen && section === 'patterns') {
    return {
      title: 'Analizando patrones...',
      description: 'El motor de inteligencia está buscando insights en tus datos.',
      icon: '🔍',
    };
  }

  // Generic empty (shouldn't normally reach here)
  return {
    title: 'Nada que mostrar',
    description: 'Esta sección se poblará cuando haya más datos disponibles.',
    icon: '📭',
  };
}

// ============================================================================
// OAUTH RETURN HANDLER
// ============================================================================

/**
 * Parse URL params on pages that handle OAuth returns.
 * When a user connects an integration via OAuth during onboarding,
 * the callback includes ?onboarding=true.
 * 
 * Usage in the integraciones page or a callback route:
 * 
 *   const params = parseOAuthReturn(window.location.search);
 *   if (params.isOnboardingReturn) {
 *     // Show success state, auto-advance onboarding
 *     await markMilestone('first_source_connected');
 *   }
 */
export function parseOAuthReturn(searchParams: string): {
  isOnboardingReturn: boolean;
  integrationId: string | null;
  success: boolean;
  error: string | null;
} {
  const params = new URLSearchParams(searchParams);

  return {
    isOnboardingReturn: params.get('onboarding') === 'true',
    integrationId: params.get('integration') || params.get('connect') || null,
    success: params.get('error') === null,
    error: params.get('error') || null,
  };
}

// ============================================================================
// SKIP LOGIC
// ============================================================================

/**
 * When a user skips data connection:
 * - Don't mark any milestones
 * - Set a reminder to show later
 * - Allow them into the dashboard with empty states
 * 
 * The user is NOT blocked — they can explore.
 * The empty states (above) will guide them.
 */
export interface SkipResult {
  allowEntry: boolean;          // Always true — we never block
  reminderMessage: string;
  reminderDelayMs: number;     // When to show the nudge
}

export function handleConnectionSkip(segment: UserSegment): SkipResult {
  return {
    allowEntry: true,
    reminderMessage: segment === 'solo'
      ? 'Sube un archivo para empezar a explorar tus datos.'
      : 'Tu dashboard cobra vida cuando conectas datos. ¡Inténtalo!',
    reminderDelayMs: 60_000, // Remind after 1 minute of exploration
  };
}