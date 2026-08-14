// app/(app)/[slug]/catalog/governance/tags/page.tsx
// Entry route for Governance › Tags — thin server wrapper, same pattern as
// catalog/page.tsx. All interactivity lives in TagsClient.
export const dynamic = 'force-dynamic';

import TagsClient from './TagsClient';

export default function Page() {
  return <TagsClient />;
}
