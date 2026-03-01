// ═══════════════════════════════════════════════════════════════════
// lib/workspace/types.ts — Ciro's Capability Type System
//
// This is the DNA of everything Ciro can DO beyond connecting APIs.
//
// Three categories of capability:
//   TRANSFORMER → Operates on data. Deterministic. No AI.
//   REASONER    → Thinks about data. Uses LLM. Generative.
//   GENERATOR   → Creates artifacts. Documents, views, rules.
//
// Plus one meta-category:
//   META        → Ciro reasons about itself, its gaps, its next move.
//
// Every action follows the same lifecycle:
//   1. RESOLVE  → Ciro (or user) identifies the action
//   2. PLAN     → Params are filled from context or conversation
//   3. PREVIEW  → Dry-run shows what WOULD happen (optional)
//   4. EXECUTE  → Action runs against live data
//   5. RESULT   → Structured output returned to Ciro or user
//
// Actions are first-class citizens alongside n8n nodes.
// The capability resolver treats them identically.
// ═══════════════════════════════════════════════════════════════════

// ============================================================================
// CORE ACTION DEFINITION
// ============================================================================

/** The four pillars of Ciro's capabilities */
export type ActionCategory =
  | 'transformer'    // Data operations — deterministic, no AI
  | 'reasoner'       // AI-powered analysis — generative, probabilistic
  | 'generator'      // Artifact creation — documents, views, rules
  | 'meta';          // Self-reasoning — Ciro thinks about what to do next

/** Subcategories for finer organization */
export type ActionSubcategory =
  // Transformer
  | 'analysis'       // Read-only data analysis
  | 'mutation'       // Data modification (requires confirmation)
  | 'enrichment'     // Data enhancement without external APIs
  // Reasoner
  | 'insight'        // AI explains patterns or predicts
  | 'classification' // AI categorizes or labels data
  | 'suggestion'     // AI proposes improvements
  // Generator
  | 'document'       // Creates exportable content
  | 'view'           // Creates dashboard/visualization definitions
  | 'rule'           // Creates ongoing monitoring rules
  | 'communication'  // Creates messages based on data
  // Meta
  | 'self_assess'    // Ciro evaluates its own coverage
  | 'intent'         // Ciro manages user intent
  | 'planning';      // Ciro plans next actions

/** How an action affects data */
export type ActionEffect =
  | 'read'           // Only reads — safe to run anytime
  | 'preview'        // Shows what WOULD change — safe
  | 'write'          // Modifies data — needs confirmation
  | 'create'         // Creates new artifacts — needs confirmation
  | 'notify';        // Sends external communication — needs confirmation

/** What scope of data does this action touch */
export type ActionScope =
  | 'field'          // Single field of a single type
  | 'type'           // Entire type (table)
  | 'relationship'   // Cross-type connections
  | 'canvas'         // Entire canvas organism
  | 'external';      // Touches external systems

/** Complexity determines token budget and timeout */
export type ActionComplexity =
  | 'trivial'        // < 1s, no AI — field stats, counts
  | 'light'          // < 5s, maybe AI — simple analysis
  | 'moderate'       // < 30s, likely AI — pattern explanation
  | 'heavy'          // < 120s, AI-intensive — report generation
  | 'async';         // Background job — large mutations, exports

// ============================================================================
// PARAMETER SYSTEM
// ============================================================================

/** Parameter types that actions can accept */
export type ParamType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'typeName'       // Resolves to a canvas type (e.g., "Bird", "MigrationRoute")
  | 'fieldName'      // Resolves to a field within a type
  | 'expression'     // A computation expression (e.g., "price * quantity")
  | 'segmentCriteria'// Filter criteria for a segment
  | 'enum'           // One of predefined values
  | 'json';          // Free-form JSON

/** Definition of a single parameter */
export interface ActionParam {
  /** Machine name — used in execution */
  name: string;
  /** Human-readable label */
  displayName: string;
  /** Explanation for Ciro's prompt */
  description: string;
  /** Type determines validation and UI */
  type: ParamType;
  /** Is this required? */
  required: boolean;
  /** Default value if not provided */
  default?: any;
  /** For 'enum' type — possible values */
  options?: Array<{ value: string; label: string; description?: string }>;
  /** Can Ciro infer this from context? */
  autoResolvable?: boolean;
  /** Hint for Ciro on how to fill this from conversation */
  inferenceHint?: string;
}

// ============================================================================
// ACTION DEFINITION
// ============================================================================

/**
 * A Workspace Action — something Ciro can DO.
 *
 * This is the central type. Every transformer, reasoner, generator,
 * and meta-action implements this interface.
 */
export interface WorkspaceAction {
  // ── Identity ──
  /** Unique ID: "workspace.{category}.{name}" */
  id: string;
  /** Human-readable name */
  displayName: string;
  /** What this action does — used in search and Ciro's prompt */
  description: string;
  /** Rich description for onboarding and help */
  longDescription?: string;

  // ── Classification ──
  category: ActionCategory;
  subcategory: ActionSubcategory;
  effect: ActionEffect;
  scope: ActionScope;
  complexity: ActionComplexity;

  // ── Search tokens ──
  /** Keywords for the capability resolver */
  keywords: string[];
  /** Example natural language queries that should match */
  exampleQueries?: string[];

  // ── Parameters ──
  params: ActionParam[];

  // ── Requirements ──
  /** Does this need a live Neo4j canvas organism? */
  requiresCanvas: boolean;
  /** Does this use AI (LLM calls)? */
  requiresAI: boolean;
  /** Estimated token cost for AI actions */
  estimatedTokens?: number;
  /** Does this modify data and need user confirmation? */
  requiresConfirmation: boolean;

  // ── Output ──
  /** Description of what the output looks like */
  outputDescription: string;
  /** Output schema (for structured results) */
  outputSchema?: Record<string, string>;

  // ── Presentation ──
  /** Icon identifier for UI */
  icon?: string;
  /** Color accent for UI (hex or css var) */
  color?: string;
  /** Tags for grouping */
  tags?: string[];
}

// ============================================================================
// EXECUTION TYPES
// ============================================================================

/** Context passed to every action executor */
export interface ActionExecutionContext {
  /** Canvas ID — identifies the organism */
  canvasId: string;
  /** User ID — for permissions and personalization */
  userId: string;

  /** Resolved parameters (validated and typed) */
  params: Record<string, any>;

  /** Canvas intent — Ciro's understanding of what the user wants */
  intent?: CanvasIntent;

  /** Optional: organism data preloaded for performance */
  preloadedIntelligence?: any;

  /** Abort signal for cancellation */
  signal?: AbortSignal;
}

/** Result of executing an action */
export interface ActionResult {
  /** Did it succeed? */
  success: boolean;

  /** Structured output data */
  data?: any;

  /** Human-readable summary of what happened */
  summary: string;

  /** For Ciro's prompt — structured explanation */
  ciroSummary?: string;

  /** If this was a preview/dry-run */
  isPreview?: boolean;

  /** Items affected (rows changed, records analyzed, etc.) */
  affectedCount?: number;

  /** Execution time in ms */
  durationMs?: number;

  /** Error details if failed */
  error?: string;

  /** Artifacts created (report URLs, view definitions, etc.) */
  artifacts?: ActionArtifact[];

  /** Follow-up actions that Ciro might want to suggest */
  suggestedFollowUps?: string[];
}

/** An artifact produced by a generator action */
export interface ActionArtifact {
  type: 'report' | 'view' | 'rule' | 'message' | 'data_export' | 'email' | 'document';
  title: string;
  /** MIME type or format */
  format: string;
  /** URL or inline content */
  content: string;
  /** Size in bytes (for downloads) */
  size?: number;
}

// ============================================================================
// EXECUTOR FUNCTION TYPE
// ============================================================================

/**
 * Every workspace action is backed by an executor function.
 *
 * Executors receive typed context and return structured results.
 * They can be sync (trivial analysis) or async (AI reasoning).
 */
export type ActionExecutor = (
  ctx: ActionExecutionContext,
) => Promise<ActionResult>;

/** A registered action = definition + executor */
export interface RegisteredAction {
  definition: WorkspaceAction;
  executor: ActionExecutor;
}

// ============================================================================
// CANVAS INTENT — Ciro's understanding of PURPOSE
// ============================================================================

/**
 * The Intent Model — what the user wants to achieve.
 *
 * This is NOT a prompt. It's a living document that Ciro updates
 * as it learns more about the user's goals. It persists in Supabase
 * and feeds into every decision Ciro makes.
 */
export interface CanvasIntent {
  /** Primary goal in natural language */
  primaryGoal: string;
  /** Secondary goals */
  secondaryGoals: string[];
  /** Known constraints ("data must stay in EU", "notifications via Slack") */
  constraints: string[];
  /** Domain context ("ornithological research", "e-commerce analytics") */
  domainContext: string;
  /** How often data changes ("real-time", "daily batch", "weekly upload") */
  dataFrequency: string;
  /** Urgency profile ("alerts within 1h", "weekly digest is fine") */
  urgencyProfile: string;
  /** What Ciro has inferred should be built */
  inferredWorkflows: string[];
  /** How well Ciro understands the purpose (0.0 - 1.0) */
  confidenceLevel: number;
  /** Questions Ciro still wants to ask */
  openQuestions: string[];
  /** Trust level — how autonomous Ciro can be */
  autonomyLevel: 0 | 1 | 2;
  // 0 = always ask before acting
  // 1 = act on low-risk, ask on high-risk
  // 2 = act freely, report afterward
}

// ============================================================================
// CIRO COMMUNICATION — How Ciro talks to the user
// ============================================================================

/**
 * A proactive message from Ciro — not triggered by user input.
 * This is how Ciro initiates conversation.
 */
export interface CiroProactiveMessage {
  /** Unique ID */
  id: string;
  /** What triggered this message */
  trigger: 'pattern_detected' | 'intent_question' | 'proposal' | 'status_update' | 'onboarding';
  /** Priority for display ordering */
  priority: 'low' | 'medium' | 'high' | 'urgent';
  /** The message content */
  content: string;
  /** Optional: choices for the user to respond with */
  choices?: Array<{
    label: string;
    value: string;
    description?: string;
  }>;
  /** Optional: attached action proposal */
  proposedAction?: {
    actionId: string;
    params: Record<string, any>;
    reasoning: string;
  };
  /** Optional: attached workflow proposal */
  proposedWorkflow?: {
    steps: Array<{
      actionId: string;
      nodeName?: string;
      params: Record<string, any>;
      description: string;
    }>;
    reasoning: string;
  };
  /** Timestamp */
  createdAt: string;
  /** Has the user seen this? */
  seen: boolean;
  /** Has the user acted on this? */
  actedOn: boolean;
}

// ============================================================================
// INDEXED ACTION — For the capability resolver
// ============================================================================

/**
 * Flattened, searchable representation of a workspace action.
 * Parallel to IndexedNode in the capability resolver.
 */
export interface IndexedAction {
  /** workspace.transformer.field_distribution */
  id: string;
  /** "Field Distribution" */
  displayName: string;
  /** Full description */
  description: string;
  /** "transformer" | "reasoner" | "generator" | "meta" */
  category: ActionCategory;
  /** "analysis" | "mutation" | etc. */
  subcategory: ActionSubcategory;
  /** Effect on data */
  effect: ActionEffect;
  /** Search tokens (lowercased) */
  tokens: Set<string>;
  /** Short name for compact schema ("field_distribution") */
  shortName: string;
  /** Param summary for the LLM */
  params: Array<{
    name: string;
    type: string;
    required: boolean;
  }>;
  /** Requires AI? */
  requiresAI: boolean;
  /** Requires confirmation? */
  requiresConfirmation: boolean;
}