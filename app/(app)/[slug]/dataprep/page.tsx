// app/(app)/[slug]/dataprep/page.tsx
// Entry route for the new Data Prep shell — standalone, like integraciones/
// (no WorkspaceShell, no legacy canvas dependency). Thin server wrapper;
// all interactivity lives in DataPrepClient (pointer-driven canvas needs
// the browser).
export const dynamic = 'force-dynamic';

import DataPrepClient from './DataPrepClient';

export default function Page() {
  return <DataPrepClient />;
}
