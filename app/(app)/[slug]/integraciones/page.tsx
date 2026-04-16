export const dynamic = 'force-dynamic';

import IntegracionesClient from './IntegracionesClient';

interface PageProps {
  searchParams: Promise<{
    view?: string;
    integrationId?: string;
    credentialId?: string;
  }>;
}

/**
 * /dashboard/integraciones — entry route.
 *
 * Accepts deep-link params from anywhere in the app (notably from
 * Project & Files when the user clicks a `source` or `sync` item):
 *   ?view=source-detail&integrationId=postgresql&credentialId=<uuid>
 *
 * IntegracionesClient consumes these via its initialView/initial*Id props
 * and restores directly into the source detail view on mount.
 */
export default async function Page({ searchParams }: PageProps) {
  const params = await searchParams;
  return (
    <IntegracionesClient
      initialView={params.view}
      initialIntegrationId={params.integrationId || null}
      initialCredentialId={params.credentialId || null}
    />
  );
}
