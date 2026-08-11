// app/(app)/[slug]/catalog/page.tsx
// Entry route for the new Data Catalog shell — standalone, like dataprep/
// and notebooks/ (no WorkspaceShell, no legacy Warehouse dependency).
// Thin server wrapper; all interactivity lives in CatalogClient.
export const dynamic = 'force-dynamic';

import CatalogClient from './CatalogClient';

export default function Page() {
  return <CatalogClient />;
}
