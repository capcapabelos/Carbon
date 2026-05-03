// ═══════════════════════════════════════════════════════════════════
// app/api/handshake/sign/route.ts — Fase 5.2
//
// POST /api/handshake/sign
//
// Body: HandshakeDraft
// Returns: { actionTypeVersionId, versionNumber, handshakeHash }
//
// Pipeline atómica (sequential con cleanup-on-error):
//   1. Validate (Zod + business rules) — defense contra UI bypass
//   2. Compute SHA-256 hash sobre canonical JSON del handshake
//   3. INSERT action_type_versions (computa version_number)
//   4. INSERT handshakes (referencia version_id)
//   5. INSERT handshake_identity (si kind != 'none')
//   6. INSERT handshake_outbound_bindings (bulk)
//   7. INSERT handshake_inbound_bindings (bulk)
//   8. INSERT handshake_identity_keys (si fieldMatch)
//   9. UPDATE action_types.current_version_id
// Si cualquier paso falla → DELETE action_type_versions WHERE id (CASCADE
// limpia handshakes + bindings + identity vía FK ON DELETE CASCADE).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { requirePermission } from '@/lib/graphs/auth';
import { supabaseAdmin } from '@/lib/db/client';
import { HandshakeDraftSchema } from '@/lib/handshake/schemas';
import { computeConfigHashViaDb } from '@/lib/executors/actiontype/versioning';
import { logger as pino } from '@/lib/logger';
import { runBusinessValidation } from '@/lib/handshake/business-validation';
import type {
  Handshake,
  HandshakeValidationIssue,
} from '@/lib/handshake/types';

const signLogger = pino.child({ component: 'handshake-sign' });

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  // 1. Zod shape validation
  const parsed = HandshakeDraftSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid_body', issues: parsed.error.issues },
      { status: 400 },
    );
  }
  const draft = parsed.data as Omit<Handshake,
    'id' | 'actionTypeVersionId' | 'handshakeHash' | 'signedAt' | 'signedBy'>;

  // 2. Business validation (defensive — UI debió haber filtrado)
  const businessIssues = runBusinessValidation(draft);
  const blockingIssues = businessIssues.filter((i) => i.severity === 'error');
  if (blockingIssues.length > 0) {
    return NextResponse.json(
      { error: 'validation_failed', issues: blockingIssues },
      { status: 422 },
    );
  }

  // 3. Workspace tenancy check
  if (draft.workspaceId !== workspaceId) {
    return NextResponse.json(
      { error: 'workspace_mismatch', message: 'draft.workspaceId must match caller workspace' },
      { status: 403 },
    );
  }

  // 4. Compute handshake_hash (SHA-256 hex sobre canonical JSON)
  const handshakeHash = computeHandshakeHash(draft);

  // 5. Resolve action_type metadata + create action_type_version
  const versionResult = await createActionTypeVersionForHandshake(
    draft.actionTypeId, workspaceId, userId, draft, businessIssues,
  );
  if (!versionResult.ok) return versionResult.response;
  const { versionId, versionNumber } = versionResult;

  // 6. INSERT all handshake tables sequentially. Si falla, cleanup CASCADE.
  const handshakeId = crypto.randomUUID();
  const signedAt = new Date().toISOString();
  try {
    // 6a. handshakes header
    const { error: hsErr } = await supabaseAdmin.from('handshakes').insert({
      id:                      handshakeId,
      action_type_id:          draft.actionTypeId,
      action_type_version_id:  versionId,
      workspace_id:            workspaceId,
      object_type_id:          draft.objectTypeId,
      contract:                draft.contract,
      service:                 draft.service,
      resource:                draft.resource,
      operation:               draft.operation,
      identity_kind:           draft.identity.kind,
      service_schema_snapshot: draft.serviceSchemaSnapshot,
      policies:                draft.policies ?? {},
      handshake_hash:          handshakeHash,
      signed_at:               signedAt,
      signed_by:               userId,
    });
    if (hsErr) throw new Error(`handshakes insert: ${hsErr.message}`);

    // 6b. handshake_identity (sólo si kind != 'none')
    if (draft.identity.kind !== 'none') {
      const idRow = identityRowFromDraft(draft.identity, handshakeId, workspaceId);
      const { error: idErr } = await supabaseAdmin.from('handshake_identity').insert(idRow);
      if (idErr) throw new Error(`handshake_identity insert: ${idErr.message}`);
    }

    // 6c. outbound bindings (bulk)
    if (draft.outbound.length > 0) {
      const obRows = draft.outbound.map((b, i) => ({
        id:                  b.id ?? crypto.randomUUID(),
        handshake_id:        handshakeId,
        workspace_id:        workspaceId,
        service_field:       b.serviceField,
        service_native_type: b.serviceNativeType,
        required:            b.required,
        source:              b.source,
        validations:         b.validations ?? null,
        sort_order:          b.sortOrder ?? i,
      }));
      const { error: obErr } = await supabaseAdmin
        .from('handshake_outbound_bindings').insert(obRows);
      if (obErr) throw new Error(`handshake_outbound_bindings insert: ${obErr.message}`);
    }

    // 6d. inbound bindings (bulk)
    if (draft.inbound.length > 0) {
      const ibRows = draft.inbound.map((b, i) => ({
        id:                  b.id ?? crypto.randomUUID(),
        handshake_id:        handshakeId,
        workspace_id:        workspaceId,
        ot_property:         b.otProperty,
        ot_data_type:        b.otDataType,
        service_field:       b.serviceField,
        service_native_type: b.serviceNativeType,
        normalization:       b.normalization ?? null,
        fallback:            b.fallback ?? null,
        sort_order:          b.sortOrder ?? i,
      }));
      const { error: ibErr } = await supabaseAdmin
        .from('handshake_inbound_bindings').insert(ibRows);
      if (ibErr) throw new Error(`handshake_inbound_bindings insert: ${ibErr.message}`);
    }

    // 6e. identity keys (sólo si fieldMatch)
    if (draft.identity.kind === 'fieldMatch' && draft.identity.mergeKeys.length > 0) {
      const keyRows = draft.identity.mergeKeys.map((mk) => ({
        handshake_id:        handshakeId,
        outbound_binding_id: mk.outboundBindingId,
        workspace_id:        workspaceId,
        priority:            mk.priority,
      }));
      const { error: keyErr } = await supabaseAdmin
        .from('handshake_identity_keys').insert(keyRows);
      if (keyErr) throw new Error(`handshake_identity_keys insert: ${keyErr.message}`);
    }

    // 6f. UPDATE action_types.current_version_id (puntero al snapshot activo)
    const { error: updErr } = await supabaseAdmin
      .from('action_types')
      .update({
        current_version_id:     versionId,
        current_version_number: versionNumber,
        updated_at:             signedAt,
        updated_by:             userId,
      })
      .eq('id', draft.actionTypeId);
    if (updErr) throw new Error(`action_types update: ${updErr.message}`);

    // ── Success ────────────────────────────────────────────────────
    return NextResponse.json({
      ok: true,
      actionTypeVersionId: versionId,
      versionNumber,
      handshakeHash,
      signedAt,
      signedBy: userId,
    });
  } catch (err) {
    // Cleanup CASCADE: borrar la versión propaga delete a handshakes
    // (ON DELETE CASCADE) y a sus 4 tablas hijas. Best-effort.
    signLogger.error(
      { err: (err as Error).message, versionId, handshakeId },
      'sign atomicity violation — rolling back',
    );
    await supabaseAdmin.from('action_type_versions').delete().eq('id', versionId);
    return NextResponse.json(
      { error: 'sign_failed', message: (err as Error).message },
      { status: 500 },
    );
  }
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

/**
 * Stable JSON serialization con keys ordenadas — determinístico.
 * Espejo del `canonicalize` interno del backend ot-sync; mantenido
 * inline para no exportar internals.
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

function computeHandshakeHash(
  draft: Omit<Handshake, 'id' | 'actionTypeVersionId' | 'handshakeHash' | 'signedAt' | 'signedBy'>,
): string {
  const payload = canonicalize({
    contract:              draft.contract,
    service:               draft.service,
    resource:              draft.resource,
    operation:             draft.operation,
    objectTypeId:          draft.objectTypeId,
    identity:              draft.identity,
    outbound:              draft.outbound.map((b) => ({
      serviceField: b.serviceField, source: b.source, required: b.required,
      validations:  b.validations ?? null,
      serviceNativeType: b.serviceNativeType,
    })),
    inbound:               draft.inbound.map((b) => ({
      otProperty: b.otProperty, otDataType: b.otDataType,
      serviceField: b.serviceField, serviceNativeType: b.serviceNativeType,
      normalization: b.normalization ?? null,
      fallback:      b.fallback      ?? null,
    })),
    policies:              draft.policies ?? {},
    serviceSchemaSnapshot: draft.serviceSchemaSnapshot,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function identityRowFromDraft(
  identity: Handshake['identity'],
  handshakeId: string,
  workspaceId: string,
) {
  switch (identity.kind) {
    case 'externalId':
      return {
        handshake_id: handshakeId, workspace_id: workspaceId,
        kind: 'externalId', ot_property: identity.otProperty,
        expression: null,
        metadata: { serviceField: identity.serviceField },
      };
    case 'fieldMatch':
      return {
        handshake_id: handshakeId, workspace_id: workspaceId,
        kind: 'fieldMatch', ot_property: null, expression: null, metadata: {},
      };
    case 'compound':
      return {
        handshake_id: handshakeId, workspace_id: workspaceId,
        kind: 'compound', ot_property: null, expression: identity.expression, metadata: {},
      };
    case 'insertOnly':
      return {
        handshake_id: handshakeId, workspace_id: workspaceId,
        kind: 'insertOnly', ot_property: null, expression: null,
        metadata: identity.deduplicationStrategy ?? {},
      };
    case 'none':
      throw new Error('identityRowFromDraft called with kind=none — caller must skip');
  }
}

interface VersionResult {
  ok: true;
  versionId: string;
  versionNumber: number;
}
interface VersionFail {
  ok: false;
  response: NextResponse;
}

/**
 * Crea una nueva action_type_version para esta firma. Reusa la
 * función SQL `compute_action_type_config_hash` para el config_hash
 * (single source of truth con el versionado del legacy).
 */
async function createActionTypeVersionForHandshake(
  actionTypeId: string,
  workspaceId:  string,
  userId:       string,
  draft:        Omit<Handshake, 'id' | 'actionTypeVersionId' | 'handshakeHash' | 'signedAt' | 'signedBy'>,
  _issues:      HandshakeValidationIssue[],
): Promise<VersionResult | VersionFail> {
  // 1. Resolve action_type record (kind, operation, target_*)
  const { data: at, error: atErr } = await supabaseAdmin
    .from('action_types')
    .select('id, kind, operation, target_object_type_id, target_link_type_id, contract, submission')
    .eq('id', actionTypeId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (atErr || !at) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'action_type_not_found', actionTypeId },
        { status: 404 },
      ),
    };
  }

  // 2. Build snapshot config (mirror legacy versioning behavior)
  const config = {
    service:           draft.service,
    resource:          draft.resource,
    operation:         draft.operation,
    contract:          draft.contract,
    handshakeId:       null,            // se llena en update post-insert
    persistToOntology: draft.contract !== 'outbound',
  };
  const submission = at.submission ?? {};

  const configHash = await computeConfigHashViaDb(config, submission);
  if (!configHash) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'config_hash_failed' },
        { status: 500 },
      ),
    };
  }

  // 3. Resolve next version_number atomically (max + 1)
  const { data: latestVersion } = await supabaseAdmin
    .from('action_type_versions')
    .select('version_number')
    .eq('action_type_id', actionTypeId)
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle();

  const nextVersionNumber = (latestVersion?.version_number ?? 0) + 1;
  const versionId = crypto.randomUUID();

  const { error: insErr } = await supabaseAdmin.from('action_type_versions').insert({
    id:                    versionId,
    action_type_id:        actionTypeId,
    workspace_id:          workspaceId,
    version_number:        nextVersionNumber,
    config_hash:           configHash,
    config,
    submission,
    kind:                  at.kind,
    operation:             at.operation,
    target_object_type_id: at.target_object_type_id,
    target_link_type_id:   at.target_link_type_id,
    contract:              at.contract,
    created_by:            userId,
  });
  if (insErr) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'version_insert_failed', message: insErr.message },
        { status: 500 },
      ),
    };
  }

  return { ok: true, versionId, versionNumber: nextVersionNumber };
}
