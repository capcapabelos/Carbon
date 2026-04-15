// app/api/organization/route.ts
/**
 * PATCH /api/organization — rename the active organization.
 *
 * Renames the Clerk org (authoritative source for name + slug) and keeps
 * `workspaces` in sync. Regenerates the slug from the new name using the
 * same logic as the `organization.created` webhook — no trailing Snowflake
 * suffix, same `[a-z0-9-]` charset, collision retry with `-2`, `-3`…
 *
 * Authorization:
 *   Caller MUST be an admin of the active organization. `org:admin` is the
 *   Clerk role; the webhook also maps creators to `owner` in Supabase. We
 *   verify against Clerk's session claims (source of truth at request time).
 *
 * Sync model:
 *   Clerk PATCH succeeds → `organization.updated` webhook fires → our
 *   Supabase `workspaces` row updates. We also write-through here so the
 *   response reflects the final state without racing the webhook.
 */

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import supabaseAdmin from '@/lib/db/client';
import { apiLogger } from '@/lib/logger';
import { updateOrganization } from '@/lib/clerk/backend-api';
import { slugify } from '@/lib/workspace/slug';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_NAME_LENGTH = 80;
const MIN_NAME_LENGTH = 1;

interface PatchBody {
  name?: string;
}

export async function PATCH(req: NextRequest) {
  const { userId, orgId, orgRole } = await auth();

  if (!userId) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }
  if (!orgId) {
    return NextResponse.json({ error: 'no_active_org' }, { status: 400 });
  }

  // Only admins can rename. `org:admin` is the Clerk role string; creators
  // are auto-admin unless demoted, so this also covers "owner" semantically.
  const isAdmin = orgRole === 'org:admin' || orgRole === 'admin';
  if (!isAdmin) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  // ── Parse + validate body ────────────────────────────────────────
  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < MIN_NAME_LENGTH || name.length > MAX_NAME_LENGTH) {
    return NextResponse.json(
      { error: 'invalid_name', message: `Name must be between ${MIN_NAME_LENGTH} and ${MAX_NAME_LENGTH} characters.` },
      { status: 400 },
    );
  }

  // ── Derive clean slug from the new name ──────────────────────────
  const baseSlug = slugify(name);
  if (!baseSlug) {
    return NextResponse.json(
      { error: 'invalid_name', message: 'Name must contain at least one alphanumeric character.' },
      { status: 400 },
    );
  }

  // ── PATCH Clerk with name + slug, retry on slug collision ────────
  let finalSlug: string | null = null;
  let patched: { id: string; name: string; slug: string } | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = attempt === 0 ? baseSlug : `${baseSlug}-${attempt + 1}`;
    try {
      patched = await updateOrganization(orgId, { name, slug: candidate });
      finalSlug = patched.slug;
      break;
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      const msg = (err as { message?: string })?.message ?? String(err);
      const isSlugCollision =
        status === 422 && /slug/i.test(msg) && /(taken|exist|conflict|unique)/i.test(msg);
      if (!isSlugCollision) break; // non-collision error → bail
      // else try next variant
    }
  }

  if (!patched || !finalSlug) {
    const status = (lastError as { status?: number })?.status;
    const msg = (lastError as { message?: string })?.message ?? 'Clerk update failed';
    apiLogger.warn({ orgId, userId, err: msg, status }, '[api/organization] rename failed');
    return NextResponse.json(
      { error: 'update_failed', message: msg },
      { status: status && status >= 400 && status < 600 ? status : 500 },
    );
  }

  // ── Write-through to Supabase so the response is self-consistent ──
  const { error: dbErr } = await supabaseAdmin
    .from('workspaces')
    .update({ name: patched.name, slug: finalSlug })
    .eq('clerk_org_id', orgId);

  if (dbErr) {
    // Clerk already committed — log and proceed. The webhook retry will
    // reconcile on next `organization.updated` delivery.
    apiLogger.warn(
      { orgId, userId, err: dbErr.message },
      '[api/organization] clerk updated but supabase write-through failed — webhook will reconcile',
    );
  }

  apiLogger.info(
    { orgId, userId, name: patched.name, slug: finalSlug },
    '[api/organization] renamed',
  );

  return NextResponse.json({
    id: patched.id,
    name: patched.name,
    slug: finalSlug,
  });
}
