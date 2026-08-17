// app/(app)/[slug]/warehouse/hooks/useConnectionDiscovery.ts
// A Connection's "schema" — derived from the SAME live discovery the
// /integraciones Explore tab already uses (GET /api/integrations/[service]
// /tables), not a new discovery mechanism. That route is cache-first: it
// reads `user_credentials.metadata.tables` if already discovered, and only
// re-runs the live introspection query (see the postgresql/mysql/... cases
// in app/api/integrations/[service]/tables/route.ts) when there's no cache
// or `refresh=true` is passed. We group the flat `tables[]` response by
// `schema` client-side — same grouping ResourceTreeSidebar.tsx does by
// parsing `path.split('.')[0]` — so a Connection can render as
// Connection → Schema → Table, mirroring Catalog → Schema → Item.
'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';

export interface DiscoveredTable {
  name: string;
  schema: string;
  estimatedRows: number;
  columnsCount: number;
}

export interface DiscoveredSchema {
  name: string;
  tables: DiscoveredTable[];
}

export interface ConnectionDiscovery {
  status: 'ready' | 'no_tables' | 'error';
  schemas: DiscoveredSchema[];
  totalTables: number;
  message?: string;
}

export async function fetchConnectionDiscovery(
  serviceType: string,
  credentialId: string,
  refresh: boolean,
): Promise<ConnectionDiscovery> {
  const qs = new URLSearchParams({ credentialId });
  if (refresh) qs.set('refresh', 'true');
  const res = await fetch(`/api/integrations/${serviceType}/tables?${qs.toString()}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Discovery failed (${res.status})`);

  const tables: DiscoveredTable[] = (data.tables || []).map((t: any) => ({
    name: t.name,
    schema: t.schema || 'public',
    estimatedRows: t.estimatedRows || 0,
    columnsCount: t.columnsCount || 0,
  }));

  const bySchema = new Map<string, DiscoveredTable[]>();
  for (const t of tables) {
    if (!bySchema.has(t.schema)) bySchema.set(t.schema, []);
    bySchema.get(t.schema)!.push(t);
  }
  const schemas: DiscoveredSchema[] = Array.from(bySchema.entries())
    .map(([name, tables]) => ({ name, tables }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    status: data.status === 'error' ? 'error' : tables.length === 0 ? 'no_tables' : 'ready',
    schemas,
    totalTables: data.totalTables ?? tables.length,
    message: data.message,
  };
}

/**
 * `enabled` gates the fetch — pass whether the connection's tree node (or
 * detail view) is actually expanded/open, so we don't fire a live discovery
 * query against every connected external database on every page load.
 */
export function useConnectionDiscovery(
  serviceType: string | null,
  credentialId: string | null,
  enabled: boolean,
): UseQueryResult<ConnectionDiscovery, Error> {
  return useQuery<ConnectionDiscovery, Error>({
    queryKey: keys.warehouse.connectionDiscovery(credentialId ?? ''),
    queryFn: () => fetchConnectionDiscovery(serviceType as string, credentialId as string, false),
    enabled: enabled && !!serviceType && !!credentialId,
    staleTime: 60_000,
  });
}
