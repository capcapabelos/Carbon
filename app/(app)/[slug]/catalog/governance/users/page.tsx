// app/(app)/[slug]/catalog/governance/users/page.tsx
// Entry route for Governance › Users & Roles — thin server wrapper, same
// pattern as catalog/governance/api-tokens/page.tsx. All interactivity
// lives in UsersClient.
export const dynamic = 'force-dynamic';

import UsersClient from './UsersClient';

export default function Page() {
  return <UsersClient />;
}
