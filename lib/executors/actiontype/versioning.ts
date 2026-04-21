// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/versioning.ts
//
// Fase 1 — Helpers del write path de versionado inmutable.
//
// Responsabilidades
// ─────────────────
// 1. `computeConfigHashViaDb()` — calcula el hash canónico SHA-256
//    llamando a la función SQL `public.compute_action_type_config_hash`
//    vía RPC. Evita cualquier reimplementación en TS (single source
//    of truth). Usa supabaseAdmin porque es un cálculo puro sin RLS.
//
// 2. `createInitialVersion()` — inserta la v1 de un action_type recién
//    creado y setea el puntero `current_version_*` en el record.
//
// 3. `bumpVersionIfChanged()` — para el PUT handler: compara hashes,
//    y si difieren crea nueva versión + actualiza el puntero. Retorna
//    info sobre si hubo bump o no.
//
// Single source of truth
// ──────────────────────
// La función SQL `compute_action_type_config_hash(cfg, sub)` es la
// ÚNICA implementación del hash. Nunca la reimplementamos en TS.
// Toda coherencia cliente/servidor depende de llamarla.
// ═══════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/db/client';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger as pino } from '@/lib/logger';

const versioningLogger = pino.child({ component: 'actiontype-versioning' });

// ── Hash vía DB ────────────────────────────────────────────────────

/**
 * Calcula el hash canónico de (config, submission) llamando a la
 * función SQL. Retorna null si la RPC falla — el caller decide qué
 * hacer (típicamente: tratar como "cambio detectado" y bump).
 */
export async function computeConfigHashViaDb(
  config: Record<string, any>,
  submission: Record<string, any>,
): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin.rpc(
      'compute_action_type_config_hash',
      { cfg: config ?? {}, sub: submission ?? {} },
    );
    if (error) {
      versioningLogger.warn(
        { err: error.message, code: error.code },
        'compute_action_type_config_hash RPC failed',
      );
      return null;
    }
    if (typeof data !== 'string' || data.length !== 64) {
      versioningLogger.warn({ data }, 'compute_action_type_config_hash returned non-hex-64');
      return null;
    }
    return data;
  } catch (err: any) {
    versioningLogger.error({ err: err?.message }, 'compute_action_type_config_hash threw');
    return null;
  }
}

// ── Tipos internos ─────────────────────────────────────────────────

export interface VersionSnapshotFields {
  action_type_id: string;
  workspace_id: string;
  config: Record<string, any>;
  submission: Record<string, any>;
  kind: string;
  operation: string;
  target_object_type_id: string | null;
  target_link_type_id: string | null;
  /** Fase 8.5 — contract at snapshot time. Si se omite, la DB aplica
   *  su DEFAULT ('reciprocal'). Para fidelidad histórica el caller
   *  siempre debe pasar el contract actual del action_type. */
  contract?: 'reciprocal' | 'inbound' | 'outbound' | 'stepped';
  created_by: string | null;
}

export interface VersionBumpResult {
  bumped: boolean;
  versionId: string;
  versionNumber: number;
  hash: string;
}

// ── v1: al crear el action_type ────────────────────────────────────

/**
 * Inserta v1 y actualiza el puntero `current_version_*` del action_type.
 * Usa el cliente que se le pase (RLS o admin según el contexto del caller).
 * Retorna versionId, versionNumber y hash para que el caller los exponga
 * en la respuesta API.
 */
export async function createInitialVersion(
  client: SupabaseClient,
  snapshot: VersionSnapshotFields,
): Promise<VersionBumpResult> {
  const hash = await computeConfigHashViaDb(snapshot.config, snapshot.submission);
  if (!hash) {
    throw new Error('createInitialVersion: failed to compute config hash');
  }

  const initialRow: Record<string, any> = {
    action_type_id:        snapshot.action_type_id,
    workspace_id:          snapshot.workspace_id,
    version_number:        1,
    config_hash:           hash,
    config:                snapshot.config,
    submission:            snapshot.submission,
    kind:                  snapshot.kind,
    operation:             snapshot.operation,
    target_object_type_id: snapshot.target_object_type_id,
    target_link_type_id:   snapshot.target_link_type_id,
    created_by:            snapshot.created_by,
  };
  if (snapshot.contract !== undefined) initialRow.contract = snapshot.contract;

  const { data: version, error: insErr } = await client
    .from('action_type_versions')
    .insert(initialRow)
    .select('id, version_number, config_hash')
    .single();

  if (insErr || !version) {
    throw new Error(`createInitialVersion: failed to insert v1 (${insErr?.message ?? 'unknown'})`);
  }

  const { error: ptrErr } = await client
    .from('action_types')
    .update({
      current_version_id:     version.id,
      current_version_number: version.version_number,
    })
    .eq('id', snapshot.action_type_id);

  if (ptrErr) {
    // v1 insertada pero puntero no se actualizó — el próximo PUT la
    // detectará (hash actual != record.config sin puntero).
    versioningLogger.warn(
      { actionTypeId: snapshot.action_type_id, err: ptrErr.message },
      'v1 inserted but current_version_* pointer update failed — self-healing on next PUT',
    );
  }

  return {
    bumped: true,
    versionId:     version.id,
    versionNumber: version.version_number,
    hash:          version.config_hash,
  };
}

// ── v+1: en cada PUT si cambia la config ────────────────────────────

interface BumpInput {
  actionTypeId: string;
  workspaceId: string;
  currentVersionId: string | null;
  currentVersionNumber: number;
  /** Config+submission efectivas tras aplicar el patch del PUT. */
  effectiveConfig: Record<string, any>;
  effectiveSubmission: Record<string, any>;
  kind: string;
  operation: string;
  targetObjectTypeId: string | null;
  targetLinkTypeId: string | null;
  /** Fase 8.5 — contract efectivo al momento del bump. */
  contract?: 'reciprocal' | 'inbound' | 'outbound' | 'stepped';
  updatedBy: string;
}

/**
 * Compara el hash efectivo con el actual. Si difiere, crea nueva
 * versión y actualiza el puntero. Si es igual, no hace nada.
 *
 * Retorna `bumped=false` + datos de la versión actual si no cambió,
 * `bumped=true` + nueva versión si cambió.
 *
 * Garantías:
 * · Monotonicidad: `version_number` se incrementa siempre desde el
 *   actual persistido en `action_types.current_version_number`. Si
 *   el puntero estuviera desfasado (por un POST que no actualizó),
 *   la UNIQUE constraint hace de red: un collision en (action_type_id,
 *   version_number) se detecta y el caller retry aplica.
 */
export async function bumpVersionIfChanged(
  client: SupabaseClient,
  input: BumpInput,
): Promise<VersionBumpResult> {
  const newHash = await computeConfigHashViaDb(input.effectiveConfig, input.effectiveSubmission);
  if (!newHash) {
    throw new Error('bumpVersionIfChanged: failed to compute new hash');
  }

  // ── 1) Leer hash actual (si hay puntero) ──
  let currentHash: string | null = null;
  if (input.currentVersionId) {
    const { data: curVer, error: curErr } = await client
      .from('action_type_versions')
      .select('config_hash')
      .eq('id', input.currentVersionId)
      .maybeSingle();
    if (!curErr && curVer) currentHash = curVer.config_hash;
  }

  // ── 2) Sin cambios → retorna el puntero actual ──
  if (currentHash && currentHash === newHash) {
    return {
      bumped: false,
      versionId:     input.currentVersionId!,
      versionNumber: input.currentVersionNumber,
      hash:          newHash,
    };
  }

  // ── 3) Hubo cambio (o no había versión previa) → crear v+1 ──
  const nextNumber = (input.currentVersionNumber || 0) + 1;

  const bumpRow: Record<string, any> = {
    action_type_id:        input.actionTypeId,
    workspace_id:          input.workspaceId,
    version_number:        nextNumber,
    config_hash:           newHash,
    config:                input.effectiveConfig,
    submission:            input.effectiveSubmission,
    kind:                  input.kind,
    operation:             input.operation,
    target_object_type_id: input.targetObjectTypeId,
    target_link_type_id:   input.targetLinkTypeId,
    created_by:            input.updatedBy,
  };
  if (input.contract !== undefined) bumpRow.contract = input.contract;

  const { data: version, error: insErr } = await client
    .from('action_type_versions')
    .insert(bumpRow)
    .select('id, version_number, config_hash')
    .single();

  if (insErr || !version) {
    throw new Error(`bumpVersionIfChanged: failed to insert v${nextNumber} (${insErr?.message ?? 'unknown'})`);
  }

  const { error: ptrErr } = await client
    .from('action_types')
    .update({
      current_version_id:     version.id,
      current_version_number: version.version_number,
    })
    .eq('id', input.actionTypeId);

  if (ptrErr) {
    versioningLogger.warn(
      { actionTypeId: input.actionTypeId, versionNumber: nextNumber, err: ptrErr.message },
      'new version inserted but current_version_* pointer update failed — self-healing on next PUT',
    );
  }

  return {
    bumped:        true,
    versionId:     version.id,
    versionNumber: version.version_number,
    hash:          version.config_hash,
  };
}
