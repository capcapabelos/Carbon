// lib/executors/handshake/ot-sync.ts
// ═══════════════════════════════════════════════════════════════════
// OT sync — Fase 4.1.2 — funciones puras
// ═══════════════════════════════════════════════════════════════════
//
// Materializa `ResolvedOtItem[]` (output del handshake executor) en
// rows listas para upsert en `objects`. NO toca DB en este archivo —
// el persistence layer vive en 4.1.3.
//
// Principios (ver approach Fase 4.1):
//   1. El sync respeta literalmente lo que el handshake declara.
//   2. Properties sin inbound binding NO se tocan (preserve OT meaning).
//   3. Determinismo total: misma (handshakeHash, identity) → misma key.
//   4. Service-agnostic: opera sobre ResolvedOtItem (post-adapter).
//
// Funciones públicas
// ──────────────────
//   shouldSync(contract)                → boolean
//   resolvePrimaryKey(item, id, hash)   → { primaryKey } | { skip }
//   resolveName(item, ot, inbound, pk)  → string
//   buildIdempotencyKey(...)            → string (sha256 hex)
//   applyConflictPolicy(prep, exist, p) → { action: 'insert'|'update'|'skip' }
//   buildPreparedRow(input)             → PreparedRow | { skip }
//   getConflictPolicy(handshake)        → ConflictResolution
// ═══════════════════════════════════════════════════════════════════

import crypto from 'crypto';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { emitOntologyChange } from '@/lib/chains';
import type {
  Handshake,
  HandshakeContract,
  Identity,
  InboundBinding,
} from '@/lib/handshake/types';
import type {
  HandshakeOtSyncResult,
  LoadedHandshake,
  LoadedObjectTypeMeta,
  ResolvedIdentity,
  ResolvedOtItem,
} from './types';

// ──────────────────────────────────────────────────────────────────
// Errors tipados
// ──────────────────────────────────────────────────────────────────

export class NotImplementedIdentityKindError extends Error {
  readonly kind: Identity['kind'];
  constructor(kind: Identity['kind']) {
    super(`Identity kind '${kind}' is declared but not implemented in v1`);
    this.name = 'NotImplementedIdentityKindError';
    this.kind = kind;
    Object.setPrototypeOf(this, NotImplementedIdentityKindError.prototype);
  }
}

export class NotImplementedConflictPolicyError extends Error {
  readonly policy: ConflictResolution;
  constructor(policy: ConflictResolution) {
    super(`Conflict resolution policy '${policy}' is declared but not implemented in v1`);
    this.name = 'NotImplementedConflictPolicyError';
    this.policy = policy;
    Object.setPrototypeOf(this, NotImplementedConflictPolicyError.prototype);
  }
}

// ──────────────────────────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────────────────────────

export type ConflictResolution = 'service-wins' | 'ot-wins' | 'last-write-wins' | 'manual';

/** Default cuando handshake.policies.conflictResolution no está seteado. */
export const DEFAULT_CONFLICT_POLICY: ConflictResolution = 'service-wins';

/**
 * Row lista para upsert. Espejo del shape del legacy ot-sync.ts para
 * compartir conflict target `(object_type_id, user_id, primary_key)`.
 */
export interface PreparedRow {
  /** Para dedup intra-batch (rows con mismo conflict target colapsan). */
  conflictKey: string;
  /** Raw response item (audit). */
  raw: unknown;
  /** Payload listo para INSERT INTO objects(...). */
  row: {
    object_type_id:         string;
    workspace_id:           string;
    user_id:                string;
    name:                   string;
    primary_key:            string;
    properties:             Record<string, unknown>;
    status:                 'active';
    created_by:             string;
    metadata:               Record<string, unknown>;
    source_idempotency_key: string;
  };
}

/** Subset de la fila existente que la conflict policy necesita ver. */
export interface ExistingRowMeta {
  id:         string;
  properties: Record<string, unknown>;
  /** Reservado para `last-write-wins` (Fase 4.7). */
  updatedAt?: string | null;
}

export type ConflictAction =
  | { kind: 'insert'; row: PreparedRow['row'] }
  | { kind: 'update'; row: PreparedRow['row'] }
  | { kind: 'skip';   reason: string };

export type ResolvePrimaryKeyResult =
  | { primaryKey: string }
  | { skip: true; reason: string };

// ──────────────────────────────────────────────────────────────────
// shouldSync
// ──────────────────────────────────────────────────────────────────

/**
 * El handshake.contract decide si la pipeline escribe a `objects`.
 *   inbound    → SÍ (service emite, OT recibe)
 *   reciprocal → SÍ (bi-sync, response enriquece OT)
 *   outbound   → NO (fire-and-forget, OT ya tenía la verdad)
 */
export function shouldSync(contract: HandshakeContract): boolean {
  return contract === 'inbound' || contract === 'reciprocal';
}

// ──────────────────────────────────────────────────────────────────
// resolvePrimaryKey
// ──────────────────────────────────────────────────────────────────

/**
 * Calcula el `primary_key` de una ResolvedOtItem según la identity
 * declarada en el handshake.
 *
 *   externalId  → item.externalIdentity.externalId (capturado del response)
 *   fieldMatch  → item.externalIdentity.externalId / .mergeKeys (response-side)
 *                  → fallback request-side: requestIdentity.mergeFields
 *                    (Fase 8.2 — habilita servicios user-keyed: DynamoDB,
 *                    Postgres, Stripe-customer, Salesforce External_ID)
 *   insertOnly  → sha256(handshakeHash + canonicalize(raw))
 *                  · determinístico → replay-safe sin uuid run-time
 *   compound    → throws NotImplementedIdentityKindError (v1 out of scope)
 *   none        → unreachable (contract=outbound short-circuita arriba)
 *
 * El parámetro `requestIdentity` (opcional) es la identity ya resuelta
 * en el pipeline pre-execute. Para fieldMatch user-keyed es la única
 * fuente de verdad — el response no trae las keys porque el cliente
 * las envió.
 */
export function resolvePrimaryKey(
  item:           ResolvedOtItem,
  identity:       Identity,
  handshakeHash:  string,
  requestIdentity?: ResolvedIdentity,
): ResolvePrimaryKeyResult {
  switch (identity.kind) {
    case 'externalId': {
      const id = item.externalIdentity?.externalId;
      if (id == null || id === '') {
        return {
          skip:   true,
          reason: `externalId identity declared but service response did not return an id`,
        };
      }
      return { primaryKey: String(id) };
    }

    case 'fieldMatch': {
      // Path A — response-side identity (Airtable upsert: server devuelve recordId).
      const id = item.externalIdentity?.externalId;
      if (id != null && id !== '') {
        return { primaryKey: String(id) };
      }

      // Path B — Fase 8.2 — response-side mergeKeys captured by the adapter.
      // Algunos adapters (futuros) capturan los key fields del response
      // crudo; los componemos como PK readable.
      const responseMergeKeys = item.externalIdentity?.mergeKeys;
      if (responseMergeKeys && Object.keys(responseMergeKeys).length > 0) {
        return { primaryKey: composeFieldMatchPk(responseMergeKeys) };
      }

      // Path C — Fase 8.2 — request-side fallback. El cliente envió las
      // keys (caso DynamoDB user-keyed). La identity resuelta pre-execute
      // las contiene — son la única fuente de verdad cuando el response
      // no las echo'a (el típico PutItem-style API).
      if (requestIdentity?.kind === 'fieldMatch'
          && Object.keys(requestIdentity.mergeFields).length > 0) {
        return { primaryKey: composeFieldMatchPk(requestIdentity.mergeFields) };
      }

      return {
        skip:   true,
        reason: 'fieldMatch identity but neither response nor request resolved any merge keys',
      };
    }

    case 'insertOnly':
      // PK derivada del contenido del item — determinística.
      // Mismo response → misma PK → upsert idempotente en replay.
      return {
        primaryKey: sha256Hex(handshakeHash + ':' + canonicalize(item.raw)).slice(0, 32),
      };

    case 'compound':
      throw new NotImplementedIdentityKindError('compound');

    case 'none':
      // Unreachable: contract sería 'outbound' y shouldSync() ya filtró.
      return {
        skip:   true,
        reason: `identity.kind='none' is unreachable in sync layer (outbound contract should short-circuit)`,
      };

    default: {
      const exhaustive: never = identity;
      throw new Error(`Unknown identity kind: ${JSON.stringify(exhaustive)}`);
    }
  }
}

/**
 * Compone una primary_key readable desde un mergeFields/mergeKeys map.
 * Sort keys alfabéticamente (determinismo) y join values con `|`. Para
 * single-key tables, la PK es solo el value (sin separador).
 *
 *   { customerId: 'cust_001' }                  → 'cust_001'
 *   { pk: 'EVENT', sk: '2026-04-27' }           → 'EVENT|2026-04-27'
 *   { pk: 'EVENT', sk: 1700000000 }             → 'EVENT|1700000000'
 *
 * Determinístico: misma identity → misma PK. Compatible con el
 * conflict target `(object_type_id, user_id, primary_key)`.
 */
function composeFieldMatchPk(mergeFields: Record<string, unknown>): string {
  const keys = Object.keys(mergeFields).sort();
  if (keys.length === 0) return ''; // unreachable — caller filtra con length>0
  if (keys.length === 1) return stringifyKeyValue(mergeFields[keys[0]]);
  return keys.map((k) => stringifyKeyValue(mergeFields[k])).join('|');
}

function stringifyKeyValue(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string')  return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  // Objetos/arrays raros como mergeKey value — JSON-stringify defensivo.
  try { return JSON.stringify(value); } catch { return String(value); }
}

// ──────────────────────────────────────────────────────────────────
// resolveName
// ──────────────────────────────────────────────────────────────────

/**
 * `objects.name` se materializa así (en orden):
 *   1. Si el OT tiene `titleColumn` Y existe inbound binding para esa
 *      property Y el item.properties la tiene poblada → ese valor.
 *   2. Fallback → primary_key.
 *
 * Conexión directa con la configuración del handshake: si el usuario
 * NO declaró binding para titleColumn, el name será el externalId.
 * Sigue siendo SU elección — no inventamos.
 */
export function resolveName(
  item:       ResolvedOtItem,
  ot:         LoadedObjectTypeMeta,
  inbound:    InboundBinding[],
  primaryKey: string,
): string {
  if (!ot.titleColumn) return primaryKey;

  const titleBinding = inbound.find((b) => b.otProperty === ot.titleColumn);
  if (!titleBinding) return primaryKey;

  const v = item.properties[ot.titleColumn];
  if (v == null) return primaryKey;

  return String(v);
}

// ──────────────────────────────────────────────────────────────────
// buildIdempotencyKey
// ──────────────────────────────────────────────────────────────────

/**
 * SHA-256 hex sobre payload canónico. Determinístico:
 *   misma (handshakeHash, primaryKey, identityKind) → mismo key.
 *
 * Para `insertOnly` añadimos el contenido canonical del item al hash
 * porque la PK es sintética; sin el contenido, todos los items del
 * batch colisionarían en la misma idempotency_key (UNIQUE constraint
 * los rechazaría).
 */
export function buildIdempotencyKey(input: {
  handshakeHash: string;
  primaryKey:    string;
  item:          ResolvedOtItem;
  identityKind:  Identity['kind'];
}): string {
  const payload = canonicalize({
    h:    input.handshakeHash,
    pk:   input.primaryKey,
    item: input.identityKind === 'insertOnly' ? input.item.raw : null,
  });
  return sha256Hex(payload);
}

// ──────────────────────────────────────────────────────────────────
// applyConflictPolicy
// ──────────────────────────────────────────────────────────────────

/**
 * Decide qué hacer cuando una row preparada coincide (por primary_key)
 * con una existente en `objects`. La policy gobierna si sobrescribimos,
 * skipeamos o lanzamos a una review queue (futuro).
 *
 * Crítico: en `service-wins`, el merge `{...existing.properties, ...prepared.properties}`
 * preserva propiedades del OT que NO están en inbound bindings. Esto
 * encaja con el principio "respetar la configuración del handshake":
 * `prepared.properties` solo contiene properties con inbound binding
 * declarado.
 */
export function applyConflictPolicy(
  prepared: PreparedRow['row'],
  existing: ExistingRowMeta | null,
  policy:   ConflictResolution,
): ConflictAction {
  if (!existing) {
    return { kind: 'insert', row: prepared };
  }

  switch (policy) {
    case 'service-wins': {
      // Properties no declaradas en inbound se preservan; las declaradas
      // (presentes en prepared.properties) se sobrescriben.
      const merged = { ...existing.properties, ...prepared.properties };
      return { kind: 'update', row: { ...prepared, properties: merged } };
    }

    case 'ot-wins': {
      // El OT manda — solo escribimos properties que no existen aún.
      const newProps: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(prepared.properties)) {
        if (!Object.prototype.hasOwnProperty.call(existing.properties, k)) {
          newProps[k] = v;
        }
      }
      if (Object.keys(newProps).length === 0) {
        return { kind: 'skip', reason: 'ot-wins: existing row has all declared properties' };
      }
      const merged = { ...existing.properties, ...newProps };
      return { kind: 'update', row: { ...prepared, properties: merged } };
    }

    case 'last-write-wins':
    case 'manual':
      throw new NotImplementedConflictPolicyError(policy);

    default: {
      const exhaustive: never = policy;
      throw new Error(`Unknown conflict policy: ${String(exhaustive)}`);
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// getConflictPolicy
// ──────────────────────────────────────────────────────────────────

/** Lee la policy del handshake con default `service-wins`. */
export function getConflictPolicy(handshake: Handshake): ConflictResolution {
  return handshake.policies.conflictResolution ?? DEFAULT_CONFLICT_POLICY;
}

// ──────────────────────────────────────────────────────────────────
// buildPreparedRow — compositor
// ──────────────────────────────────────────────────────────────────

export interface BuildPreparedRowInput {
  item:        ResolvedOtItem;
  loaded:      LoadedHandshake;
  workspaceId: string;
  userId:      string;
  executionId: string;
  /**
   * Fase 8.2 — identity ya resuelta del request (pre-execute). Cuando
   * el identity kind es `fieldMatch` y el response no devuelve ids
   * (caso DynamoDB user-keyed), `resolvePrimaryKey` deriva la PK desde
   * `requestIdentity.mergeFields`. Optional para retro-compat.
   */
  requestIdentity?: ResolvedIdentity;
}

export type BuildPreparedRowResult =
  | { ok: true; prepared: PreparedRow }
  | { ok: false; skip: true; reason: string };

export function buildPreparedRow(input: BuildPreparedRowInput): BuildPreparedRowResult {
  const { item, loaded, workspaceId, userId, executionId, requestIdentity } = input;
  const { handshake, ot } = loaded;

  // 1. Resolver primary_key (Fase 8.2 — propaga requestIdentity para
  //    fieldMatch user-keyed services).
  const pkRes = resolvePrimaryKey(
    item, handshake.identity, handshake.handshakeHash, requestIdentity,
  );
  if ('skip' in pkRes) {
    return { ok: false, skip: true, reason: pkRes.reason };
  }
  const primaryKey = pkRes.primaryKey;

  // 2. Resolver name
  const name = resolveName(item, ot, handshake.inbound, primaryKey);

  // 3. Idempotency key
  const idempotencyKey = buildIdempotencyKey({
    handshakeHash: handshake.handshakeHash,
    primaryKey,
    item,
    identityKind: handshake.identity.kind,
  });

  // 4. Metadata audit
  const metadata = {
    external_source: {
      handshake_id:           handshake.id,
      handshake_hash:         handshake.handshakeHash,
      action_type_id:         handshake.actionTypeId,
      action_type_version_id: handshake.actionTypeVersionId,
      service:                handshake.service,
      resource:               handshake.resource,
      operation:              handshake.operation,
      execution_id:           executionId,
      synced_at:              new Date(0).toISOString(), // placeholder; persistence layer (4.1.3) lo reemplaza
      raw:                    item.raw,
    },
  };

  return {
    ok: true,
    prepared: {
      conflictKey: `${ot.id}|${userId}|${primaryKey}`,
      raw:         item.raw,
      row: {
        object_type_id:         ot.id,
        workspace_id:           workspaceId,
        user_id:                userId,
        name,
        primary_key:            primaryKey,
        properties:             item.properties,
        status:                 'active',
        created_by:             `handshake:${handshake.id}`,
        metadata,
        source_idempotency_key: idempotencyKey,
      },
    },
  };
}

// ──────────────────────────────────────────────────────────────────
// Helpers (privados)
// ──────────────────────────────────────────────────────────────────

// ══════════════════════════════════════════════════════════════════
// Fase 4.1.3 — Persistence layer
// ══════════════════════════════════════════════════════════════════
//
// `syncOutputToOntology` orquesta build → fetch existing → apply
// policy → bulk upsert → emit. Reusa las funciones puras de arriba.
//
// Decisión arquitectónica:
//   El merge para `service-wins` se hace EN APP (TS) antes del UPSERT,
//   NO en DB. La razón: Supabase `.upsert()` con `onConflict` sobre-
//   escribe la columna `properties` entera. Sin pre-fetch, properties
//   del OT no declaradas en inbound bindings se perderían.
//
//   Coste: 1 SELECT batch extra. Beneficio: el principio "el sync
//   respeta literalmente lo que el handshake declara" se cumple a
//   nivel de DB, no solo en lógica.
// ══════════════════════════════════════════════════════════════════

export interface SyncContext {
  workspaceId:           string;
  userId:                string;
  executionId:           string;
  // Chain context (opcional — propagated a emitOntologyChange)
  rootExecutionId?:      string | null;
  rootTraceId?:          string | null;
  depth?:                number;
}

/**
 * Ejecuta el sync completo. Best-effort: errores per-row se acumulan
 * en `result.errors`; nunca throws (excepto NotImplemented* errors
 * que ya emergerían de buildPreparedRow / applyConflictPolicy).
 *
 * Algoritmo:
 *   1. shortCircuit si !shouldSync(contract)
 *   2. buildPreparedRow per item — accumula skips
 *   3. dedupe intra-batch por conflictKey (último gana)
 *   4. fetchExisting batch (single SELECT)
 *   5. applyConflictPolicy per row → insertBatch | updateBatch | skip
 *   6. tryBulkUpsert (combinado); fallback per-row si falla
 *   7. emitOntologyChange per row exitosa
 */
export async function syncOutputToOntology(input: {
  loaded: LoadedHandshake;
  items:  ResolvedOtItem[];
  ctx:    SyncContext;
  /** Fase 8.2 — identity resuelta del request, para fallback en fieldMatch. */
  requestIdentity?: ResolvedIdentity;
}): Promise<HandshakeOtSyncResult> {
  const { loaded, items, ctx, requestIdentity } = input;
  const { handshake } = loaded;
  const result: HandshakeOtSyncResult = {
    upserted: 0, updated: 0, skipped: 0, errors: [],
  };

  // 1. Short-circuit
  if (!shouldSync(handshake.contract)) return result;
  if (items.length === 0)               return result;

  // 2. Build rows
  const built: PreparedRow[] = [];
  for (const item of items) {
    const r = buildPreparedRow({ item, loaded, ...ctx, requestIdentity });
    if (!r.ok) {
      result.skipped++;
      continue;
    }
    built.push(r.prepared);
  }
  if (built.length === 0) return result;

  // 3. Dedupe intra-batch (último gana)
  const dedupeMap = new Map<string, PreparedRow>();
  for (const p of built) dedupeMap.set(p.conflictKey, p);
  const deduped = Array.from(dedupeMap.values());

  // 4. Fetch existing rows (single SELECT batch)
  const existing = await fetchExistingRows(deduped, loaded.ot.id, ctx.userId);

  // 5. Apply conflict policy per row
  const policy = getConflictPolicy(handshake);
  const insertBatch: PreparedRow[] = [];
  const updateBatch: PreparedRow[] = [];

  for (const p of deduped) {
    const ex = existing.get(p.conflictKey) ?? null;
    const action = applyConflictPolicy(p.row, ex, policy);
    switch (action.kind) {
      case 'insert':
        insertBatch.push({ ...p, row: action.row });
        break;
      case 'update':
        updateBatch.push({ ...p, row: action.row });
        break;
      case 'skip':
        result.skipped++;
        break;
    }
  }

  const allRows = [...insertBatch, ...updateBatch];
  if (allRows.length === 0) return result;

  // 6. Try bulk upsert; if fails → fallback per-row
  const bulkOk = await tryBulkUpsert(
    allRows, insertBatch.length, result, loaded, ctx,
  );
  if (!bulkOk) {
    await fallbackPerRow(allRows, insertBatch.length, result, loaded, ctx);
  }

  return result;
}

// ══════════════════════════════════════════════════════════════════
// Fase 4.1.4 — Reciprocal create branch (otRowId-anchored)
// ══════════════════════════════════════════════════════════════════
//
// Caso especial: el caller tiene un OT row local (objects.id = uuid)
// SIN externalId aún. Dispara `record:create` reciprocal hacia el
// servicio. Cuando el response trae el id capturado, NO podemos hacer
// upsert por primary_key=externalId — crearíamos un row nuevo y
// dejaríamos el local huérfano. Solución: UPDATE WHERE id = otRowId.
//
// Solo aplica para `contract='reciprocal' && operation='create'`. Para
// `update` y `upsert` reciprocal, el otRow ya tiene el externalId
// persistido como primary_key — el path estándar funciona.
//
// El caller (handshakeExecutor) decide qué path usar; este módulo
// expone ambos como funciones distintas.
// ══════════════════════════════════════════════════════════════════

export async function syncReciprocalCreate(input: {
  otRowId: string;
  item:    ResolvedOtItem;
  loaded:  LoadedHandshake;
  ctx:     SyncContext;
  /** Fase 8.2 — identity resuelta del request, para fallback en fieldMatch. */
  requestIdentity?: ResolvedIdentity;
}): Promise<HandshakeOtSyncResult> {
  const { otRowId, item, loaded, ctx, requestIdentity } = input;
  const { handshake } = loaded;
  const result: HandshakeOtSyncResult = {
    upserted: 0, updated: 0, skipped: 0, errors: [],
  };

  // Defensa: aunque el caller debería filtrar, el contract debe sincronizar.
  if (!shouldSync(handshake.contract)) return result;

  // 1. Build prepared row — primary_key derivado del response Y/O del
  //    request (Fase 8.2 fallback).
  const built = buildPreparedRow({ item, loaded, ...ctx, requestIdentity });
  if (!built.ok) {
    result.skipped++;
    return result;
  }

  // 2. Fetch existing por id local — NO por primary_key. Esto es lo
  //    que diferencia este path del estándar.
  const existing = await fetchExistingByOtRowId(otRowId);
  if (!existing) {
    // El row local fue borrado entre el create call y el sync (race).
    // Registramos error explícito; no creamos row huérfano.
    result.errors.push({
      rowKey:  otRowId,
      message: `OT row ${otRowId} not found (deleted between create call and sync?)`,
    });
    return result;
  }

  // 3. Apply conflict policy — la merge de properties respeta lo que el
  //    handshake declara, igual que en syncOutputToOntology.
  const policy = getConflictPolicy(handshake);
  const action = applyConflictPolicy(built.prepared.row, existing, policy);

  switch (action.kind) {
    case 'skip':
      result.skipped++;
      return result;

    case 'insert':
      // Inalcanzable con existing != null. Defensa contra futuras
      // policies que decidan "insert a pesar de existing".
      result.errors.push({
        rowKey:  otRowId,
        message: 'unexpected insert action with existing row in reciprocal-create branch',
      });
      return result;

    case 'update': {
      const ok = await updateByOtRowId(otRowId, action.row, result, loaded, ctx);
      if (ok) result.updated++;
      return result;
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// fetchExistingByOtRowId — SELECT WHERE id = otRowId
// ──────────────────────────────────────────────────────────────────

async function fetchExistingByOtRowId(otRowId: string): Promise<ExistingRowMeta | null> {
  try {
    const { data, error } = await supabaseRLS
      .from('objects')
      .select('id, properties, updated_at')
      .eq('id', otRowId)
      .maybeSingle();

    if (error || !data) {
      if (error) {
        // eslint-disable-next-line no-console
        console.warn('[handshake/ot-sync] fetchExistingByOtRowId failed:', error.message);
      }
      return null;
    }
    return {
      id:         data.id,
      properties: (data.properties as Record<string, unknown>) ?? {},
      updatedAt:  data.updated_at ?? null,
    };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[handshake/ot-sync] fetchExistingByOtRowId threw:', (err as Error).message);
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// updateByOtRowId — UPDATE WHERE id = otRowId
// ──────────────────────────────────────────────────────────────────

async function updateByOtRowId(
  otRowId:  string,
  finalRow: PreparedRow['row'],
  result:   HandshakeOtSyncResult,
  loaded:   LoadedHandshake,
  ctx:      SyncContext,
): Promise<boolean> {
  const stamped = withSyncTimestamp(finalRow, new Date().toISOString());

  try {
    const { data, error } = await supabaseRLS
      .from('objects')
      .update({
        // Campos mutables — NO tocamos object_type_id, workspace_id,
        // user_id, created_by ni created_at (FK + identity invariantes).
        name:                   stamped.name,
        primary_key:            stamped.primary_key,
        properties:             stamped.properties,
        metadata:               stamped.metadata,
        source_idempotency_key: stamped.source_idempotency_key,
        status:                 stamped.status,
      })
      .eq('id', otRowId)
      .select('id, primary_key')
      .single();

    if (error) {
      result.errors.push({ rowKey: otRowId, message: error.message });
      return false;
    }

    // Emit como 'objects.updated' — siempre es update por definición
    // del path (existing row found by uuid).
    await emitChangeForRow(stamped, data?.id ?? otRowId, true, loaded, ctx);
    return true;
  } catch (err) {
    result.errors.push({ rowKey: otRowId, message: (err as Error).message });
    return false;
  }
}

// ──────────────────────────────────────────────────────────────────
// fetchExistingRows — single SELECT batch
// ──────────────────────────────────────────────────────────────────

async function fetchExistingRows(
  prepared:     PreparedRow[],
  objectTypeId: string,
  userId:       string,
): Promise<Map<string, ExistingRowMeta>> {
  const out = new Map<string, ExistingRowMeta>();
  if (prepared.length === 0) return out;

  const primaryKeys = prepared.map((p) => p.row.primary_key);

  try {
    const { data, error } = await supabaseRLS
      .from('objects')
      .select('id, primary_key, properties, updated_at')
      .eq('object_type_id', objectTypeId)
      .eq('user_id',        userId)
      .in('primary_key',    primaryKeys);

    if (error) {
      // SELECT failure es no-bloqueante: tratamos como "no existing rows"
      // y procedemos. El UPSERT se comportará como insert, lo cual es el
      // peor caso aceptable (sobrescribe en lugar de mergear).
      // eslint-disable-next-line no-console
      console.warn('[handshake/ot-sync] fetchExistingRows failed:', error.message);
      return out;
    }

    for (const r of (data ?? [])) {
      const conflictKey = `${objectTypeId}|${userId}|${r.primary_key}`;
      out.set(conflictKey, {
        id:         r.id,
        properties: (r.properties as Record<string, unknown>) ?? {},
        updatedAt:  r.updated_at ?? null,
      });
    }
    return out;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[handshake/ot-sync] fetchExistingRows threw:', (err as Error).message);
    return out;
  }
}

// ──────────────────────────────────────────────────────────────────
// tryBulkUpsert — single round-trip
// ──────────────────────────────────────────────────────────────────

/**
 * Reemplaza el placeholder `synced_at` con un timestamp real al persistir.
 * Devuelve true si el bulk path tuvo éxito; false → caller hace fallback.
 *
 * `expectedInserts` indica cuántas rows del batch corresponden a inserts
 * (vs updates). El orden del batch es [...insertBatch, ...updateBatch].
 */
async function tryBulkUpsert(
  prepared:        PreparedRow[],
  expectedInserts: number,
  result:          HandshakeOtSyncResult,
  loaded:          LoadedHandshake,
  ctx:             SyncContext,
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  const rows   = prepared.map((p) => withSyncTimestamp(p.row, nowIso));

  try {
    const { data, error } = await supabaseRLS
      .from('objects')
      .upsert(rows, { onConflict: 'object_type_id,user_id,primary_key' })
      .select('id, primary_key');

    if (error) {
      // eslint-disable-next-line no-console
      console.warn('[handshake/ot-sync] bulk upsert failed → fallback per-row:', {
        message: error.message,
        code:    (error as any).code,
        batchSize: prepared.length,
      });
      return false;
    }

    // Count by pre-determined insertion order: first N → upserted, rest → updated.
    const returnedRows = data ?? [];
    const pairable     = Math.min(returnedRows.length, prepared.length);

    for (let i = 0; i < pairable; i++) {
      const r = returnedRows[i];
      const p = prepared[i];
      const isUpdate = i >= expectedInserts;

      if (isUpdate) result.updated++;
      else          result.upserted++;

      await emitChangeForRow(p.row, r?.id ?? null, isUpdate, loaded, ctx);
    }

    // Si Supabase devolvió menos rows de las esperadas, contamos el delta
    // como upserted (ON CONFLICT … DO NOTHING semantics si lo hubiera).
    const delta = prepared.length - returnedRows.length;
    if (delta > 0) result.upserted += delta;

    return true;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[handshake/ot-sync] bulk upsert threw → fallback per-row:', (err as Error).message);
    return false;
  }
}

// ──────────────────────────────────────────────────────────────────
// fallbackPerRow — isolation pattern
// ──────────────────────────────────────────────────────────────────

async function fallbackPerRow(
  prepared:        PreparedRow[],
  expectedInserts: number,
  result:          HandshakeOtSyncResult,
  loaded:          LoadedHandshake,
  ctx:             SyncContext,
): Promise<void> {
  const nowIso = new Date().toISOString();

  for (let i = 0; i < prepared.length; i++) {
    const p        = prepared[i];
    const isUpdate = i >= expectedInserts;

    try {
      const { data, error } = await supabaseRLS
        .from('objects')
        .upsert(withSyncTimestamp(p.row, nowIso), {
          onConflict: 'object_type_id,user_id,primary_key',
        })
        .select('id')
        .single();

      if (error) {
        result.errors.push({
          rowKey:  p.row.primary_key,
          message: error.message,
        });
        continue;
      }

      if (isUpdate) result.updated++;
      else          result.upserted++;

      await emitChangeForRow(p.row, data?.id ?? null, isUpdate, loaded, ctx);
    } catch (err) {
      result.errors.push({
        rowKey:  p.row.primary_key,
        message: (err as Error).message,
      });
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// emitChangeForRow — wrapper de emitOntologyChange
// ──────────────────────────────────────────────────────────────────

async function emitChangeForRow(
  row:      PreparedRow['row'],
  objectId: string | null,
  isUpdate: boolean,
  loaded:   LoadedHandshake,
  ctx:      SyncContext,
): Promise<void> {
  // emitOntologyChange nunca throws — pero capturamos por defensa.
  try {
    await emitOntologyChange({
      eventType:           isUpdate ? 'objects.updated' : 'objects.upserted',
      workspaceId:         ctx.workspaceId,
      objectTypeId:        loaded.ot.id,
      objectId,
      primaryKey:          row.primary_key,
      properties:          row.properties,
      actionTypeId:        loaded.handshake.actionTypeId,
      executedBy:          ctx.userId,
      upstreamExecutionId: ctx.executionId ?? null,
      rootExecutionId:     ctx.rootExecutionId ?? null,
      rootTraceId:         ctx.rootTraceId ?? null,
      depth:               typeof ctx.depth === 'number' ? ctx.depth : 0,
    });
  } catch {
    // Best-effort. Auditing is not blocking.
  }
}

/**
 * Reemplaza el placeholder `synced_at` (de buildPreparedRow) con un
 * timestamp real al momento del persist. Mantiene el resto inmutable.
 */
function withSyncTimestamp(
  row:    PreparedRow['row'],
  nowIso: string,
): PreparedRow['row'] {
  const ext = (row.metadata as { external_source?: Record<string, unknown> }).external_source ?? {};
  return {
    ...row,
    metadata: {
      ...row.metadata,
      external_source: { ...ext, synced_at: nowIso },
    },
  };
}

// ══════════════════════════════════════════════════════════════════
// Helpers privados (used by both pure core + persistence)
// ══════════════════════════════════════════════════════════════════

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * Stable JSON serialization con keys ordenadas — determinístico en
 * cualquier orden de inserción de un Object. Replay-safe.
 */
function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalize).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(obj[k])).join(',') + '}';
}
