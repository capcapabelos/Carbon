// lib/executors/types.ts
// ============================================================================
// Executor interfaces — the contract every service executor must follow
// ============================================================================

/**
 * Credentials resolved from the database.
 * Each service gets whatever keys it stored (apiKey, token, oauth tokens, etc.)
 */
export interface ResolvedCredentials {
  [key: string]: any;
}

/**
 * What the generic endpoint sends to an executor
 */
export interface ExecuteRequest {
  /** e.g. 'message', 'channel', 'event', 'file', 'folder' */
  resource: string;
  /** e.g. 'send', 'getAll', 'create', 'delete' */
  operation: string;
  /** The node's parameters (already cleaned of resource/operation/authentication) */
  parameters: Record<string, any>;
  /** Resolved credentials from DB */
  credentials: ResolvedCredentials;
  /** User ID for audit/logging */
  userId: string;
  /**
   * EX.4 — Wrapper-level idempotency key (SHA-256 hex 64) computed
   * from the canonical envelope (version_id + payload + upstream item
   * + user_key). Adapters that talk to APIs supporting an idempotency
   * header (Stripe Idempotency-Key, Square Idempotency-Key, QuickBooks
   * RequestId, PayPal PayPal-Request-Id) SHOULD forward it as that
   * header so the external service dedupes any retry from our
   * resilience layer.
   *
   * If the adapter generates its own per-call key today (Stripe POST
   * uses randomUUID per call), it should switch to:
   *   `request.idempotencyKey ?? randomUUID()`
   *
   * That way one logical execution → one external key → external
   * dedupe holds even across our internal retries. Adapters whose
   * external API doesn't support an idempotency header simply ignore
   * this field.
   */
  idempotencyKey?: string | null;
}

/**
 * What an executor returns
 */
export interface ExecuteResponse {
  success: boolean;
  data?: any;
  error?: string;
  /** Optional metadata (rate limits, pagination cursors, etc.) */
  meta?: Record<string, any>;
}

/**
 * Every executor module must export this interface.
 *
 * The `operations` map is optional but useful for validation —
 * listing which resource:operation combos are supported.
 */
export interface ServiceExecutor {
  /** Human-readable name for logs */
  name: string;

  /**
   * Execute an operation against the external API.
   * This is the only method that matters.
   */
  execute(request: ExecuteRequest): Promise<ExecuteResponse>;

  /**
   * Optional: paginated streaming contract.
   *
   * Implementers expose their service's native pagination (Range headers,
   * offset cursors, etc.) as an async iterable of row batches.  Enables
   * the ActionType wrapper to process millions of rows with bounded
   * memory: one batch at a time.
   *
   * Yielding `[]` signals a legitimate empty page (rare but valid).  The
   * generator naturally terminates when there are no more pages.  An
   * AbortSignal can be honoured to support user-initiated cancellation.
   */
  streamBatches?(
    request: ExecuteRequest,
    opts: { pageSize: number; signal?: AbortSignal },
  ): AsyncGenerator<StreamBatch, void, void>;

  /**
   * Optional: cheap size probe used to pick the right execution tier.
   *
   * Should return the expected row count WITHOUT fetching data when
   * the service supports it (e.g. PostgREST `HEAD` with
   * `Prefer: count=exact`).  Returns `null` when the service can't
   * tell — the caller falls back to heuristics (params.limit /
   * params.returnAll).
   */
  probeSize?(
    request: ExecuteRequest,
  ): Promise<{ total: number | null }>;

  /**
   * Optional: list of supported operations for validation/discovery.
   * Format: ['message:send', 'channel:getAll', 'event:create', ...]
   */
  supportedOperations?: string[];

  /**
   * Fase 8.5 — Optional: contract types this executor is designed for.
   *
   * Declara los contracts bajo los que este service puede operar
   * legítimamente. Si es undefined, el validator asume compatibilidad
   * con los 3 contratos ontológicos (reciprocal/inbound/outbound) —
   * `stepped` y `governed` (Fase 8.7) son opt-in explícitos porque
   * rotan el eje del mapping (o lo eliminan) y no todos los services
   * los soportan naturalmente.
   *
   * Ejemplos:
   *   · Airtable:      ['governed', 'reciprocal', 'inbound', 'outbound']
   *   · Stripe charge: ['outbound']                (solo write de side-effect)
   *   · npm install:   ['stepped']                 (workflow-only)
   *   · httpRequest:   ['stepped', 'outbound']     (versátil)
   *   · Redis:         ['governed']                (Fase 8.7 — infra volátil)
   *   · Kafka:         ['governed', 'inbound']     (Fase 8.7 — producer + consumer stream)
   */
  supportedContracts?: Array<'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed'>;

  /**
   * Fase 8.8 — override explícito del contract default que el wizard
   * sugiere para una operation específica. Key format: `${resource}:${operation}`
   * o `:${operation}` si el service no usa resources.
   *
   * Tiene precedencia sobre `deriveContractFromOperation` (heurística
   * global read/write/upsert). Útil cuando la heurística devuelve el
   * contract subóptimo — p.ej. Airtable `record:create` debe ser
   * `reciprocal` (necesitamos el recordId de vuelta) aunque la
   * heurística lo clasificaría como `outbound` por "create".
   *
   * Solo declarar keys donde difiera de la heurística. Keys no
   * declarados caen al default heurístico. Precedencia final:
   *   defaultContractPerOperation[key]
   *   → deriveContractFromOperation(operation)
   *   → reconcile vs supportedContracts (si derivado no está soportado, primer soportado)
   *
   * Ejemplo (Airtable):
   *   { 'record:create':  'reciprocal',
   *     'record:update':  'reciprocal',
   *     'record:upsert':  'reciprocal',
   *     'record:delete':  'outbound',
   *     'record:get':     'inbound',
   *     'record:getMany': 'inbound',
   *     'record:search':  'inbound' }
   */
  defaultContractPerOperation?: Record<string, 'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed'>;

  /**
   * Optional: test the connection with the given credentials.
   * Used by the credentials test endpoint.
   */
  testConnection?(credentials: ResolvedCredentials): Promise<{ success: boolean; error?: string }>;
}

/**
 * One page of rows yielded by streamBatches.
 *
 *   items:      the data rows for this page
 *   pageIndex:  zero-based sequence number of the page
 *   total:      the total row count (when the service exposes it,
 *               e.g. PostgREST's Content-Range header) — used to
 *               drive accurate progress bars
 *   hasMore:    true iff another page is expected after this one
 */
export interface StreamBatch {
  items: any[];
  pageIndex: number;
  total: number | null;
  hasMore: boolean;
}

/**
 * Payload sent from the frontend to POST /api/integrations/execute
 */
export interface ExecutePayload {
  /** Raw node type name, e.g. 'n8n-nodes-base.discord' or 'discord' */
  nodeType: string;
  /** Resource being operated on */
  resource: string;
  /** Operation to perform */
  operation: string;
  /** Node parameters (excluding resource/operation/authentication) */
  parameters: Record<string, any>;
}
