// app/(app)/[slug]/catalog/governance/roles/page.tsx
// Entry route for Governance › Roles — thin server wrapper, same pattern
// as catalog/governance/tags/page.tsx. All interactivity lives in
// RolesClient.
export const dynamic = 'force-dynamic';

import RolesClient from './RolesClient';

export default function Page() {
  return <RolesClient />;
}
