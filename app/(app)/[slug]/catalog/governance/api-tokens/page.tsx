// app/(app)/[slug]/catalog/governance/api-tokens/page.tsx
// Entry route for Governance › API Tokens — thin server wrapper, same
// pattern as catalog/governance/tags/page.tsx. All interactivity lives in
// ApiTokensClient.
export const dynamic = 'force-dynamic';

import ApiTokensClient from './ApiTokensClient';

export default function Page() {
  return <ApiTokensClient />;
}
