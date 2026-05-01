// lib/executors/handshake/load.ts
// ═══════════════════════════════════════════════════════════════════
// Handshake loader — Fase 4
// ═══════════════════════════════════════════════════════════════════
//
// Lee las 5 tablas que componen un handshake firmado y reconstruye
// el documento canónico. Resuelve también el adapter del registry.
//
// Service-agnostic: el loader no sabe que existe Airtable. Mira
// `handshakes.service` y le pide al registry el adapter.
// ═══════════════════════════════════════════════════════════════════

import { supabaseRLS } from '@/lib/db/supabase-rls';
import { getAdapter } from '@/lib/handshake/adapters/registry';
import type {
  BindingSource,
  Handshake,
  Identity,
  InboundBinding,
  MergeKey,
  OutboundBinding,
} from '@/lib/handshake/types';
import type { LoadedHandshake } from './types';

export class HandshakeNotFoundError extends Error {
  constructor(actionTypeVersionId: string) {
    super(`No handshake found for action_type_version_id=${actionTypeVersionId}`);
    this.name = 'HandshakeNotFoundError';
    Object.setPrototypeOf(this, HandshakeNotFoundError.prototype);
  }
}

export class HandshakeLoadError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(`HandshakeLoadError: ${message}`);
    this.name = 'HandshakeLoadError';
    Object.setPrototypeOf(this, HandshakeLoadError.prototype);
  }
}

/**
 * Cheap EXISTS check para el dispatcher (Fase 6.5). Decide si una
 * version de action_type tiene un handshake firmado asociado, sin
 * cargar las 5 tablas. Single SELECT COUNT-style query.
 *
 * Si el caller ya planea cargarlo igualmente, usa `loadHandshakeByVersion`
 * y atrapa `HandshakeNotFoundError` — más eficiente. Esta variante es
 * para el routing decision, donde NO queremos cargar si no toca.
 */
export async function hasHandshakeForVersion(
  actionTypeVersionId: string,
): Promise<boolean> {
  if (!actionTypeVersionId) return false;
  const { data, error } = await supabaseRLS
    .from('handshakes')
    .select('id')
    .eq('action_type_version_id', actionTypeVersionId)
    .limit(1);
  if (error) {
    // No bloqueamos el dispatcher por una falla del check; cae al legacy.
    // El handshakeExecutor habría fallado por la misma razón al loadear.
    return false;
  }
  return Array.isArray(data) && data.length > 0;
}

/**
 * Carga el handshake activo para un (action_type_id, version_id).
 * Si version_id es undefined, usa la `current_version_id` del action_type.
 */
export async function loadHandshakeByVersion(
  actionTypeVersionId: string,
): Promise<LoadedHandshake> {
  // 1. Header — fetch handshakes row
  const { data: hsRow, error: hsErr } = await supabaseRLS
    .from('handshakes')
    .select(`
      id, action_type_id, action_type_version_id, workspace_id, object_type_id,
      contract, service, resource, operation,
      identity_kind, service_schema_snapshot, policies,
      handshake_hash, signed_at, signed_by
    `)
    .eq('action_type_version_id', actionTypeVersionId)
    .maybeSingle();

  if (hsErr) throw new HandshakeLoadError(`fetch handshakes: ${hsErr.message}`, hsErr);
  if (!hsRow) throw new HandshakeNotFoundError(actionTypeVersionId);

  const handshakeId = hsRow.id as string;

  // 2. Children — paralelo (4 children del handshake + version + OT meta)
  const [identityRes, outboundRes, inboundRes, identityKeysRes, versionRes, otRes] = await Promise.all([
    supabaseRLS
      .from('handshake_identity')
      .select('kind, ot_property, expression, metadata')
      .eq('handshake_id', handshakeId)
      .maybeSingle(),
    supabaseRLS
      .from('handshake_outbound_bindings')
      .select('id, service_field, service_native_type, required, source, validations, sort_order')
      .eq('handshake_id', handshakeId)
      .order('sort_order', { ascending: true }),
    supabaseRLS
      .from('handshake_inbound_bindings')
      .select('id, ot_property, ot_data_type, service_field, service_native_type, normalization, fallback, sort_order')
      .eq('handshake_id', handshakeId)
      .order('sort_order', { ascending: true }),
    supabaseRLS
      .from('handshake_identity_keys')
      .select('outbound_binding_id, priority')
      .eq('handshake_id', handshakeId)
      .order('priority', { ascending: true }),
    supabaseRLS
      .from('action_type_versions')
      .select('version_number')
      .eq('id', actionTypeVersionId)
      .maybeSingle(),
    // Fase 4.1.1 — OT meta pre-loaded para el sync layer.
    supabaseRLS
      .from('object_types')
      .select('id, primary_key_column, title_column')
      .eq('id', hsRow.object_type_id)
      .maybeSingle(),
  ]);

  if (outboundRes.error)     throw new HandshakeLoadError(`fetch outbound: ${outboundRes.error.message}`,     outboundRes.error);
  if (inboundRes.error)      throw new HandshakeLoadError(`fetch inbound: ${inboundRes.error.message}`,       inboundRes.error);
  if (identityKeysRes.error) throw new HandshakeLoadError(`fetch identity_keys: ${identityKeysRes.error.message}`, identityKeysRes.error);
  if (identityRes.error)     throw new HandshakeLoadError(`fetch identity: ${identityRes.error.message}`,     identityRes.error);
  if (versionRes.error)      throw new HandshakeLoadError(`fetch version: ${versionRes.error.message}`,       versionRes.error);
  if (otRes.error)           throw new HandshakeLoadError(`fetch object_type: ${otRes.error.message}`,        otRes.error);
  if (!otRes.data) {
    // El handshake referencia un OT que ya no existe — handshake huérfano.
    // El FK CASCADE debería prevenirlo, pero defendemos.
    throw new HandshakeLoadError(`object_type ${hsRow.object_type_id} not found (orphan handshake)`);
  }

  // 3. Reconstruir Identity discriminated union
  const identity = buildIdentity(
    hsRow.identity_kind as string,
    identityRes.data,
    identityKeysRes.data ?? [],
  );

  // 4. Bindings — assemble
  const outbound: OutboundBinding[] = (outboundRes.data ?? []).map((r) => ({
    id:                r.id,
    handshakeId:       handshakeId,
    serviceField:      r.service_field,
    serviceNativeType: r.service_native_type,
    required:          r.required,
    source:            r.source as BindingSource,
    validations:       r.validations ?? undefined,
    sortOrder:         r.sort_order,
  }));

  const inbound: InboundBinding[] = (inboundRes.data ?? []).map((r) => ({
    id:                r.id,
    handshakeId:       handshakeId,
    otProperty:        r.ot_property,
    otDataType:        r.ot_data_type,
    serviceField:      r.service_field,
    serviceNativeType: r.service_native_type,
    normalization:     r.normalization ?? undefined,
    fallback:          (r.fallback as BindingSource) ?? undefined,
    sortOrder:         r.sort_order,
  }));

  const handshake: Handshake = {
    id:                  hsRow.id,
    actionTypeId:        hsRow.action_type_id,
    actionTypeVersionId: hsRow.action_type_version_id,
    workspaceId:         hsRow.workspace_id,
    objectTypeId:        hsRow.object_type_id,
    contract:            hsRow.contract,
    service:             hsRow.service,
    resource:            hsRow.resource,
    operation:           hsRow.operation,
    identity,
    outbound,
    inbound,
    policies:              hsRow.policies ?? {},
    serviceSchemaSnapshot: hsRow.service_schema_snapshot,
    handshakeHash:         hsRow.handshake_hash,
    signedAt:              hsRow.signed_at,
    signedBy:              hsRow.signed_by,
  };

  // 5. Resolver adapter del registry. Si no está registrado el loader
  // falla aquí — mejor que descubrirlo a mitad de pipeline.
  const adapter = getAdapter(handshake.service);

  return {
    handshake,
    adapter,
    versionNumber: versionRes.data?.version_number ?? 0,
    ot: {
      id:               otRes.data.id,
      primaryKeyColumn: otRes.data.primary_key_column ?? null,
      titleColumn:      otRes.data.title_column       ?? null,
    },
  };
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

interface IdentityRow {
  kind:        string;
  ot_property: string | null;
  expression:  string | null;
  metadata:    Record<string, unknown> | null;
}

interface IdentityKeyRow {
  outbound_binding_id: string;
  priority:            number;
}

function buildIdentity(
  kindFromHeader: string,
  row:            IdentityRow | null,
  identityKeys:   IdentityKeyRow[],
): Identity {
  if (kindFromHeader === 'none') return { kind: 'none' };

  if (!row) {
    // Inconsistencia: header dice non-none pero no hay fila identity.
    // El executor downstream lo bloqueará en validateHandshake.
    return { kind: 'none' };
  }

  switch (row.kind) {
    case 'externalId':
      return {
        kind:        'externalId',
        otProperty:  row.ot_property ?? '',
        // serviceField no se persiste en handshake_identity en el schema
        // Fase 1 (lo derivamos en metadata o en futuras migrations).
        // Por ahora extraemos de metadata.serviceField si existe.
        serviceField: (row.metadata?.serviceField as string) ?? 'id',
      };

    case 'fieldMatch': {
      const mergeKeys: MergeKey[] = identityKeys.map((k) => ({
        outboundBindingId: k.outbound_binding_id,
        priority:          k.priority,
      }));
      return { kind: 'fieldMatch', mergeKeys };
    }

    case 'compound':
      return { kind: 'compound', expression: row.expression ?? '' };

    case 'insertOnly':
      return { kind: 'insertOnly' };

    default:
      // kind desconocido — degradamos a 'none' y dejamos que validate
      // lo bloquee con mensaje claro.
      return { kind: 'none' };
  }
}
