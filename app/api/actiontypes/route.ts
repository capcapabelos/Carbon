// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/route.ts
// CRUD for `action_types` — first-class ontology entity.
//
// Workspace-scoped via `requirePermission('view'|'write')` + `supabaseRLS`.
// Submission gating (who can *execute* an action) is enforced elsewhere —
// this route only manages creation / editing / visibility of the rows
// themselves.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { createInitialVersion, bumpVersionIfChanged } from '@/lib/executors/actiontype/versioning';
import { validateActionTypeExpressions } from '@/lib/transformations';

// ============================================================================
// TYPES
// ============================================================================

type Kind = 'object' | 'link' | 'connector' | 'function' | 'webhook' | 'interface' | 'notification';

// Fase 8.5/8.7 — declarative contract (mirror del type Contract en lib).
// Mantenido como literal inline para evitar una cadena de imports
// cliente↔servidor en la API route. `governed` (8.7) es el contrato
// policy-only: no requiere OT ni mapping, solo identity + submission.
type Contract = 'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed';
const CONTRACT_VALUES: readonly Contract[] =
  ['reciprocal', 'inbound', 'outbound', 'stepped', 'governed'];

interface CreateBody {
  kind: Kind;
  operation: string;
  targetObjectTypeId?: string | null;
  targetLinkTypeId?: string | null;
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  status?: 'active' | 'draft' | 'archived';
  config?: Record<string, any>;
  submission?: Record<string, any>;
  projectId?: string | null;
  folderId?: string | null;
  metadata?: Record<string, any>;
  /** Fase 8.5 — declarative wrapper contract. Default 'reciprocal' (DB
   *  default). Stepped requires kind NOT IN ('object','link') because
   *  those kinds have CHECK constraints tying them to OT targets. */
  contract?: Contract;
}

interface UpdateBody extends Partial<CreateBody> {
  id: string;
}

// ============================================================================
// GET — list / single
// ============================================================================
//
// Query params (all optional, combinable):
//   ?id=uuid           → fetch one
//   ?ids=uuid,uuid,…   → bulk fetch by id list (Fase 9.1.4.1 — staleness
//                        detection en workflow canvas; orthogonal a `id`)
//   ?projectId=uuid    → only rows belonging to the project
//   ?objectTypeId=uuid → only rows whose target_object_type_id matches
//   ?linkTypeId=uuid   → only rows whose target_link_type_id matches
//   ?kind=object|link  → filter by kind
//   ?status=active|…   → filter by status (default excludes archived)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(req.url);
  const id            = searchParams.get('id');
  const idsParam      = searchParams.get('ids');
  const projectId     = searchParams.get('projectId');
  const objectTypeId  = searchParams.get('objectTypeId');
  const linkTypeId    = searchParams.get('linkTypeId');
  const kind          = searchParams.get('kind') as Kind | null;
  const status        = searchParams.get('status');
  const includeArchived = searchParams.get('includeArchived') === 'true';

  try {
    if (id) {
      const { data, error } = await supabaseRLS
        .from('action_types')
        .select(`
          *,
          target_object_type:object_types!action_types_target_object_type_id_fkey (id, name, color, icon, status),
          target_link_type:link_types!action_types_target_link_type_id_fkey (id, name)
        `)
        .eq('id', id)
        .single();
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
      return NextResponse.json({ actionType: data });
    }

    // Fase 9.1.4.1 — bulk-fetch por lista de ids. Filtra UUIDs malformados
    // silenciosamente en vez de 400 (clientes pueden pasar un set mixto
    // y queremos best-effort). RLS sigue protegiendo tenancy. Si después
    // del filter no queda ningún id válido, devolvemos lista vacía sin
    // tocar la DB.
    if (idsParam) {
      const validIds = idsParam.split(',')
        .map(s => s.trim())
        .filter(s => UUID_RE.test(s));

      if (validIds.length === 0) {
        return NextResponse.json({ actionTypes: [] });
      }

      const { data, error } = await supabaseRLS
        .from('action_types')
        .select(`
          *,
          target_object_type:object_types!action_types_target_object_type_id_fkey (id, name, color, icon, status),
          target_link_type:link_types!action_types_target_link_type_id_fkey (id, name)
        `)
        .in('id', validIds);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ actionTypes: data || [] });
    }

    let q = supabaseRLS
      .from('action_types')
      .select(`
        *,
        target_object_type:object_types!action_types_target_object_type_id_fkey (id, name, color, icon, status),
        target_link_type:link_types!action_types_target_link_type_id_fkey (id, name)
      `)
      .order('created_at', { ascending: false });

    if (projectId)     q = q.eq('project_id', projectId);
    if (objectTypeId)  q = q.eq('target_object_type_id', objectTypeId);
    if (linkTypeId)    q = q.eq('target_link_type_id', linkTypeId);
    if (kind)          q = q.eq('kind', kind);
    if (status)        q = q.eq('status', status);
    else if (!includeArchived) q = q.neq('status', 'archived');

    const { data, error } = await q;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ actionTypes: data || [] });

  } catch (err: any) {
    console.error('[ActionTypes API] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}

// ============================================================================
// POST — create
// ============================================================================

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  let body: CreateBody;
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }

  // ── Validation ──
  if (!body.kind)                                return NextResponse.json({ error: '`kind` required' }, { status: 400 });
  if (!body.operation?.trim())                   return NextResponse.json({ error: '`operation` required' }, { status: 400 });
  if (!body.name?.trim())                        return NextResponse.json({ error: '`name` required' }, { status: 400 });
  // Fase 8.5 — contract whitelist (DB CHECK también enforza, pero 400 es
  // más amable que un 500 con constraint error).
  if (body.contract !== undefined && !CONTRACT_VALUES.includes(body.contract)) {
    return NextResponse.json(
      { error: `\`contract\` must be one of: ${CONTRACT_VALUES.join(', ')}` },
      { status: 400 },
    );
  }
  if (body.kind === 'object' && !body.targetObjectTypeId) {
    return NextResponse.json({ error: '`targetObjectTypeId` required for kind=object' }, { status: 400 });
  }
  if (body.kind === 'link' && !body.targetLinkTypeId) {
    return NextResponse.json({ error: '`targetLinkTypeId` required for kind=link' }, { status: 400 });
  }
  if (body.kind === 'connector') {
    // Fase 8.7 — governed connectors no requieren target_object_type_id
    // (el wrapper es policy-only, no hay OT que enriquezca).
    if (body.contract !== 'governed' && !body.targetObjectTypeId) {
      return NextResponse.json({ error: '`targetObjectTypeId` required for kind=connector' }, { status: 400 });
    }
    const cfg = body.config ?? {};
    if (!cfg.service || !cfg.resource || !cfg.operation) {
      return NextResponse.json({ error: '`config.service`, `config.resource` and `config.operation` are required for kind=connector' }, { status: 400 });
    }
  }

  // Verify the referenced OT actually lives in this workspace (prevents
  // cross-workspace references + gives a clearer error than RLS silence).
  if (body.targetObjectTypeId) {
    const { data: ot, error: otErr } = await supabaseRLS
      .from('object_types')
      .select('id')
      .eq('id', body.targetObjectTypeId)
      .maybeSingle();
    if (otErr) return NextResponse.json({ error: otErr.message }, { status: 500 });
    if (!ot)   return NextResponse.json({ error: 'Target object type not found in this workspace' }, { status: 404 });
  }

  // Same guard for link_types: avoids a 500 from the FK constraint when
  // a stale or cross-workspace link_type id slips through.
  if (body.targetLinkTypeId) {
    const { data: lt, error: ltErr } = await supabaseRLS
      .from('link_types')
      .select('id')
      .eq('id', body.targetLinkTypeId)
      .maybeSingle();
    if (ltErr) return NextResponse.json({ error: ltErr.message }, { status: 500 });
    if (!lt)   return NextResponse.json({ error: 'Target link type not found in this workspace' }, { status: 404 });
  }

  try {
    const targetObjectTypeId: string | null =
      (body.kind === 'object' || body.kind === 'connector') ? (body.targetObjectTypeId ?? null) : null;
    const targetLinkTypeId: string | null =
      body.kind === 'link' ? (body.targetLinkTypeId ?? null) : null;

    const effectiveConfig     = body.config     ?? {};
    const effectiveSubmission = body.submission ?? { mode: 'organization', roles: [], userIds: [] };

    // ── Fase 5.4 — Compile & validate expressions antes de persistir ──
    // Si alguna `computed` expression o `submission.conditions[]` no parsea,
    // rechazamos el save con 400 y detalles (location, scope, error).
    const expr = validateActionTypeExpressions({
      config:     effectiveConfig,
      submission: effectiveSubmission,
    });
    if (expr.status === 'broken') {
      return NextResponse.json(
        {
          error:        'invalid_expressions',
          message:      `${expr.brokenCount} expression${expr.brokenCount === 1 ? '' : 's'} failed validation.`,
          brokenCount:  expr.brokenCount,
          validCount:   expr.validCount,
          expressions:  expr.brokenExpressions,   // [{rowId, scope, expression, error, location}]
        },
        { status: 400 },
      );
    }

    // ── 1) Insert action_type ──
    // Fase 8.5 — Si el caller no manda contract, omitimos el campo y
    // dejamos que el DB default ('reciprocal', migración 20260530) lo
    // setee. Esto preserva back-compat para callers viejos.
    const insertRow: Record<string, any> = {
      workspace_id:            workspaceId,
      kind:                    body.kind,
      operation:               body.operation.trim(),
      target_object_type_id:   targetObjectTypeId,
      target_link_type_id:     targetLinkTypeId,
      name:                    body.name.trim(),
      description:             body.description ?? '',
      icon:                    body.icon  || 'take-action',
      color:                   body.color || '#5c7080',
      status:                  body.status || 'active',
      config:                  effectiveConfig,
      submission:              effectiveSubmission,
      project_id:              body.projectId || null,
      metadata:                body.metadata ?? {},
      expression_cache:        expr.expressionCache,   // null si no hay exprs
      created_by:              userId,
      updated_by:              userId,
    };
    if (body.contract !== undefined) insertRow.contract = body.contract;

    const { data: actionType, error } = await supabaseRLS
      .from('action_types')
      .insert(insertRow)
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // ── 2) Fase 1 — create v1 snapshot + setear current_version_* ──
    let versionInfo: { id: string; number: number; hash: string } | null = null;
    try {
      const result = await createInitialVersion(supabaseRLS, {
        action_type_id:        actionType.id,
        workspace_id:          workspaceId,
        config:                effectiveConfig,
        submission:            effectiveSubmission,
        kind:                  body.kind,
        operation:             body.operation.trim(),
        target_object_type_id: targetObjectTypeId,
        target_link_type_id:   targetLinkTypeId,
        // Fase 8.5 — snapshot contract to preserve historical fidelity.
        // Si el insert cayó al default DB ('reciprocal'), lo propagamos;
        // si el caller pasó explícito, snapshoteamos ese.
        contract:              (actionType as any).contract,
        created_by:            userId,
      });
      versionInfo = { id: result.versionId, number: result.versionNumber, hash: result.hash };
      // refrescar el objeto local con los punteros para que la respuesta sea coherente
      actionType.current_version_id     = result.versionId;
      actionType.current_version_number = result.versionNumber;
    } catch (vErr: any) {
      // No rollback del action_type: la fila existe sin versión y el loader
      // caerá al fallback (record.config). El próximo PUT intentará crear
      // v1 automáticamente vía bumpVersionIfChanged.
      console.error('[ActionTypes API] POST v1 creation failed:', vErr?.message);
    }

    // ── 3) Mirror into project_files (same pattern as object_types) ──
    if (body.projectId) {
      await supabaseRLS.from('project_files').insert({
        workspace_id: workspaceId,
        created_by:   userId,
        project_id:   body.projectId,
        parent_id:    body.folderId || null,
        name:         actionType.name,
        type:         'action_type',
        url:          '',
        source_id:    actionType.id,
        metadata: {
          action_type_id: actionType.id,
          kind:           actionType.kind,
          operation:      actionType.operation,
          icon:           actionType.icon,
          color:          actionType.color,
        },
      });
    }

    return NextResponse.json({ actionType, version: versionInfo });
  } catch (err: any) {
    console.error('[ActionTypes API] POST error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}

// ============================================================================
// PUT — update
// ============================================================================

export async function PUT(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  let body: UpdateBody;
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }

  if (!body.id) return NextResponse.json({ error: '`id` required' }, { status: 400 });

  try {
    // ── 1) Leer estado actual (necesario para merge efectivo + version pointers) ──
    const { data: current, error: loadErr } = await supabaseRLS
      .from('action_types')
      .select('id, workspace_id, kind, operation, target_object_type_id, target_link_type_id, config, submission, current_version_id, current_version_number')
      .eq('id', body.id)
      .maybeSingle();

    if (loadErr) return NextResponse.json({ error: loadErr.message }, { status: 500 });
    if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    // ── 1.5) Fase 4.6 — submission edits require admin ──
    // Cambiar quién puede ejecutar un action_type es una operación
    // sensible (compliance). Bloqueamos editores/viewers que intenten
    // auto-concederse permisos modificando submission.
    if (body.submission !== undefined) {
      const prev = JSON.stringify(current.submission ?? {});
      const next = JSON.stringify(body.submission ?? {});
      if (prev !== next && ctx.role !== 'owner' && ctx.role !== 'admin') {
        return NextResponse.json(
          {
            error:         'insufficient_role',
            message:       `Only workspace owners/admins can modify submission config. Current role: '${ctx.role}'.`,
            requiredRole:  'admin',
            currentRole:   ctx.role,
            field:         'submission',
          },
          { status: 403 },
        );
      }
    }

    // ── 2) Componer valores efectivos tras el patch ──
    // La API replaza config/submission wholesale (no merge): si el body los
    // trae, sobrescriben completos. El hash se calcula sobre lo que quedará.
    const effectiveConfig     = body.config     !== undefined ? body.config     : (current.config     ?? {});
    const effectiveSubmission = body.submission !== undefined ? body.submission : (current.submission ?? {});
    const effectiveOperation  = body.operation  !== undefined ? body.operation.trim() : current.operation;
    const effectiveTargetOt   = body.targetObjectTypeId !== undefined ? body.targetObjectTypeId : current.target_object_type_id;
    const effectiveTargetLink = body.targetLinkTypeId   !== undefined ? body.targetLinkTypeId   : current.target_link_type_id;

    // ── 2.5) Fase 5.4 — Compile & validate expressions antes del UPDATE ──
    // Solo re-validamos si config o submission cambiaron (optimización).
    // Si todo lo demás (name, icon, status...) → skip: preservamos el cache actual.
    const configOrSubmissionChanged =
      body.config !== undefined || body.submission !== undefined;

    let nextExpressionCache: any | undefined = undefined;  // undefined = no tocar columna
    if (configOrSubmissionChanged) {
      const expr = validateActionTypeExpressions({
        config:     effectiveConfig,
        submission: effectiveSubmission,
      });
      if (expr.status === 'broken') {
        return NextResponse.json(
          {
            error:        'invalid_expressions',
            message:      `${expr.brokenCount} expression${expr.brokenCount === 1 ? '' : 's'} failed validation.`,
            brokenCount:  expr.brokenCount,
            validCount:   expr.validCount,
            expressions:  expr.brokenExpressions,
          },
          { status: 400 },
        );
      }
      nextExpressionCache = expr.expressionCache;  // puede ser null si no hay exprs
    }

    // ── 3) Patch cosmético + mirror de config/submission (espejo del snapshot) ──
    const patch: Record<string, any> = { updated_at: new Date().toISOString(), updated_by: userId };
    if (body.name         !== undefined) patch.name        = body.name.trim();
    if (body.description  !== undefined) patch.description = body.description;
    if (body.icon         !== undefined) patch.icon        = body.icon;
    if (body.color        !== undefined) patch.color       = body.color;
    if (body.status       !== undefined) patch.status      = body.status;
    if (body.config       !== undefined) patch.config      = body.config;
    if (body.submission   !== undefined) patch.submission  = body.submission;
    if (body.metadata     !== undefined) patch.metadata    = body.metadata;
    if (body.operation    !== undefined) patch.operation   = effectiveOperation;
    if (body.targetObjectTypeId !== undefined) patch.target_object_type_id = effectiveTargetOt;
    if (body.targetLinkTypeId   !== undefined) patch.target_link_type_id   = effectiveTargetLink;
    if (nextExpressionCache !== undefined) patch.expression_cache = nextExpressionCache;
    // Fase 8.5 — contract: actualizable sólo si el body lo trae explícito.
    // Si el usuario cambia de 'reciprocal' a 'stepped' en el UI, este es
    // el path de propagación hacia DB.
    if (body.contract     !== undefined) patch.contract    = body.contract;

    const { data: actionType, error } = await supabaseRLS
      .from('action_types')
      .update(patch)
      .eq('id', body.id)
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!actionType) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    // ── 4) Fase 1 — bump de versión si el hash canónico cambió ──
    let versionInfo: { id: string; number: number; hash: string; bumped: boolean } | null = null;
    try {
      const bump = await bumpVersionIfChanged(supabaseRLS, {
        actionTypeId:         actionType.id,
        workspaceId:          actionType.workspace_id,
        currentVersionId:     current.current_version_id,
        currentVersionNumber: current.current_version_number ?? 0,
        effectiveConfig,
        effectiveSubmission,
        kind:                 actionType.kind,
        operation:            effectiveOperation,
        targetObjectTypeId:   effectiveTargetOt,
        targetLinkTypeId:     effectiveTargetLink,
        // Fase 8.5 — snapshot del contract efectivo post-update.
        contract:             (actionType as any).contract,
        updatedBy:            userId,
      });
      versionInfo = {
        id:     bump.versionId,
        number: bump.versionNumber,
        hash:   bump.hash,
        bumped: bump.bumped,
      };
      // Refrescar el objeto local para una respuesta coherente
      actionType.current_version_id     = bump.versionId;
      actionType.current_version_number = bump.versionNumber;
    } catch (vErr: any) {
      console.error('[ActionTypes API] PUT version bump failed:', vErr?.message);
      // No revertimos el UPDATE: el loader caerá al fallback defensivo
      // (record.config) hasta que el próximo PUT repare el puntero.
    }

    // ── 5) Mantener project_files mirror row sincronizado ──
    if (body.name !== undefined || body.icon !== undefined || body.color !== undefined) {
      await supabaseRLS
        .from('project_files')
        .update({
          ...(body.name !== undefined ? { name: patch.name } : {}),
          metadata: {
            action_type_id: actionType.id,
            kind:           actionType.kind,
            operation:      actionType.operation,
            icon:           actionType.icon,
            color:          actionType.color,
          },
        })
        .eq('source_id', actionType.id)
        .eq('type', 'action_type');
    }

    return NextResponse.json({ actionType, version: versionInfo });
  } catch (err: any) {
    console.error('[ActionTypes API] PUT error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}

// ============================================================================
// DELETE
// ============================================================================

export async function DELETE(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: '`id` required' }, { status: 400 });

  try {
    // Remove the mirror project_files row first (no FK cascade exists — it's
    // a logical link via source_id + type='action_type').
    await supabaseRLS
      .from('project_files')
      .delete()
      .eq('source_id', id)
      .eq('type', 'action_type');

    const { error } = await supabaseRLS
      .from('action_types')
      .delete()
      .eq('id', id);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error('[ActionTypes API] DELETE error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}
