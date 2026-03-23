// app/api/integrations/load-options/route.ts
// ============================================================================
// Dynamic Options Loader — fetches tables, columns, etc. from connected services
// ============================================================================
//
// POST /api/integrations/load-options
// { nodeType, method, dependencyValues }
//
// Returns: { success, options: [{ name, value, description? }] }
// ============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials } from '@/lib/canvas/helper/credentials';
import { resolveCredentialMapping } from '@/lib/executors/utils/credential-map';
import { normalizeNodeType } from '@/lib/executors/registry';

// ============================================================================
// TYPES
// ============================================================================

interface LoadOptionsPayload {
  nodeType: string;
  method: string;
  dependencyValues?: Record<string, any>;
}

interface OptionItem {
  name: string;
  value: string;
  description?: string;
}

// ============================================================================
// SUPABASE LOADERS
// ============================================================================

async function supabaseGetTables(
  credentials: Record<string, any>,
  deps: Record<string, any>
): Promise<OptionItem[]> {
  const host = (credentials.host || credentials.url || '').replace(/\/+$/, '');
  const apiKey = credentials.serviceRole || credentials.apiKey || credentials.token || '';
  const schema = deps.useCustomSchema ? (deps.schema || 'public') : 'public';

  // Use Supabase's OpenAPI endpoint to list tables
  // The /rest/v1/ endpoint returns available tables via OpenAPI spec
  const res = await fetch(`${host}/rest/v1/`, {
    method: 'GET',
    headers: {
      'apikey': apiKey,
      'Authorization': `Bearer ${apiKey}`,
      'Accept-Profile': schema,
    },
  });

  if (!res.ok) {
    // Fallback: try the information_schema approach via RPC
    const rpcRes = await fetch(`${host}/rest/v1/rpc/get_tables`, {
      method: 'POST',
      headers: {
        'apikey': apiKey,
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ schema_name: schema }),
    });

    if (rpcRes.ok) {
      const tables = await rpcRes.json();
      return tables.map((t: any) => ({
        name: t.table_name || t.name || t,
        value: t.table_name || t.name || t,
      }));
    }

    throw new Error(`Failed to fetch tables: ${res.status}`);
  }

  // Parse OpenAPI spec — the /rest/v1/ endpoint returns OpenAPI JSON
  const spec = await res.json();

  // The paths in the OpenAPI spec correspond to table names
  if (spec.paths) {
    const tables: OptionItem[] = Object.keys(spec.paths)
      .map(path => path.replace(/^\//, ''))
      .filter(name => name && !name.startsWith('rpc/'))
      .sort()
      .map(name => ({ name, value: name }));

    return tables;
  }

  // If it's a definitions-based spec
  if (spec.definitions) {
    const tables: OptionItem[] = Object.keys(spec.definitions)
      .sort()
      .map(name => ({ name, value: name }));

    return tables;
  }

  return [];
}

async function supabaseGetTableColumns(
  credentials: Record<string, any>,
  deps: Record<string, any>
): Promise<OptionItem[]> {
  const host = (credentials.host || credentials.url || '').replace(/\/+$/, '');
  const apiKey = credentials.serviceRole || credentials.apiKey || credentials.token || '';
  const schema = deps.useCustomSchema ? (deps.schema || 'public') : 'public';
  const tableId = deps.tableId || '';

  if (!tableId) return [];

  // Fetch one row with HEAD to get column information from headers
  // Or fetch the OpenAPI spec which has column definitions
  const res = await fetch(`${host}/rest/v1/`, {
    method: 'GET',
    headers: {
      'apikey': apiKey,
      'Authorization': `Bearer ${apiKey}`,
      'Accept-Profile': schema,
    },
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch columns: ${res.status}`);
  }

  const spec = await res.json();

  // Look for the table definition in the OpenAPI spec
  const tableDef = spec.definitions?.[tableId];
  if (tableDef?.properties) {
    return Object.entries(tableDef.properties)
      .map(([name, prop]: [string, any]) => ({
        name,
        value: name,
        description: prop.description || `${prop.type || 'unknown'}${prop.format ? ` (${prop.format})` : ''}`,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // Fallback: fetch one row and use its keys
  const rowRes = await fetch(`${host}/rest/v1/${tableId}?select=*&limit=1`, {
    method: 'GET',
    headers: {
      'apikey': apiKey,
      'Authorization': `Bearer ${apiKey}`,
      'Accept-Profile': schema,
    },
  });

  if (rowRes.ok) {
    const rows = await rowRes.json();
    if (Array.isArray(rows) && rows.length > 0) {
      return Object.keys(rows[0])
        .sort()
        .map(name => ({ name, value: name }));
    }
  }

  return [];
}

// ============================================================================
// METHOD REGISTRY — maps loadOptionsMethod names to handler functions
// ============================================================================

type LoaderFn = (
  credentials: Record<string, any>,
  deps: Record<string, any>
) => Promise<OptionItem[]>;

const METHOD_REGISTRY: Record<string, Record<string, LoaderFn>> = {
  supabase: {
    getTables: supabaseGetTables,
    getTableColumns: supabaseGetTableColumns,
  },
  // Add more services here as needed:
  // postgres: { getTables: ..., getTableColumns: ... },
  // mysql: { getTables: ..., getTableColumns: ... },
};

// ============================================================================
// POST /api/integrations/load-options
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    // 1. Auth
    const userId = request.headers.get('X-User-Id');
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'Authentication required' },
        { status: 401 }
      );
    }

    // 2. Parse body
    const body: LoadOptionsPayload = await request.json();
    const { nodeType, method, dependencyValues = {} } = body;

    if (!nodeType || !method) {
      return NextResponse.json(
        { success: false, error: 'nodeType and method are required' },
        { status: 400 }
      );
    }

    // 3. Resolve service type
    const normalizedType = normalizeNodeType(nodeType);
    const credMapping = resolveCredentialMapping(normalizedType);

    // 4. Get credentials
    let credentials = await getUserCredentials(userId, credMapping.serviceType, credMapping.credentialType);

    if (!credentials && credMapping.alternativeTypes) {
      for (const altType of credMapping.alternativeTypes) {
        credentials = await getUserCredentials(userId, credMapping.serviceType, altType);
        if (credentials) break;
      }
    }

    if (!credentials) {
      return NextResponse.json(
        { success: false, error: `No credentials found for "${normalizedType}". Configure credentials first.` },
        { status: 400 }
      );
    }

    // 5. Find the loader function
    const serviceMethods = METHOD_REGISTRY[credMapping.serviceType];
    if (!serviceMethods) {
      return NextResponse.json(
        { success: false, error: `No dynamic options available for service: "${credMapping.serviceType}"` },
        { status: 404 }
      );
    }

    const loader = serviceMethods[method];
    if (!loader) {
      return NextResponse.json(
        { success: false, error: `Unknown method "${method}" for service "${credMapping.serviceType}"`, availableMethods: Object.keys(serviceMethods) },
        { status: 404 }
      );
    }

    // 6. Execute loader
    console.log(`[load-options] ${credMapping.serviceType}.${method}`, { userId, deps: Object.keys(dependencyValues) });

    const options = await loader(credentials, dependencyValues);

    return NextResponse.json({
      success: true,
      options,
      meta: { method, service: credMapping.serviceType, count: options.length },
    });

  } catch (error: any) {
    console.error('[load-options] Error:', error);
    return NextResponse.json(
      { success: false, error: `Failed to load options: ${error.message}` },
      { status: 500 }
    );
  }
}
