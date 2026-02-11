// lib/onboarding/engine.ts
/**
 * Adaptive Onboarding Engine
 * 
 * This module is PURE LOGIC — no React, no UI, no API calls.
 * It takes state in, returns decisions out.
 * 
 * The engine works with MILESTONES, not steps.
 * Each milestone is a boolean gate. The engine evaluates which
 * milestones are complete and recommends the highest-impact
 * next action. Different segments have different milestone sets.
 * 
 * @module lib/onboarding/engine
 */

// ============================================================================
// TYPES
// ============================================================================

export type UserSegment =
  | 'solo'         // Individual, personal data, side project
  | 'pyme_solo'    // Small business, single user
  | 'pyme_team'    // Small business, 2-10 people
  | 'mid_market'   // 11-50 people, needs permissions
  | 'enterprise';  // 50+, needs SSO, compliance, admin

export type MilestoneKey =
  | 'identity_configured'
  | 'first_source_connected'
  | 'first_data_ingested'
  | 'first_insight_seen'
  | 'workspace_customized'
  | 'team_invited'
  | 'permissions_configured';

export interface Milestones {
  identity_configured: boolean;
  first_source_connected: boolean;
  first_data_ingested: boolean;
  first_insight_seen: boolean;
  workspace_customized: boolean;
  team_invited: boolean;
  permissions_configured: boolean;
}

export interface OnboardingProfile {
  milestones: Milestones;
  current_focus: string | null;
  dismissed_suggestions: string[];
  feature_discoveries: string[];
  completed_at: string | null;
}

export interface TenantRecord {
  id: string;
  name: string;
  segment: UserSegment;
  industry: string | null;
  plan: string;
  owner_user_id: string;
  onboarding_profile: OnboardingProfile;
}

export interface Suggestion {
  id: string;
  message: string;
  action: string;       // 'connect_integration' | 'upload_csv' | 'invite_team' | etc.
  action_data?: Record<string, any>;
  priority: 'critical' | 'high' | 'medium' | 'low';
  segment_filter?: UserSegment[];  // Only show for these segments (null = all)
}

export interface GraphHealth {
  total_entities: number;
  total_links: number;
  types_discovered: string[];
  active_integrations: number;
  has_financial_data: boolean;
  has_location_data: boolean;
  has_contact_data: boolean;
  entities_without_location: number;
  stale_entities: number;
  active_patterns: number;
  pending_actions: number;
}

// ============================================================================
// SEGMENT DETECTION
// ============================================================================

/**
 * Determine user segment from signup questionnaire answers.
 * Only 2 questions needed:
 *   Q1: "How will you use this?" → solo | business | invited
 *   Q2: "How many people?" → 1 | 2-10 | 11-50 | 50+
 */

export type UsageIntent = 'personal' | 'business' | 'invited';
export type TeamSize = '1' | '2-10' | '11-50' | '50+';

export function detectSegment(intent: UsageIntent, teamSize?: TeamSize): UserSegment {
  if (intent === 'personal') return 'solo';
  if (intent === 'invited') return 'solo'; // They join existing tenant, segment inherited

  if (!teamSize || teamSize === '1') return 'pyme_solo';
  if (teamSize === '2-10') return 'pyme_team';
  if (teamSize === '11-50') return 'mid_market';
  return 'enterprise';
}

// ============================================================================
// MILESTONE REQUIREMENTS PER SEGMENT
// ============================================================================

/**
 * Returns the ordered list of milestones that matter for a segment.
 * Order = recommended progression (but not enforced).
 */
export function getRequiredMilestones(segment: UserSegment): MilestoneKey[] {
  const base: MilestoneKey[] = [
    'identity_configured',
    'first_source_connected',
    'first_data_ingested',
    'first_insight_seen',
  ];

  switch (segment) {
    case 'solo':
      return base;
    case 'pyme_solo':
      return [...base, 'workspace_customized'];
    case 'pyme_team':
      return [...base, 'team_invited', 'workspace_customized'];
    case 'mid_market':
      return [...base, 'team_invited', 'permissions_configured', 'workspace_customized'];
    case 'enterprise':
      return [...base, 'team_invited', 'permissions_configured', 'workspace_customized'];
    default:
      return base;
  }
}

// ============================================================================
// PROGRESS EVALUATION
// ============================================================================

export interface OnboardingProgress {
  percentage: number;         // 0-100
  completed: number;
  total: number;
  nextMilestone: MilestoneKey | null;
  isComplete: boolean;
  completedMilestones: MilestoneKey[];
  remainingMilestones: MilestoneKey[];
}

export function evaluateProgress(
  milestones: Milestones,
  segment: UserSegment,
): OnboardingProgress {
  const required = getRequiredMilestones(segment);
  const completed = required.filter(key => milestones[key]);
  const remaining = required.filter(key => !milestones[key]);

  return {
    percentage: required.length > 0
      ? Math.round((completed.length / required.length) * 100)
      : 100,
    completed: completed.length,
    total: required.length,
    nextMilestone: remaining[0] || null,
    isComplete: remaining.length === 0,
    completedMilestones: completed,
    remainingMilestones: remaining,
  };
}

// ============================================================================
// NEXT ACTION COMPUTATION
// ============================================================================

export interface NextAction {
  milestone: MilestoneKey;
  action: string;              // Machine-readable action ID
  title: string;               // Display title
  description: string;         // Display description
  route?: string;              // Where to navigate
  canSkip: boolean;
}

const MILESTONE_ACTIONS: Record<MilestoneKey, (segment: UserSegment) => NextAction> = {
  identity_configured: (segment) => ({
    milestone: 'identity_configured',
    action: 'setup_identity',
    title: 'Configura tu espacio',
    description: segment === 'solo'
      ? 'Ponle nombre a tu espacio de datos'
      : 'Cuéntanos sobre tu negocio para personalizar tu experiencia',
    route: undefined,  // Handled inline
    canSkip: false,    // Identity is required
  }),

  first_source_connected: (segment) => ({
    milestone: 'first_source_connected',
    action: 'connect_source',
    title: 'Conecta tu primera fuente',
    description: segment === 'solo'
      ? 'Sube un archivo o conecta una aplicación'
      : 'Conecta las herramientas donde viven tus datos',
    route: '/dashboard/integraciones',
    canSkip: true,
  }),

  first_data_ingested: () => ({
    milestone: 'first_data_ingested',
    action: 'await_ingestion',
    title: 'Procesando datos',
    description: 'Estamos analizando tu información. Esto toma unos segundos.',
    route: undefined,  // Auto-advances via SSE
    canSkip: false,    // Can't skip — it's automated
  }),

  first_insight_seen: () => ({
    milestone: 'first_insight_seen',
    action: 'view_insight',
    title: 'Tu primer insight',
    description: 'El sistema encontró algo interesante en tus datos.',
    route: undefined,
    canSkip: true,
  }),

  workspace_customized: () => ({
    milestone: 'workspace_customized',
    action: 'customize',
    title: 'Personaliza tu vista',
    description: 'Elige cómo prefieres visualizar tus datos.',
    route: undefined,
    canSkip: true,
  }),

  team_invited: () => ({
    milestone: 'team_invited',
    action: 'invite_team',
    title: 'Invita a tu equipo',
    description: 'Comparte el dashboard con tu equipo para colaborar.',
    route: '/dashboard/settings/team',
    canSkip: true,
  }),

  permissions_configured: () => ({
    milestone: 'permissions_configured',
    action: 'configure_permissions',
    title: 'Configura permisos',
    description: 'Define quién puede ver y editar cada parte del sistema.',
    route: '/dashboard/settings/permissions',
    canSkip: true,
  }),
};

/**
 * Compute the single most important next action for the user.
 * Returns null if onboarding is complete.
 */
export function getNextAction(
  milestones: Milestones,
  segment: UserSegment,
): NextAction | null {
  const progress = evaluateProgress(milestones, segment);
  if (progress.isComplete) return null;
  if (!progress.nextMilestone) return null;

  const actionFn = MILESTONE_ACTIONS[progress.nextMilestone];
  return actionFn ? actionFn(segment) : null;
}

// ============================================================================
// SUGGESTION ENGINE
// ============================================================================

/**
 * Compute contextual suggestions based on graph state + onboarding state.
 * These appear as non-intrusive cards in the UI.
 * Returns suggestions filtered by segment and sorted by priority.
 */
export function computeSuggestions(
  profile: OnboardingProfile,
  segment: UserSegment,
  graphHealth?: GraphHealth | null,
): Suggestion[] {
  const suggestions: Suggestion[] = [];

  // ── Gap-based suggestions (need graph health data) ──
  if (graphHealth) {
    if (graphHealth.active_integrations === 1 && graphHealth.total_entities > 10) {
      suggestions.push({
        id: 'connect_second_source',
        message: 'Conecta una segunda fuente para enriquecer tu grafo y descubrir correlaciones.',
        action: 'connect_integration',
        priority: 'high',
      });
    }

    if (graphHealth.entities_without_location > 10 && graphHealth.has_location_data) {
      suggestions.push({
        id: 'add_location_data',
        message: `${graphHealth.entities_without_location} entidades sin ubicación. Añade coordenadas para verlas en el mapa.`,
        action: 'enrich_data',
        priority: 'medium',
      });
    }

    if (!graphHealth.has_financial_data && segment !== 'solo') {
      suggestions.push({
        id: 'connect_financials',
        message: 'Conecta tu herramienta de facturación para ver el flujo financiero.',
        action: 'connect_integration',
        action_data: { category: 'financial' },
        priority: 'medium',
        segment_filter: ['pyme_solo', 'pyme_team', 'mid_market', 'enterprise'],
      });
    }

    if (graphHealth.stale_entities > 20) {
      suggestions.push({
        id: 'review_stale_data',
        message: `${graphHealth.stale_entities} entidades llevan tiempo sin actualizarse. Revisa si siguen vigentes.`,
        action: 'review_lifecycle',
        priority: 'low',
      });
    }

    if (graphHealth.pending_actions > 0) {
      suggestions.push({
        id: 'review_actions',
        message: `Tienes ${graphHealth.pending_actions} acciones sugeridas por el sistema. Revísalas.`,
        action: 'review_actions',
        priority: 'high',
      });
    }
  }

  // ── Milestone-based suggestions ──
  if (!profile.milestones.workspace_customized && profile.milestones.first_insight_seen) {
    suggestions.push({
      id: 'customize_workspace',
      message: 'Personaliza tu dashboard: elige visualización, métricas clave y alertas.',
      action: 'customize',
      priority: 'medium',
    });
  }

  if (!profile.milestones.team_invited && profile.milestones.first_data_ingested) {
    suggestions.push({
      id: 'invite_team',
      message: 'Invita a tu equipo para que vean el dashboard.',
      action: 'invite_team',
      priority: 'medium',
      segment_filter: ['pyme_team', 'mid_market', 'enterprise'],
    });
  }

  // ── Filter and sort ──
  return suggestions
    .filter(s => !profile.dismissed_suggestions.includes(s.id))
    .filter(s => !s.segment_filter || s.segment_filter.includes(segment))
    .sort((a, b) => {
      const order = { critical: 0, high: 1, medium: 2, low: 3 };
      return order[a.priority] - order[b.priority];
    });
}

// ============================================================================
// INDUSTRY HINTS
// ============================================================================

export const INDUSTRY_HINTS: Record<string, {
  label: string;
  suggested_integrations: string[];
  suggested_goal: string;
  has_locatable_entities: boolean;
}> = {
  retail:         { label: 'Retail / E-commerce',         suggested_integrations: ['shopify', 'gmail', 'quickbooks'],   suggested_goal: 'inventory',     has_locatable_entities: true },
  restaurant:     { label: 'Restauración / Hostelería',   suggested_integrations: ['gmail', 'calendar', 'quickbooks'],  suggested_goal: 'operations',    has_locatable_entities: true },
  logistics:      { label: 'Logística / Transporte',      suggested_integrations: ['postgresql', 'gmail', 'slack'],     suggested_goal: 'tracking',      has_locatable_entities: true },
  consulting:     { label: 'Consultoría / Freelance',     suggested_integrations: ['gmail', 'calendar', 'notion'],      suggested_goal: 'clients',       has_locatable_entities: false },
  healthcare:     { label: 'Clínica / Salud',             suggested_integrations: ['calendar', 'gmail', 'postgresql'],  suggested_goal: 'patients',      has_locatable_entities: true },
  manufacturing:  { label: 'Fabricación / Industrial',    suggested_integrations: ['oracle', 'sqlserver', 'gmail'],     suggested_goal: 'supply_chain',  has_locatable_entities: true },
  real_estate:    { label: 'Inmobiliaria',                suggested_integrations: ['gmail', 'hubspot', 'drive'],        suggested_goal: 'properties',    has_locatable_entities: true },
  finance:        { label: 'Finanzas / Contabilidad',     suggested_integrations: ['quickbooks', 'gmail', 'drive'],     suggested_goal: 'finances',      has_locatable_entities: false },
  education:      { label: 'Educación / Formación',       suggested_integrations: ['notion', 'gmail', 'calendar'],      suggested_goal: 'students',      has_locatable_entities: false },
  tech:           { label: 'Tecnología / SaaS',           suggested_integrations: ['github', 'slack', 'postgresql'],    suggested_goal: 'product',       has_locatable_entities: false },
  other:          { label: 'Otro',                        suggested_integrations: ['gmail', 'drive', 'notion'],         suggested_goal: 'overview',      has_locatable_entities: false },
};

/**
 * Get recommended integrations based on segment + industry.
 */
export function getRecommendedIntegrations(
  segment: UserSegment,
  industry?: string | null,
): string[] {
  // Industry-based if available
  if (industry && INDUSTRY_HINTS[industry]) {
    return INDUSTRY_HINTS[industry].suggested_integrations;
  }

  // Segment fallback
  switch (segment) {
    case 'solo':
      return ['drive', 'notion', 'gmail'];
    case 'pyme_solo':
    case 'pyme_team':
      return ['gmail', 'quickbooks', 'hubspot', 'drive'];
    case 'mid_market':
      return ['salesforce', 'postgresql', 'slack', 'gmail'];
    case 'enterprise':
      return ['oracle', 'sqlserver', 'salesforce', 'slack'];
    default:
      return ['gmail', 'drive', 'notion'];
  }
}

// ============================================================================
// DEFAULT PROFILE FACTORY
// ============================================================================

export function createDefaultProfile(): OnboardingProfile {
  return {
    milestones: {
      identity_configured: false,
      first_source_connected: false,
      first_data_ingested: false,
      first_insight_seen: false,
      workspace_customized: false,
      team_invited: false,
      permissions_configured: false,
    },
    current_focus: null,
    dismissed_suggestions: [],
    feature_discoveries: [],
    completed_at: null,
  };
}

// ============================================================================
// AUTO-MILESTONE DETECTION
// ============================================================================

/**
 * Given external system state, detect which milestones should be marked.
 * Called periodically or on key events (integration connected, data ingested, etc.)
 * Returns a list of milestone keys that should be set to true.
 */
export function detectMilestones(
  current: Milestones,
  systemState: {
    tenantConfigured?: boolean;
    activeIntegrations?: number;
    totalEntities?: number;
    activePatterns?: number;
    teamMemberCount?: number;
    hasCustomView?: boolean;
    hasPermissionRules?: boolean;
  },
): MilestoneKey[] {
  const newlyCompleted: MilestoneKey[] = [];

  if (!current.identity_configured && systemState.tenantConfigured) {
    newlyCompleted.push('identity_configured');
  }
  if (!current.first_source_connected && (systemState.activeIntegrations || 0) > 0) {
    newlyCompleted.push('first_source_connected');
  }
  if (!current.first_data_ingested && (systemState.totalEntities || 0) > 0) {
    newlyCompleted.push('first_data_ingested');
  }
  if (!current.first_insight_seen && (systemState.activePatterns || 0) > 0) {
    newlyCompleted.push('first_insight_seen');
  }
  if (!current.team_invited && (systemState.teamMemberCount || 0) > 1) {
    newlyCompleted.push('team_invited');
  }
  if (!current.workspace_customized && systemState.hasCustomView) {
    newlyCompleted.push('workspace_customized');
  }
  if (!current.permissions_configured && systemState.hasPermissionRules) {
    newlyCompleted.push('permissions_configured');
  }

  return newlyCompleted;
}