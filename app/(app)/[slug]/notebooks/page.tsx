// app/(app)/[slug]/notebooks/page.tsx
// Entry route for the new Notebooks shell — standalone, like dataprep/
// (no WorkspaceShell, no legacy JupyterHub dependency). Thin server
// wrapper; all interactivity lives in NotebooksClient.
export const dynamic = 'force-dynamic';

import NotebooksClient from './NotebooksClient';

interface PageProps {
  // `?tab=streamlit` — set by the Home's "Streamlit App" card (see
  // WorkspaceHomeTab.tsx) to land on streamlit_app.py instead of the
  // notebook. Read here and passed down, same convention as
  // integraciones/page.tsx — not `useSearchParams()` in the client, which
  // would need a Suspense boundary this route has no other reason for.
  searchParams: Promise<{ tab?: string }>;
}

export default async function Page({ searchParams }: PageProps) {
  const params = await searchParams;
  return <NotebooksClient initialTab={params.tab} />;
}
