'use client';
// RUTA DESECHABLE de QA visual — no forma parte de la app, bórrala al
// terminar. Vive bajo [slug] únicamente para que useWorkspaceSlug() resuelva
// (ApiTokensClient la requiere para el breadcrumb/sidebar nav), mismo caso
// que dev-source-detail-carbon-preview. No monta ningún WorkspaceContext
// mock: ApiTokensClient no lo usa. Sin sesión real, el fetch a
// /api/api-keys devuelve 401/403 y la vista cae en su estado vacío — sirve
// para comprobar layout/chrome del Carbon, no datos reales.
import ApiTokensClient from '@/app/(app)/[slug]/catalog/governance/api-tokens/ApiTokensClient';

export default function DevApiTokensPreview() {
  return <ApiTokensClient />;
}
