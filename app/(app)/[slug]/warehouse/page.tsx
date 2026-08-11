// app/(app)/[slug]/warehouse/page.tsx
// Entry route for the Carbon Warehouse Explorer — standalone, like
// dataprep/, notebooks/ and catalog/. Thin server wrapper; deep-link query
// params are read client-side in WarehouseClient (see deepLink.ts) since
// the 3 shapes interact and are simpler handled reactively.
export const dynamic = 'force-dynamic';

import WarehouseClient from './WarehouseClient';

export default function Page() {
  return <WarehouseClient />;
}
