// ═══════════════════════════════════════════════════════════════════
// lib/chains/types.ts
//
// Fase 6.3 — Contratos compartidos del motor de execution chains.
//
// Principios
// ──────────
// · Eventos son plain objects JSON-serializables (sobreviven XADD + XREAD).
// · ChainContext es side-channel por referencia dentro del mismo proceso,
//   serializado como plain params cruzando BullMQ boundaries.
// · Todos los tipos exportados deben ser derivables del stream event
//   solo — nada de instancias mutables o callbacks.
// ═══════════════════════════════════════════════════════════════════

// ── Evento en el bus ────────────────────────────────────────────────

export type OntologyEventType =
  | 'objects.upserted'
  | 'objects.updated'
  | 'objects.deleted'
  | 'schedule.tick';   // Fase 6.7+ — cron-based trigger

/**
 * Shape canónica del evento que XADD publica al stream
 * `storely:ontology:{workspaceId}`.
 *
 * Se serializa como único campo `data` (JSON.stringify) en el stream
 * entry — simplifica parsing downstream (XREADGROUP devuelve array plano
 * de key-value pairs).
 */
export interface OntologyEvent {
  /** Tipo canónico del evento. */
  eventType:        OntologyEventType;

  /** Tenant isolation — siempre presente. */
  workspaceId:      string;

  /** OT afectada (null si el evento no refiere a un OT concreto). */
  objectTypeId:     string | null;

  /** ID interno del object en `objects` table (null para schedule.tick). */
  objectId:         string | null;

  /** Primary key value del object (null si no aplica). */
  primaryKey:       string | null;

  /**
   * Columnas cuyos valores cambiaron en esta mutación. Empty array si
   * es upsert fresh (todos "cambiaron"). Undefined = caller no trackeó.
   */
  changedColumns?:  string[];

  /** Snapshot del shape resultante (cap ~256KB, serializable). */
  properties?:      Record<string, any>;

  // ── Chain context propagado desde la ejecución origen ────────────

  /** Action type que causó la mutación (null si fue una API directa). */
  actionTypeId:     string | null;

  /** Clerk userId quien disparó la mutación (null si schedule.tick o API system). */
  executedBy:       string | null;

  /** Execution que causó la mutación (null si fue API directa). */
  upstreamExecutionId: string | null;

  /** Root de la cadena actual (null si API directa). */
  rootExecutionId:  string | null;

  /** Trace id raíz compartido a través de la cadena (32 hex, null si API). */
  rootTraceId:      string | null;

  /** Profundidad del upstream — el child en esta cadena será depth+1. */
  depth:            number;

  /** ISO timestamp de la emisión. */
  emittedAt:        string;
}

// ── Context de chain para propagación in-proc ──────────────────────

export interface ChainContext {
  /** Execution row del padre inmediato. */
  upstreamExecutionId: string;
  /** Root de la cadena — compartido por toda la descendencia. */
  rootExecutionId:     string;
  /** Trace raíz — observabilidad cross-execution. */
  rootTraceId:         string;
  /** Profundidad que tendrá ESTA ejecución (upstream.depth + 1). */
  depth:               number;
}

/**
 * Raw fetch del upstream row para construir ChainContext de un child.
 * Typically fetched vía supabaseAdmin con SELECT mínimo.
 */
export interface ChainSeed {
  id:                  string;
  rootExecutionId:     string;
  rootTraceId:         string | null;
  depth:               number;
  workspaceId:         string;
  actionTypeId:        string;
}

// ── Loop guard ──────────────────────────────────────────────────────

export type LoopGuardReason = 'max_depth' | 'cycle_detected' | 'internal_error';

export interface LoopGuardResult {
  allowed:     boolean;
  reason?:     LoopGuardReason;
  /** Profundidad evaluada (0-based). */
  depth?:      number;
  /** Hard cap activo. */
  maxDepth?:   number;
  /** IDs de ejecuciones ancestras que causaron el ciclo (si detect). */
  cycleWith?:  string[];
  /** Mensaje humano-legible para UI/logs. */
  message?:    string;
}

// ── Dispatcher match (Fase 6.5 consumer) ───────────────────────────

export interface DispatcherMatch {
  /** action_type.id del trigger que matcheó. */
  triggerId:         string;
  /** action_type.id del target a enqueuear. */
  targetActionTypeId: string;
  /** Params resueltos (tras paramMapping JSONata). */
  resolvedParams:    Record<string, any>;
  /** Conditions que pasaron el filter (todas truthy). */
  conditionsPassed:  number;
  /** Conditions totales definidas en el trigger. */
  conditionsTotal:   number;
}

// ── Event bus config ───────────────────────────────────────────────

export interface EventBusConfig {
  /** Cap aproximado del stream (MAXLEN ~). Default 10000. */
  maxLen?:       number;
  /** Block time ms en XREADGROUP. Default 5000. */
  blockMs?:      number;
  /** Count máximo de eventos por XREADGROUP call. Default 10. */
  readCount?:    number;
  /** Min-idle-time ms para XCLAIM de stale events. Default 30000. */
  claimIdleMs?:  number;
}

// ── Consumer handle (devuelto por createConsumer) ──────────────────

export interface ConsumedEvent {
  /** Stream id (timestamp-ms-seq). Usado para XACK. */
  streamId:      string;
  /** Evento deserializado. */
  event:         OntologyEvent;
  /** Cuántas veces se ha intentado procesar este event (delivery count). */
  deliveryCount: number;
}

export interface ConsumerHandle {
  workspaceId:  string;
  groupName:    string;
  consumerName: string;
  /** Lee hasta `readCount` eventos, bloqueando hasta `blockMs`. */
  consume(opts?: { count?: number; blockMs?: number }): Promise<ConsumedEvent[]>;
  /** Marca el event como procesado (XACK). */
  ack(streamId: string): Promise<void>;
  /** Reclama eventos pendientes (XPENDING + XCLAIM) de consumers dead. */
  claimStale(opts?: { minIdleMs?: number; count?: number }): Promise<ConsumedEvent[]>;
  /** Libera la conexión Redis — obligatorio al parar el worker. */
  stop(): Promise<void>;
}
