// ═══════════════════════════════════════════════════════════════════
// app/api/handshake/discover-schema/route.ts — Fase 5.2
//
// POST /api/handshake/discover-schema
//
// Body: { service, credentialId, params }
// Returns: ServiceSchemaSnapshot (jsonb shape per-service)
//
// Side-effect-imported: el adapter de cada servicio se auto-registra
// al hacer import del módulo. Aquí importamos los conocidos.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/graphs/auth';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { getAdapter, UnknownServiceError } from '@/lib/handshake/adapters/registry';
import { SchemaDiscoveryError } from '@/lib/handshake/adapters/types';

// Side-effect import del barrel — registra TODOS los handshake adapters
// disponibles en el registry global. Single source para evitar
// copy-paste regressions (Bug 1 del audit Fase 7.5).
import '@/lib/handshake/adapters';

const BodySchema = z.object({
  service:      z.string().min(1),
  credentialId: z.string().uuid(),
  params:       z.record(z.unknown()).default({}),
});

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid_body', issues: parsed.error.issues },
      { status: 400 },
    );
  }
  const { service, credentialId, params } = parsed.data;

  // 1. Resolver adapter (lookup en registry plug-in)
  let adapter;
  try {
    adapter = getAdapter(service);
  } catch (err) {
    if (err instanceof UnknownServiceError) {
      return NextResponse.json(
        { error: 'unknown_service', service },
        { status: 404 },
      );
    }
    throw err;
  }

  // 2. Resolver credenciales (RLS-protected via supabaseAdmin con service_type check)
  const credsResult = await loadServiceCredentials(credentialId, service);
  if (!credsResult.ok) {
    return NextResponse.json(
      { error: credsResult.error },
      { status: credsResult.status },
    );
  }

  // 3. Discover schema vía adapter — congela un ServiceSchemaSnapshot
  try {
    const snapshot = await adapter.discoverSchema(credsResult.credentials, params);
    return NextResponse.json({ ok: true, snapshot });
  } catch (err) {
    if (err instanceof SchemaDiscoveryError) {
      return NextResponse.json(
        { error: 'schema_discovery_failed', message: err.message },
        { status: 422 },
      );
    }
    return NextResponse.json(
      { error: 'discover_threw', message: (err as Error).message },
      { status: 500 },
    );
  }
}
