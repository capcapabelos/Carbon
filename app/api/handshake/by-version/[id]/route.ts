// ═══════════════════════════════════════════════════════════════════
// app/api/handshake/by-version/[id]/route.ts — Fase 5.2
//
// GET /api/handshake/by-version/:actionTypeVersionId
//
// Returns: { handshake: Handshake } — documento canonical reconstruido
// desde las 5 tablas vía `loadHandshakeByVersion` del executor.
//
// Read-only. Usa el mismo loader que el handshakeExecutor — single
// source of truth: lo que el executor ve es lo que el UI muestra.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import {
  HandshakeLoadError,
  HandshakeNotFoundError,
  loadHandshakeByVersion,
} from '@/lib/executors/handshake/load';

// Side-effect import del barrel — registra TODOS los handshake adapters.
// El loader necesita el adapter del servicio para incluirlo en el
// LoadedHandshake. Single source: si el handshake fue firmado para
// awsdynamodb (o cualquier servicio futuro), el barrel lo cubre.
import '@/lib/handshake/adapters';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { id } = await context.params;
  if (!id || !UUID_RE.test(id)) {
    return NextResponse.json(
      { error: 'invalid_version_id' },
      { status: 400 },
    );
  }

  try {
    const loaded = await loadHandshakeByVersion(id);

    // Workspace tenancy check defensivo (RLS lo protege también).
    if (loaded.handshake.workspaceId !== ctx.workspaceId) {
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }

    return NextResponse.json({
      ok: true,
      handshake:     loaded.handshake,
      versionNumber: loaded.versionNumber,
      ot:            loaded.ot,
    });
  } catch (err) {
    if (err instanceof HandshakeNotFoundError) {
      return NextResponse.json(
        { error: 'handshake_not_found', actionTypeVersionId: id },
        { status: 404 },
      );
    }
    if (err instanceof HandshakeLoadError) {
      return NextResponse.json(
        { error: 'handshake_load_failed', message: err.message },
        { status: 500 },
      );
    }
    return NextResponse.json(
      { error: 'unknown_error', message: (err as Error).message },
      { status: 500 },
    );
  }
}
