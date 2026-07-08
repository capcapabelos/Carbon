'use client';
// THROWAWAY visual-QA route — not part of the app, delete after use.
// Mounts the real WarehouseCatalogSidebar with a mocked
// /api/dataspace/catalog response so it can be screenshotted without
// Clerk auth / a live Supabase-backed Warehouse.
import { useEffect, useState } from 'react';
import WarehouseCatalogSidebar from '@/components/workspace/shared/WarehouseCatalogSidebar';

const MOCK = {
  catalogs: [
    {
      id: 'cat-main',
      name: 'main',
      schemas: [
        {
          id: 'sch-default',
          name: 'default',
          datasets: [
            { id: 'd1', name: 'orders', tier: null, row_count: 12000, column_count: 8 },
            { id: 'd2', name: 'customers_bronze', tier: 'bronze', row_count: 500, column_count: 5 },
            { id: 'd3', name: 'revenue_gold', tier: 'gold', row_count: 900, column_count: 6 },
          ],
          views: [{ id: 'v1', name: 'active_customers' }],
          volumes: [{ id: 'vol1', name: 'raw_uploads' }],
          unstructuredDatasets: [{ id: 'u1', name: 'support_tickets' }],
        },
        {
          id: 'sch-staging',
          name: 'staging',
          datasets: [{ id: 'd4', name: 'stg_orders' }],
          views: [],
          volumes: [],
          unstructuredDatasets: [],
        },
      ],
    },
    { id: 'cat-analytics', name: 'analytics', schemas: [] },
  ],
};

export default function DevTreePreview() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const orig = window.fetch.bind(window);
    window.fetch = (async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input?.url;
      if (url && url.includes('/api/dataspace/catalog')) {
        return new Response(JSON.stringify(MOCK), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return orig(input, init);
    }) as typeof window.fetch;
    setReady(true);
  }, []);
  if (!ready) return null;
  return (
    <div style={{ height: '100vh', display: 'flex' }}>
      <WarehouseCatalogSidebar onPickTable={() => {}} />
    </div>
  );
}
