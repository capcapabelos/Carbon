// ============================================================================
// lib/operations/types.ts — StorelyAI Operation Type System v1.0
// ============================================================================
// The backbone of ALL iterability. Every user action, automation trigger,
// agent decision, and system event flows through these types.
//
// Design principles:
//   1. Exhaustive — every possible mutation is typed
//   2. Extensible — new phases add new OperationKinds without changing core
//   3. Auditable — every operation carries full provenance
//   4. Reversible — undo_data captures previous state for rollback
//   5. Streamable — operations emit events compatible with SSE/Pub-Sub
// ============================================================================

// ---------------------------------------------------------------------------
// Operation Kinds — The taxonomy of all possible user/system actions
// ---------------------------------------------------------------------------

/**
 * Phase 1: Graph CRUD — Navigate, edit, annotate the knowledge graph
 */
export type Phase1Kind =
  | 'object:create'
  | 'object:update'
  | 'object:delete'
  | 'object:restore'       // undo a soft delete
  | 'object:merge'         // merge two duplicate objects
  | 'object:split'         // split one object into two
  | 'object:retype'        // change ontology type
  | 'link:create'
  | 'link:update'          // change label, type, properties
  | 'link:delete'
  | 'link:reverse'         // flip direction
  | 'property:set'
  | 'property:update'
  | 'property:delete'
  | 'property:bulk_set'    // set multiple properties at once
  | 'tag:add'
  | 'tag:remove'
  | 'annotation:create'    // note, comment, correction, flag
  | 'annotation:update'
  | 'annotation:delete'
  | 'annotation:resolve';  // mark a correction as resolved

/**
 * Phase 2: Action Loop — Approve, reject, execute proposed actions
 */
export type Phase2Kind =
  | 'action:approve'
  | 'action:reject'
  | 'action:defer'         // "remind me later"
  | 'action:execute'       // manual trigger of an action
  | 'action:customize'     // modify before executing
  | 'action:create'        // user-defined action
  | 'pattern:confirm'      // "yes this pattern is real"
  | 'pattern:dismiss'      // "this is noise"
  | 'pattern:escalate';    // "this needs attention"

/**
 * Phase 3: Analytics — Save views, export, share analyses
 */
export type Phase3Kind =
  | 'view:save'
  | 'view:update'
  | 'view:delete'
  | 'view:share'
  | 'analysis:create'
  | 'analysis:export'
  | 'bookmark:create'
  | 'bookmark:delete';

/**
 * Phase 4: Automations — Create and manage event-driven rules
 */
export type Phase4Kind =
  | 'automation:create'
  | 'automation:update'
  | 'automation:toggle'    // enable/disable
  | 'automation:delete'
  | 'automation:test'      // dry-run
  | 'workflow:create'
  | 'workflow:trigger'
  | 'workflow:cancel';

/**
 * Phase 5: Customization — Types, widgets, rules, workspaces
 */
export type Phase5Kind =
  | 'type:create'
  | 'type:update'
  | 'type:deprecate'
  | 'link_type:create'
  | 'link_type:update'
  | 'interface:create'
  | 'widget:add'
  | 'widget:configure'
  | 'widget:remove'
  | 'rule:create'          // business rules in natural language
  | 'rule:update'
  | 'rule:toggle'
  | 'workspace:create'
  | 'workspace:update';

/**
 * System operations — internal, not directly user-triggered
 */
export type SystemKind =
  | 'system:pipeline_feedback'   // feedback signal from user action
  | 'system:auto_merge'          // resolver merged duplicates
  | 'system:auto_archive'        // lifecycle manager archived stale entity
  | 'system:ontology_evolved'    // ontology discovered new type
  | 'system:computed_update';    // reactive engine updated computed prop

/** Union of ALL operation kinds across all phases */
export type OperationKind =
  | Phase1Kind
  | Phase2Kind
  | Phase3Kind
  | Phase4Kind
  | Phase5Kind
  | SystemKind;

// ---------------------------------------------------------------------------
// Operation Source — Who/what initiated this operation
// ---------------------------------------------------------------------------

export type OperationSource =
  | 'ui'              // User clicked something in the UI
  | 'api'             // External API call
  | 'context_menu'    // Right-click context menu
  | 'keyboard'        // Keyboard shortcut
  | 'command_bar'     // Command palette / search bar
  | 'automation'      // Automated rule triggered
  | 'agent'           // AI agent decided to act
  | 'pipeline'        // Pipeline worker (system)
  | 'import'          // Bulk import
  | 'undo';           // Undo of a previous operation

// ---------------------------------------------------------------------------
// Core Operation — The immutable record of every action
// ---------------------------------------------------------------------------

export interface Operation<T extends OperationKind = OperationKind> {
  /** Unique identifier (UUID v4) */
  id: string;

  /** What kind of operation */
  kind: T;

  /** Who initiated this */
  userId: string;

  /** Which tenant/workspace */
  tenantId?: string;

  /** Operation-specific data (see payload types below) */
  payload: OperationPayloadMap[T] extends never
    ? Record<string, unknown>
    : OperationPayloadMap[T];

  /** How was this operation initiated */
  source: OperationSource;

  /** Additional metadata for tracking, grouping, reversal */
  metadata: OperationMetadata;

  /** ISO timestamp */
  createdAt: string;
}

export interface OperationMetadata {
  /** Primary object affected (for indexing) */
  objectId?: string;

  /** Type of the primary object (for filtering) */
  objectType?: string;

  /** Secondary objects affected (for links, merges, etc.) */
  relatedObjectIds?: string[];

  /** Can this operation be undone? */
  undoable: boolean;

  /** For grouping related operations (e.g., bulk edit) */
  batchId?: string;

  /** Human-readable description */
  description?: string;

  /** If this is an undo, which operation is being reversed */
  undoOf?: string;

  /** Client-side timestamp (for latency tracking) */
  clientTimestamp?: string;

  /** The UI context where this was triggered */
  uiContext?: 'graph' | 'globe' | 'object_view' | 'explorer' | 'timeline'
    | 'command_bar' | 'context_menu' | 'panel' | 'dialog';
}

// ---------------------------------------------------------------------------
// Operation Payloads — Type-safe data for each operation kind
// ---------------------------------------------------------------------------

/** Map from OperationKind to its payload type */
export interface OperationPayloadMap {
  // Phase 1: Object CRUD
  'object:create': ObjectCreatePayload;
  'object:update': ObjectUpdatePayload;
  'object:delete': ObjectDeletePayload;
  'object:restore': ObjectRestorePayload;
  'object:merge': ObjectMergePayload;
  'object:split': ObjectSplitPayload;
  'object:retype': ObjectRetypePayload;

  // Phase 1: Link CRUD
  'link:create': LinkCreatePayload;
  'link:update': LinkUpdatePayload;
  'link:delete': LinkDeletePayload;
  'link:reverse': LinkReversePayload;

  // Phase 1: Property CRUD
  'property:set': PropertySetPayload;
  'property:update': PropertyUpdatePayload;
  'property:delete': PropertyDeletePayload;
  'property:bulk_set': PropertyBulkSetPayload;

  // Phase 1: Tags
  'tag:add': TagPayload;
  'tag:remove': TagPayload;

  // Phase 1: Annotations
  'annotation:create': AnnotationCreatePayload;
  'annotation:update': AnnotationUpdatePayload;
  'annotation:delete': AnnotationDeletePayload;
  'annotation:resolve': AnnotationResolvePayload;

  // Phase 2: Actions (stubs — will be filled in Phase 2)
  'action:approve': ActionPayload;
  'action:reject': ActionPayload;
  'action:defer': ActionDeferPayload;
  'action:execute': ActionExecutePayload;
  'action:customize': ActionCustomizePayload;
  'action:create': ActionCreatePayload;
  'pattern:confirm': PatternPayload;
  'pattern:dismiss': PatternPayload;
  'pattern:escalate': PatternEscalatePayload;

  // Phase 3-5: Stubs
  'view:save': Record<string, unknown>;
  'view:update': Record<string, unknown>;
  'view:delete': Record<string, unknown>;
  'view:share': Record<string, unknown>;
  'analysis:create': Record<string, unknown>;
  'analysis:export': Record<string, unknown>;
  'bookmark:create': Record<string, unknown>;
  'bookmark:delete': Record<string, unknown>;
  'automation:create': Record<string, unknown>;
  'automation:update': Record<string, unknown>;
  'automation:toggle': Record<string, unknown>;
  'automation:delete': Record<string, unknown>;
  'automation:test': Record<string, unknown>;
  'workflow:create': Record<string, unknown>;
  'workflow:trigger': Record<string, unknown>;
  'workflow:cancel': Record<string, unknown>;
  'type:create': Record<string, unknown>;
  'type:update': Record<string, unknown>;
  'type:deprecate': Record<string, unknown>;
  'link_type:create': Record<string, unknown>;
  'link_type:update': Record<string, unknown>;
  'interface:create': Record<string, unknown>;
  'widget:add': Record<string, unknown>;
  'widget:configure': Record<string, unknown>;
  'widget:remove': Record<string, unknown>;
  'rule:create': Record<string, unknown>;
  'rule:update': Record<string, unknown>;
  'rule:toggle': Record<string, unknown>;
  'workspace:create': Record<string, unknown>;
  'workspace:update': Record<string, unknown>;

  // System
  'system:pipeline_feedback': SystemFeedbackPayload;
  'system:auto_merge': SystemMergePayload;
  'system:auto_archive': SystemArchivePayload;
  'system:ontology_evolved': SystemOntologyPayload;
  'system:computed_update': SystemComputedPayload;
}

// ---------------------------------------------------------------------------
// Phase 1 Payload Types — Fully defined
// ---------------------------------------------------------------------------

export interface ObjectCreatePayload {
  name: string;
  typeId: string;
  properties?: Record<string, unknown>;
  tags?: string[];
  coordinates?: Coordinates;
  /** Optionally create links at the same time */
  initialLinks?: Array<{
    targetId: string;
    linkTypeId?: string;
    label?: string;
    direction: 'outgoing' | 'incoming';
  }>;
}

export interface ObjectUpdatePayload {
  objectId: string;
  updates: {
    name?: string;
    metadata?: Record<string, unknown>;
    coordinates?: Coordinates;
  };
}

export interface ObjectDeletePayload {
  objectId: string;
  /** Soft delete by default. Hard delete requires explicit flag + admin */
  hard?: boolean;
  reason?: string;
}

export interface ObjectRestorePayload {
  objectId: string;
}

export interface ObjectMergePayload {
  /** The object that survives */
  primaryId: string;
  /** Objects that get merged into primary (then soft-deleted) */
  mergeIds: string[];
  /** Which properties win when there's a conflict */
  resolutions?: Record<string, 'primary' | 'merge' | string>;
}

export interface ObjectSplitPayload {
  objectId: string;
  /** Properties to move to the new object */
  splitProperties: string[];
  /** Links to move to the new object */
  splitLinkIds?: string[];
  newName: string;
  newTypeId?: string;
}

export interface ObjectRetypePayload {
  objectId: string;
  newTypeId: string;
  /** Map old property keys to new ones if the type has different expected props */
  propertyMapping?: Record<string, string>;
}

export interface LinkCreatePayload {
  sourceId: string;
  targetId: string;
  linkTypeId?: string;
  label?: string;
  properties?: Record<string, unknown>;
  /** Confidence of this relationship (0-1) */
  confidence?: number;
}

export interface LinkUpdatePayload {
  linkId: string;
  updates: {
    label?: string;
    linkTypeId?: string;
    properties?: Record<string, unknown>;
    confidence?: number;
  };
}

export interface LinkDeletePayload {
  linkId: string;
}

export interface LinkReversePayload {
  linkId: string;
}

export interface PropertySetPayload {
  objectId: string;
  key: string;
  value: unknown;
  /** Optional: specify the data type for validation */
  valueType?: 'string' | 'number' | 'boolean' | 'date' | 'json' | 'url' | 'email';
}

export interface PropertyUpdatePayload {
  objectId: string;
  key: string;
  value: unknown;
  previousValue?: unknown;
}

export interface PropertyDeletePayload {
  objectId: string;
  key: string;
}

export interface PropertyBulkSetPayload {
  objectId: string;
  properties: Record<string, unknown>;
}

export interface TagPayload {
  objectId: string;
  tag: string;
}

export type AnnotationKind = 'note' | 'comment' | 'correction' | 'flag' | 'question';

export interface AnnotationCreatePayload {
  objectId: string;
  kind: AnnotationKind;
  content: string;
  /** For corrections: which property is being corrected */
  targetProperty?: string;
  /** For corrections: what the correct value should be */
  suggestedValue?: unknown;
  /** Priority for flags */
  priority?: 'low' | 'medium' | 'high' | 'critical';
}

export interface AnnotationUpdatePayload {
  annotationId: string;
  content: string;
}

export interface AnnotationDeletePayload {
  annotationId: string;
}

export interface AnnotationResolvePayload {
  annotationId: string;
  /** Was the correction applied? */
  applied: boolean;
  resolution?: string;
}

// ---------------------------------------------------------------------------
// Phase 2 Payload Types — Stubs with key fields
// ---------------------------------------------------------------------------

export interface ActionPayload {
  actionId: string;
  reason?: string;
}

export interface ActionDeferPayload {
  actionId: string;
  deferUntil: string; // ISO date
  reason?: string;
}

export interface ActionExecutePayload {
  actionId: string;
  /** Override parameters before execution */
  overrides?: Record<string, unknown>;
}

export interface ActionCustomizePayload {
  actionId: string;
  modifications: Record<string, unknown>;
}

export interface ActionCreatePayload {
  name: string;
  description: string;
  objectId?: string;
  actionType: string;
  parameters: Record<string, unknown>;
}

export interface PatternPayload {
  patternId: string;
  reason?: string;
}

export interface PatternEscalatePayload {
  patternId: string;
  assignTo?: string;
  urgency: 'normal' | 'high' | 'critical';
  message?: string;
}

// ---------------------------------------------------------------------------
// System Payload Types
// ---------------------------------------------------------------------------

export interface SystemFeedbackPayload {
  operationId: string;
  feedbackType: 'correction' | 'confirmation' | 'rejection' | 'new_knowledge';
  originalSignalId?: string;
}

export interface SystemMergePayload {
  survivorId: string;
  mergedIds: string[];
  mergedBy: 'resolver' | 'user';
}

export interface SystemArchivePayload {
  objectId: string;
  reason: 'low_vitality' | 'orphaned' | 'stale' | 'duplicate';
  vitalityScore: number;
}

export interface SystemOntologyPayload {
  typeId: string;
  evolutionType: 'new_type' | 'new_property' | 'new_interface' | 'type_merge';
}

export interface SystemComputedPayload {
  objectId: string;
  propertyKey: string;
  computedValue: unknown;
  formula: string;
}

// ---------------------------------------------------------------------------
// Operation Result — What comes back after execution
// ---------------------------------------------------------------------------

export interface OperationResult<T extends OperationKind = OperationKind> {
  /** The operation that was executed */
  operationId: string;

  /** Was it successful? */
  success: boolean;

  /** The created/updated entity data */
  data?: Record<string, unknown>;

  /** Error message if failed */
  error?: string;

  /** Error code for programmatic handling */
  errorCode?: OperationErrorCode;

  /** Graph events generated by this operation */
  events: GraphEvent[];

  /** Feedback signal to send to the pipeline (if any) */
  feedbackSignal?: FeedbackSignal | null;

  /** Data needed to undo this operation */
  undoData?: Record<string, unknown>;

  /** Duration in ms */
  durationMs: number;
}

export type OperationErrorCode =
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'VALIDATION_FAILED'
  | 'UNAUTHORIZED'
  | 'CONFLICT'              // concurrent modification
  | 'DEPENDENCY_ERROR'      // can't delete: has dependents
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

// ---------------------------------------------------------------------------
// Graph Events — Emitted after every operation for real-time sync
// ---------------------------------------------------------------------------

export interface GraphEvent {
  /** Event type compatible with existing SSE event types */
  type: GraphEventType;
  /** Primary object affected */
  objectId?: string;
  /** Link affected (if relevant) */
  linkId?: string;
  /** Event-specific data */
  data: Record<string, unknown>;
  /** ISO timestamp */
  timestamp: string;
}

export type GraphEventType =
  // Existing SSE event types (from emitter.ts)
  | 'entity:created'
  | 'entity:updated'
  | 'entity:deleted'
  | 'entity:restored'
  | 'entity:merged'
  | 'link:created'
  | 'link:updated'
  | 'link:deleted'
  | 'link:reversed'
  | 'property:changed'
  | 'tag:changed'
  | 'annotation:created'
  | 'annotation:resolved'
  | 'pattern:confirmed'
  | 'pattern:dismissed'
  | 'action:executed'
  | 'action:approved'
  | 'action:rejected'
  // New event types for Phases 3-5
  | 'view:saved'
  | 'automation:triggered'
  | 'ontology:type_changed'
  | 'system:feedback_generated';

// ---------------------------------------------------------------------------
// Feedback Signal — User actions converted to pipeline signals
// ---------------------------------------------------------------------------

export interface FeedbackSignal {
  /** Unique source ID: 'user_action:{operationId}' */
  sourceId: string;
  userId: string;
  serviceType: 'user_action';
  signalType: FeedbackSignalType;
  payload: Record<string, unknown>;
}

export type FeedbackSignalType =
  | 'entity_correction'      // user corrected a property → extractor was wrong
  | 'entity_creation'        // user created entity manually → new knowledge
  | 'entity_deletion'        // user deleted entity → it was noise/duplicate
  | 'entity_merge'           // user merged entities → resolver missed duplicate
  | 'entity_retype'          // user changed type → classifier was wrong
  | 'link_creation'          // user created link → new relationship discovered
  | 'link_deletion'          // user deleted link → false relationship
  | 'action_approved'        // user approved proposed action → pattern is good
  | 'action_rejected'        // user rejected proposed action → pattern is noise
  | 'pattern_confirmed'      // user confirmed pattern → reinforce
  | 'pattern_dismissed'      // user dismissed pattern → suppress
  | 'annotation_correction'  // user flagged something as wrong
  | 'general_feedback';      // catch-all

// ---------------------------------------------------------------------------
// Shared Value Types
// ---------------------------------------------------------------------------

export interface Coordinates {
  lat: number;
  lng: number;
  altitude?: number;
  accuracy?: number;
}

// ---------------------------------------------------------------------------
// Undo System Types
// ---------------------------------------------------------------------------

export interface UndoEntry {
  operationId: string;
  kind: OperationKind;
  undoData: Record<string, unknown>;
  description: string;
  createdAt: string;
  /** Undo operations expire after 30 minutes */
  expiresAt: string;
}

// ---------------------------------------------------------------------------
// Middleware Types — For the bus pipeline
// ---------------------------------------------------------------------------

export type MiddlewareFn = (
  operation: Operation,
  next: () => Promise<OperationResult>
) => Promise<OperationResult>;

export interface MiddlewareConfig {
  name: string;
  /** Lower number = runs first */
  priority: number;
  /** Only run for these operation kinds (empty = all) */
  kinds?: OperationKind[];
  fn: MiddlewareFn;
}

// ---------------------------------------------------------------------------
// Query Types — For read operations
// ---------------------------------------------------------------------------

export interface ObjectSearchQuery {
  /** Full-text search across name, properties, annotations */
  query?: string;
  /** Filter by ontology types */
  types?: string[];
  /** Filter by property values */
  properties?: PropertyFilter[];
  /** Filter by date range (created_at) */
  dateRange?: { from?: string; to?: string };
  /** Minimum number of links */
  minConnections?: number;
  /** Maximum number of links */
  maxConnections?: number;
  /** Filter by interface (e.g., 'locatable', 'temporal') */
  hasInterface?: string;
  /** Only objects linked to this specific object */
  linkedTo?: string;
  /** Minimum confidence score */
  minConfidence?: number;
  /** Filter by tags */
  tags?: string[];
  /** Include soft-deleted objects */
  includeDeleted?: boolean;
  /** Filter by creator */
  createdBy?: 'pipeline' | 'user' | string;
  /** Sort */
  sort?: {
    field: 'name' | 'created_at' | 'updated_at' | 'confidence' | 'link_count';
    order: 'asc' | 'desc';
  };
  /** Pagination */
  limit?: number;
  offset?: number;
  /** Include aggregate stats in response */
  includeStats?: boolean;
}

export interface PropertyFilter {
  key: string;
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte'
    | 'contains' | 'starts_with' | 'ends_with'
    | 'exists' | 'not_exists'
    | 'in' | 'not_in';
  value?: unknown;
  values?: unknown[];
}

export interface SearchResult {
  objects: ObjectWithMeta[];
  total: number;
  stats?: SearchStats;
}

export interface ObjectWithMeta {
  id: string;
  name: string;
  typeId: string;
  typeName?: string;
  typeColor?: string;
  typeShape?: string;
  confidence: number;
  linkCount: number;
  properties: Record<string, unknown>;
  tags: string[];
  coordinates?: Coordinates;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  /** Snippet from matching property/annotation for search results */
  matchSnippet?: string;
}

export interface SearchStats {
  byType: Array<{ type: string; typeName: string; count: number; color?: string }>;
  byDate: Array<{ date: string; count: number }>;
  byCreator: { pipeline: number; user: number };
  avgConfidence: number;
  totalLinks: number;
}

// ---------------------------------------------------------------------------
// Object Detail Types — For ObjectView component
// ---------------------------------------------------------------------------

export interface ObjectDetail {
  object: ObjectWithMeta;
  properties: ObjectPropertyRecord[];
  links: {
    outgoing: LinkWithTarget[];
    incoming: LinkWithTarget[];
  };
  timeline: GraphEventRecord[];
  annotations: AnnotationRecord[];
  sources: DataSignalSummary[];
  ontologyType: OntologyTypeInfo | null;
  computedProperties?: ComputedPropertyRecord[];
}

export interface ObjectPropertyRecord {
  id: string;
  key: string;
  value: unknown;
  valueType?: string;
  source: 'extracted' | 'computed' | 'manual';
  confidence?: number;
  updatedAt: string;
  updatedBy?: string;
}

export interface LinkWithTarget {
  linkId: string;
  linkTypeId?: string;
  linkLabel?: string;
  direction: 'outgoing' | 'incoming';
  confidence?: number;
  target: {
    id: string;
    name: string;
    typeId: string;
    typeName?: string;
    typeColor?: string;
  };
  createdAt: string;
}

export interface GraphEventRecord {
  id: string;
  eventType: string;
  objectId?: string;
  data: Record<string, unknown>;
  createdAt: string;
  source?: string;
}

export interface AnnotationRecord {
  id: string;
  kind: AnnotationKind;
  content: string;
  targetProperty?: string;
  suggestedValue?: unknown;
  priority?: string;
  resolved: boolean;
  resolution?: string;
  createdAt: string;
  updatedAt: string;
  userId: string;
}

export interface DataSignalSummary {
  sourceId: string;
  serviceType: string;
  signalType: string;
  processedAt?: string;
  /** Just the key fields, not the full payload */
  summary: string;
}

export interface OntologyTypeInfo {
  id: string;
  name: string;
  color?: string;
  shape?: string;
  icon?: string;
  expectedProperties: Array<{
    key: string;
    label: string;
    valueType: string;
    required: boolean;
  }>;
  interfaces: string[];
  parentTypeId?: string;
}

export interface ComputedPropertyRecord {
  key: string;
  value: unknown;
  formula: string;
  computedAt: string;
}