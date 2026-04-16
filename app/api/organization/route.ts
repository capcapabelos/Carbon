// app/api/organization/route.ts
/**
 * PATCH /api/organization — rename the active organization.
 *
 * Renames the Clerk org (authoritative for name) and keeps `workspaces`
 * in sync. This Clerk instance has org slugs disabled, so the slug is
 * generated locally from the new name and persisted only in Supabase —
 * same `[a-z0-9-]` charset, collision retry with `-2`, `-3`… against the
 * `workspaces.slug` column.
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

/**
 * GET /api/organization — return the authoritative name + slug for the
 * active org. Clerk's `organization.slug` is the legacy/disabled value;
 * the slug we actually use (routing, deep-links) lives in Supabase.
 */
export async function GET() {
  const { userId, orgId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }
  if (!orgId) {
    return NextResponse.json({ error: 'no_active_org' }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from('workspaces')
    .select('clerk_org_id, name, slug')
    .eq('clerk_org_id', orgId)
    .maybeSingle();

  if (error) {
    apiLogger.warn({ orgId, userId, err: error.message }, '[api/organization] read failed');
    return NextResponse.json({ error: 'read_failed' }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  return NextResponse.json({ id: data.clerk_org_id, name: data.name, slug: data.slug });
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

  // ── PATCH Clerk with name only ───────────────────────────────────
  // This Clerk instance has org slugs disabled, so the slug field is
  // rejected. We own the slug in `workspaces` and resolve uniqueness there.
  let patched: { id: string; name: string; slug: string };
  try {
    patched = await updateOrganization(orgId, { name });
  } catch (err) {
    const status = (err as { status?: number })?.status;
    const msg = (err as { message?: string })?.message ?? 'Clerk update failed';
    apiLogger.warn({ orgId, userId, err: msg, status }, '[api/organization] rename failed');
    return NextResponse.json(
      { error: 'update_failed', message: msg },
      { status: status && status >= 400 && status < 600 ? status : 500 },
    );
  }

  // ── Resolve a unique slug against Supabase ───────────────────────
  let finalSlug = baseSlug;
  for (let attempt = 1; attempt < 10; attempt++) {
    const { data: conflict } = await supabaseAdmin
      .from('workspaces')
      .select('clerk_org_id')
      .eq('slug', finalSlug)
      .neq('clerk_org_id', orgId)
      .maybeSingle();
    if (!conflict) break;
    finalSlug = `${baseSlug}-${attempt + 1}`;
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
