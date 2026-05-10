import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';

import { ontologyErrorResponse } from '@/lib/ontology/api-error';
import { OntologyError } from '@/lib/ontology/errors';
import { listObjects, upsertObject, getObjectTypeWithProperties } from '@/lib/ontology/queries';
import type { ObjectTypePropertyRow } from '@/lib/ontology/queries';
import { resolveObjectTypeNameOrId } from '@/lib/ontology/resolveContext';
import type { ObjectStatus } from '@/lib/ontology/types';

function validateProperties(props: unknown, schema: ObjectTypePropertyRow[]) {
  if (props && typeof props !== 'object') {
    throw new OntologyError('INVALID_PROPERTIES', 'properties must be an object');
  }
  const properties = (props as Record<string, unknown>) || {};
  const errors: Record<string, string> = {};

  for (const field of schema) {
    const val = properties[field.column_name];
    
    // Required check
    if (field.role === 'required' || field.is_required) {
      if (val === undefined || val === null || val === '') {
        errors[field.column_name] = 'Property is required';
        continue;
      }
    }
    
    // Type validation
    if (val !== undefined && val !== null) {
      const type = typeof val;
      if (field.data_type === 'number' && type !== 'number') {
        errors[field.column_name] = `Expected number, got ${type}`;
      } else if (field.data_type === 'boolean' && type !== 'boolean') {
        errors[field.column_name] = `Expected boolean, got ${type}`;
      } else if (field.data_type === 'text' && type !== 'string') {
        errors[field.column_name] = `Expected string, got ${type}`;
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    throw new OntologyError('INVALID_PROPERTIES', 'Property validation failed', { cause: errors });
  }
}

const VALID_OBJECT_STATUSES: ReadonlySet<string> = new Set(['active', 'archived']);

function parseObjectStatus(raw: string | null): ObjectStatus | undefined {
  return raw && VALID_OBJECT_STATUSES.has(raw) ? (raw as ObjectStatus) : undefined;
}

// ─────────────────────────────────────────────────────────────────
// GET /object-types/:nameOrId/objects
// ─────────────────────────────────────────────────────────────────

export const GET = withSdkInstrumentation(
  'GET /object-types/:nameOrId/objects',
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

      const url = new URL(req.url);
      const limit = url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined;
      const offset = url.searchParams.get('offset') ? Number(url.searchParams.get('offset')) : undefined;
      const page = await listObjects(supabaseAdmin, {
        workspaceId: auth.claims.ws,
        objectTypeId: ot.id,
        status: parseObjectStatus(url.searchParams.get('status')),
        search: url.searchParams.get('search') ?? undefined,
        useRaw: url.searchParams.get('raw') === 'true',
        limit,
        offset,
      });
      return NextResponse.json({
        objects: page.objects,
        hasMore: page.hasMore,
        pagination: { limit: limit ?? 50, offset: offset ?? 0 },
      }, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      return ontologyErrorResponse(err);
    }
  },
);

// ─────────────────────────────────────────────────────────────────
// POST /object-types/:nameOrId/objects
// ─────────────────────────────────────────────────────────────────

async function parseJsonBody(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {};
  } catch {
    throw new OntologyError('INVALID_INPUT', 'Request body must be valid JSON');
  }
}

export const POST = withSdkInstrumentation(
  'POST /object-types/:nameOrId/objects',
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

      const body = await parseJsonBody(req);
      if (!body.primaryKey || !body.name) {
        return ontologyErrorResponse(
          new OntologyError('INVALID_INPUT', 'primaryKey and name are required'),
        );
      }

      // 1. Fetch schema
      const schema = await getObjectTypeWithProperties(supabaseAdmin, ot.id);
      
      // 2. Validate properties
      validateProperties(body.properties, schema);

      const result = await upsertObject(supabaseAdmin, {
        workspaceId: auth.claims.ws,
        objectTypeId: ot.id,
        primaryKey: String(body.primaryKey),
        name: String(body.name),
        properties: body.properties as Record<string, unknown> | undefined,
        propertyOverrides: body.propertyOverrides as Record<string, unknown> | undefined,
        idempotencyKey: body.idempotencyKey as string | undefined,
        confidence: body.confidence != null ? Number(body.confidence) : undefined,
        actor: auth.claims.sub,
      });

      return NextResponse.json({
        object: {
          id: result.objectId,
          wasCreated: result.wasCreated,
          primaryKey: result.primaryKey,
          name: result.name,
          status: result.status,
          updatedAt: result.updatedAt,
        }
      }, {
        status: result.wasCreated ? 201 : 200,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      return ontologyErrorResponse(err);
    }
  },
);
