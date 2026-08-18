// app/(app)/[slug]/catalog/governance/access-control-policies/page.tsx
// Entry route for Governance › Access Control Policies — thin server
// wrapper, same pattern as catalog/governance/tags/page.tsx. All
// interactivity lives in AccessControlPoliciesClient.
export const dynamic = 'force-dynamic';

import AccessControlPoliciesClient from './AccessControlPoliciesClient';

export default function Page() {
  return <AccessControlPoliciesClient />;
}
