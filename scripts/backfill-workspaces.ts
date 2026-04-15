// scripts/backfill-workspaces.ts
// ═══════════════════════════════════════════════════════════════════
// One-shot backfill: syncs existing Clerk Organizations + memberships
// into the Supabase `workspaces` + `workspace_members` tables.
//
// WHY:
//   The webhook handler (app/api/clerk-webhook/route.ts) keeps Clerk
//   and Supabase in sync for all future events. But any orgs that
//   existed BEFORE the webhook was configured (e.g. the one you just
//   created in the Clerk dashboard) never fired an event we caught.
//   This script walks Clerk's API and upserts them.
//
// WHAT IT DOES:
//   1. Lists every Clerk Organization
//   2. For each, upserts into `workspaces`
//   3. Lists every membership in that org
//   4. Upserts each membership into `workspace_members` with role
//      resolved the same way the webhook does
//
// IDEMPOTENT: safe to re-run. Uses UPSERT on conflict.
//
// USAGE:
//   Needs CLERK_SECRET_KEY and SUPABASE_SERVICE_ROLE_KEY in env.
//   Run with:
//     npx tsx scripts/backfill-workspaces.ts
//   Or (if dotenv-cli is installed, which this project does have):
//     dotenv -e .env.local -- tsx scripts/backfill-workspaces.ts
// ═══════════════════════════════════════════════════════════════════

import { createClerkClient } from '@clerk/backend';
import supabaseAdmin from '@/lib/db/client';

const VALID_ROLES = ['owner', 'admin', 'editor', 'viewer', 'guest'] as const;
type AppRole = (typeof VALID_ROLES)[number];

function resolveAppRole(
  userId: string,
  clerkRole: string,
  ownerUserId: string,
  metadataRole: unknown,
): AppRole {
  if (userId === ownerUserId) return 'owner';
  if (typeof metadataRole === 'string' && (VALID_ROLES as readonly string[]).includes(metadataRole)) {
    return metadataRole as AppRole;
  }
  if (clerkRole === 'org:admin') return 'admin';
  return 'viewer';
}

async function main() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) throw new Error('CLERK_SECRET_KEY not set');

  const clerk = createClerkClient({ secretKey });

  console.log('[backfill] Fetching Clerk organizations...');
  const orgsRes = await clerk.organizations.getOrganizationList({ limit: 500 });
  const orgs = orgsRes.data;
  console.log(`[backfill] Found ${orgs.length} organization(s)`);

  let workspacesUpserted = 0;
  let membersUpserted = 0;

  for (const org of orgs) {
    console.log(`\n[backfill] Processing org "${org.name}" (${org.id})`);

    // 1) Upsert workspace row
    const { error: wsErr } = await supabaseAdmin.from('workspaces').upsert(
      {
        clerk_org_id: org.id,
        name: org.name,
        slug: org.slug ?? org.id,
        owner_user_id: org.createdBy,
      },
      { onConflict: 'clerk_org_id' },
    );
    if (wsErr) {
      console.error(`  ✗ workspace upsert failed: ${wsErr.message}`);
      continue;
    }
    workspacesUpserted++;
    console.log(`  ✓ workspace upserted`);

    // 2) Get workspace id for FK reference
    const { data: ws, error: readErr } = await supabaseAdmin
      .from('workspaces')
      .select('id, owner_user_id')
      .eq('clerk_org_id', org.id)
      .single();
    if (readErr || !ws) {
      console.error(`  ✗ workspace readback failed: ${readErr?.message ?? 'not found'}`);
      continue;
    }

    // 3) List memberships for this org
    const memsRes = await clerk.organizations.getOrganizationMembershipList({
      organizationId: org.id,
      limit: 500,
    });
    const mems = memsRes.data;
    console.log(`  → ${mems.length} member(s)`);

    // 4) Upsert each membership
    for (const m of mems) {
      const userId = m.publicUserData?.userId;
      if (!userId) {
        console.warn(`  ⚠ membership ${m.id} has no user_id, skipping`);
        continue;
      }

      const role = resolveAppRole(
        userId,
        m.role,
        ws.owner_user_id,
        (m.publicMetadata as Record<string, unknown> | undefined)?.role,
      );

      const { error: mErr } = await supabaseAdmin.from('workspace_members').upsert(
        {
          workspace_id: ws.id,
          user_id: userId,
          role,
          joined_at: new Date(m.createdAt).toISOString(),
        },
        { onConflict: 'workspace_id,user_id' },
      );
      if (mErr) {
        console.error(`  ✗ member upsert failed (${userId}): ${mErr.message}`);
        continue;
      }
      membersUpserted++;
      console.log(`    ✓ ${userId.slice(0, 12)}… → ${role}`);
    }
  }

  console.log(`\n[backfill] DONE`);
  console.log(`  workspaces upserted: ${workspacesUpserted}`);
  console.log(`  memberships upserted: ${membersUpserted}`);
}

main().catch((err) => {
  console.error('[backfill] FAILED:', err);
  process.exit(1);
});
