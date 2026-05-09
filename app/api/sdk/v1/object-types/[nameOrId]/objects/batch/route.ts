import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';

import { ontologyErrorResponse } from '@/lib/ontology/api-error';
import { OntologyError } from '@/lib/ontology/errors';
import { upsertObjectsBatch } from '@/lib/ontology/queries';
import { resolveObjectTypeNameOrId } from '@/lib/ontology/resolveContext';

// ─────────────────────────────────────────────────────────────────
// POST /object-types/:nameOrId/objects/batch
// ─────────────────────────────────────────────────────────────────

export const POST = withSdkInstrumentation(
  'POST /object-types/:nameOrId/objects/batch',
  async (
    req: NextRequest,
    { params }: { params: Promise<{ nameOrId: string }> },
  ) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    try {
      const { nameOrId } = await params;
      const ot = await resolveObjectTypeNameOrId(supabaseAdmin, nameOrId, auth.claims.ws);

      let body: { items?: unknown[] };
      try {
        body = await req.json();
      } catch {
        return ontologyErrorResponse(
          new OntologyError('INVALID_INPUT', 'Request body must be valid JSON'),
        );
      }
      if (!Array.isArray(body.items) || body.items.length === 0) {
        return ontologyErrorResponse(
          new OntologyError('INVALID_INPUT', 'items must be a non-empty array'),
        );
      }

      if (body.items.length > 500) {
        return ontologyErrorResponse(
          new OntologyError('INVALID_INPUT', 'batch size exceeds maximum of 500 items'),
        );
      }

      const validItems = body.items.map((rawItem: unknown, index: number) => {
        if (typeof rawItem !== 'object' || rawItem === null) {
          throw new OntologyError('INVALID_INPUT', `item at index ${index} must be an object`);
        }
        const item = rawItem as Record<string, unknown>;
        if (!item.primaryKey || !item.name) {
          throw new OntologyError('INVALID_INPUT', `item at index ${index} must have a primaryKey and name`);
        }
        return {
          primaryKey: String(item.primaryKey),
          name: String(item.name),
          properties: item.properties as Record<string, unknown> | undefined,
          propertyOverrides: item.propertyOverrides as Record<string, unknown> | undefined,
          idempotencyKey: item.idempotencyKey as string | undefined,
          confidence: item.confidence != null ? Number(item.confidence) : undefined,
        };
      });

      const result = await upsertObjectsBatch(supabaseAdmin, {
        workspaceId: auth.claims.ws,
        objectTypeId: ot.id,
        items: validItems,
        actor: auth.claims.sub,
      });

      return NextResponse.json(result, {
        status: result.createdCount > 0 ? 201 : 200,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      return ontologyErrorResponse(err);
    }
  },
);
