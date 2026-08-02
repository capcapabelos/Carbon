// ═══════════════════════════════════════════════════════════════════
// app/api/ontology-bus/kill-switch/route.ts
//
// ⚠️ MOVIDO desde /api/observability/kill-switch (2026-08-02).
// Motivo: JERARQUÍA. Esto no es observabilidad — es un CONTROL operativo del
// bus de la ontología LEGACY (chains / dispatcher / triggers / executions).
// El nombre «observabilidad» pertenece ahora en exclusiva a la observabilidad
// del DATO, que vive en la app Observability sobre OpenMetadata.
//
// 🔻 LEGACY, con fecha de caducidad: se retira JUNTO con la ontología legacy.
// No se ha borrado ya porque es el FRENO DE EMERGENCIA de una maquinaria que
// puede seguir corriendo en producción: quitar el endpoint no apaga el bus,
// sólo quita la forma de apagarlo. Se borra cuando el bus esté apagado.
//
// Ver docs/architecture/agentic-data-cloud.md §9 (la ontología legacy queda
// fuera, también para las acciones).
//
// Fase 7.1 — Admin-facing kill-switch para feature flags dinámicos.
//
// Endpoints
// ─────────
//   GET    → lista estado efectivo de todos los flags
//   POST   → body {flag, enabled, reason?} — fija override Redis
//   DELETE → body {flag} — clear override, falls back a env/default
//
// Solo `admin` (via `requirePermission('admin')`) puede mutar. `view`
// basta para leer. Toda mutación emite un WARN a logs para audit.
//
// Flags expuestos
// ───────────────
//   chains_enabled       — ontology bus emit
//   dispatcher_enabled   — consumer loops
//   triggers_enabled     — trigger matching
//   executions_enabled   — action_type wrapper
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { logger as pino } from '@/lib/logger';
import {
  FLAG_KEYS,
  FLAG_DEFINITIONS,
  getAllFlagStates,
  getFlagState,
  setFlag,
  type FlagKey,
} from '@/lib/config/feature-flags';

const killLogger = pino.child({ component: 'observability-kill-switch' });

// ────────────────────────────────────────────────────────────────────
// GET — read all flag states
// ────────────────────────────────────────────────────────────────────

export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  try {
    const flags = await getAllFlagStates();
    return NextResponse.json({
      flags: flags.map(f => ({
        key:         f.key,
        effective:   f.effective,
        source:      f.source,
        envValue:    f.envValue,
        override:    f.override,
        default:     f.default,
        description: f.definition.description,
        envVar:      f.definition.envVar,
      })),
      retrievedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: 'internal_error', message: err?.message ?? 'unknown' },
      { status: 500 },
    );
  }
}

// ────────────────────────────────────────────────────────────────────
// POST — set override
// ────────────────────────────────────────────────────────────────────

interface SetBody {
  flag?:    string;
  enabled?: boolean;
  reason?:  string;
}

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  let body: SetBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'invalid JSON body' }, { status: 400 });
  }

  const flag = body.flag;
  if (!flag || !isFlagKey(flag)) {
    return NextResponse.json(
      { error: 'bad_request', message: `flag must be one of: ${FLAG_KEYS.join(', ')}` },
      { status: 400 },
    );
  }
  if (typeof body.enabled !== 'boolean') {
    return NextResponse.json(
      { error: 'bad_request', message: 'enabled must be boolean' },
      { status: 400 },
    );
  }

  try {
    const before = await getFlagState(flag);
    const after  = await setFlag(flag, body.enabled);

    killLogger.warn(
      {
        flag,
        before:  before.effective,
        after:   after.effective,
        actor:   ctx.userId,
        workspaceId: ctx.workspaceId,
        reason:  body.reason ?? null,
      },
      `kill-switch: flag '${flag}' ${before.effective} → ${after.effective}`,
    );

    return NextResponse.json({
      flag: {
        key:         after.key,
        effective:   after.effective,
        source:      after.source,
        envValue:    after.envValue,
        override:    after.override,
        default:     after.default,
        description: after.definition.description,
        envVar:      after.definition.envVar,
      },
      before:  { effective: before.effective, source: before.source },
      actor:   ctx.userId,
      reason:  body.reason ?? null,
      changedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: 'internal_error', message: err?.message ?? 'unknown' },
      { status: 500 },
    );
  }
}

// ────────────────────────────────────────────────────────────────────
// DELETE — clear override (return to env/default)
// ────────────────────────────────────────────────────────────────────

export async function DELETE(req: NextRequest) {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  let body: { flag?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'invalid JSON body' }, { status: 400 });
  }

  const flag = body.flag;
  if (!flag || !isFlagKey(flag)) {
    return NextResponse.json(
      { error: 'bad_request', message: `flag must be one of: ${FLAG_KEYS.join(', ')}` },
      { status: 400 },
    );
  }

  try {
    const before = await getFlagState(flag);
    const after  = await setFlag(flag, null);

    killLogger.warn(
      {
        flag,
        before:  before.effective,
        after:   after.effective,
        actor:   ctx.userId,
        workspaceId: ctx.workspaceId,
        action:  'clear_override',
      },
      `kill-switch: override cleared for '${flag}' (now ${after.source})`,
    );

    return NextResponse.json({
      flag: {
        key:         after.key,
        effective:   after.effective,
        source:      after.source,
        envValue:    after.envValue,
        override:    after.override,
        default:     after.default,
        description: after.definition.description,
        envVar:      after.definition.envVar,
      },
      before:  { effective: before.effective, source: before.source },
      actor:   ctx.userId,
      clearedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: 'internal_error', message: err?.message ?? 'unknown' },
      { status: 500 },
    );
  }
}

// ── Helpers ─────────────────────────────────────────────────────────

function isFlagKey(v: string): v is FlagKey {
  return (FLAG_KEYS as readonly string[]).includes(v);
}
