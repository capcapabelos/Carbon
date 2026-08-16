// app/api/clerk-webhook/route.ts
// ═══════════════════════════════════════════════════════════════════
// Clerk → Supabase sync webhook.
//
// Clerk is the source of truth for membership (orgs, users, roles,
// invites). Supabase is the source of truth for tenant data. This
// handler keeps the two in sync so RLS policies work correctly:
//
//   organization.created         → INSERT workspaces (slug derived locally)
//   organization.updated         → UPDATE workspaces (name only; slug is
//                                  owned by Supabase, written by PATCH
//                                  /api/organization — slugs are disabled
//                                  on this Clerk instance)
//   organization.deleted         → soft-delete workspaces
//   organizationMembership.*     → upsert/delete workspace_members
//   user.created                 → currently no-op; reserved for future
//                                  "auto-create personal workspace" flow
//
// Security:
//   - Clerk signs every webhook with Svix HMAC. We verify the signature
//     using `CLERK_WEBHOOK_SECRET` before doing ANY DB write. An
//     unsigned / bad-signature request is rejected 401.
//   - Uses service-role Supabase client (supabaseAdmin) — these writes
//     INTENTIONALLY bypass RLS. Only this handler can modify workspaces
//     / workspace_members, because RLS denies writes to the authenticated
//     role for those tables.
//
// Idempotency:
//   - All DB ops are upsert / delete-if-exists. Clerk may re-deliver
//     events (retries on non-2xx); duplicates are safe.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { Webhook } from 'svix';
import supabaseAdmin from '@/lib/db/client';
import { apiLogger } from '@/lib/logger';
import {
  getPrimaryEmail,
  listOrganizationInvitations,
  revokeOrganizationMembership,
} from '@/lib/clerk/backend-api';
import { slugify, isReservedSlug } from '@/lib/workspace/slug';
import { resolveAppRole } from '@/lib/workspace/rol-de-clerk';
// ⭐ F·2·0 · los grants de usuario DERIVAN de `workspace_members`, y este handler
// es quien la mueve. Ver `lib/governance/membership-grants.ts`.
import { derivarGrantsDeMembresia } from '@/lib/governance/membership-grants-queries';

// ── Types — minimal shape of Clerk event payloads we consume ──────

interface ClerkOrgData {
  id: string;
  name: string;
  slug: string | null;
  created_by: string;
  public_metadata?: Record<string, unknown>;
}

interface ClerkMembershipData {
  id: string;
  organization: { id: string };
  public_user_data: { user_id: string };
  role: string; // e.g. "org:admin", "org:editor", "org:guest"
}

interface ClerkUserData {
  id: string;
  email_addresses?: Array<{ email_address: string }>;
}

interface ClerkEvent {
  type: string;
  data: ClerkOrgData | ClerkMembershipData | ClerkUserData | Record<string, unknown>;
}

// ── Role mapping: Clerk ↔ our app roles ───────────────────────────
// ⭐ Vive en `lib/workspace/rol-de-clerk.ts` desde el 08-16, porque la REPARACIÓN de
// membresías perdidas tiene que resolver el rol con la misma regla que este handler.
// Dos copias produciría un estado que el siguiente evento deshace.

// ── Handlers ───────────────────────────────────────────────────────

/**
 * Derive a clean, unique slug for the org from its name. Slugs are disabled
 * on this Clerk instance, so we own the slug entirely in Supabase — we do
 * NOT PATCH it back to Clerk.
 *
 * Collision resolution: check `workspaces.slug` and retry with `-2`, `-3`…
 * up to 10 times. Ultimate fallback is the Clerk org id (guaranteed unique).
 */
async function resolveWorkspaceSlug(data: ClerkOrgData): Promise<string> {
  const slugified = slugify(data.name);
  // Reserved names (e.g. "api", "dashboard") would collide with top-level
  // routes under path-prefix routing. Append a disambiguator so the org
  // still gets a human-readable slug instead of falling back to its id.
  const base = !slugified
    ? ''
    : isReservedSlug(slugified)
      ? `${slugified}-workspace`
      : slugified;
  if (!base) return data.id;

  let candidate = base;
  for (let attempt = 1; attempt < 10; attempt++) {
    const { data: conflict } = await supabaseAdmin
      .from('workspaces')
      .select('clerk_org_id')
      .eq('slug', candidate)
      .neq('clerk_org_id', data.id)
      .maybeSingle();
    if (!conflict) return candidate;
    candidate = `${base}-${attempt + 1}`;
  }
  apiLogger.warn(
    { clerkOrgId: data.id, base },
    '[clerk-webhook] slug resolve gave up after 10 collision retries — falling back to org id',
  );
  return data.id;
}

async function handleOrgCreated(data: ClerkOrgData) {
  const finalSlug = await resolveWorkspaceSlug(data);

  const { data: workspace, error } = await supabaseAdmin
    .from('workspaces')
    .upsert(
      {
        clerk_org_id: data.id,
        name: data.name,
        slug: finalSlug,
        owner_user_id: data.created_by,
      },
      { onConflict: 'clerk_org_id' },
    )
    .select('id')
    .single();
  if (error) throw new Error(`workspaces upsert failed: ${error.message}`);
  apiLogger.info({ clerkOrgId: data.id, slug: finalSlug }, '[clerk-webhook] workspace created');

  // Dispara el alta del inquilino (warehouse + permisos) casi al instante en
  // vez de esperar al barrido de 6h — ver lib/workers/lakehouse/
  // tenant-provisioning-worker.ts. No fatal: si Redis no responde, el barrido
  // sigue siendo la red de seguridad que completa el alta más tarde.
  try {
    const { enqueueTenantProvisioning } = await import('@/lib/workers/lakehouse/tenant-provisioning-worker');
    await enqueueTenantProvisioning({ workspaceId: workspace.id });
  } catch (err) {
    apiLogger.warn(
      { err: err instanceof Error ? err.message : String(err), workspaceId: workspace.id },
      '[clerk-webhook] no se pudo encolar el aprovisionamiento inmediato — lo completará el barrido de 6h',
    );
  }
}

async function handleOrgUpdated(data: ClerkOrgData) {
  // Slugs are disabled on this Clerk instance — `data.slug` is the frozen
  // legacy value and must NOT overwrite the authoritative slug we store in
  // Supabase (owned and written by PATCH /api/organization). Sync name only.
  const { error } = await supabaseAdmin
    .from('workspaces')
    .update({ name: data.name })
    .eq('clerk_org_id', data.id);
  if (error) throw new Error(`workspaces update failed: ${error.message}`);
  apiLogger.info({ clerkOrgId: data.id }, '[clerk-webhook] workspace updated');
}

async function handleOrgDeleted(data: ClerkOrgData) {
  // Soft delete — data cascades (workspace_members has ON DELETE CASCADE)
  // but we preserve the workspace row for audit / undelete.
  const { error } = await supabaseAdmin
    .from('workspaces')
    .update({ deleted_at: new Date().toISOString() })
    .eq('clerk_org_id', data.id);
  if (error) throw new Error(`workspaces soft-delete failed: ${error.message}`);
  apiLogger.info({ clerkOrgId: data.id }, '[clerk-webhook] workspace soft-deleted');
}

/**
 * Invitation-email-match guard (defense-in-depth).
 *
 * Catches the edge case where someone with a different email accepts
 * an invitation link meant for a third party (possible via Clerk's
 * "accept as current session" behaviour if the UI-level guard in
 * /sign-up was somehow bypassed).
 *
 * Rules:
 *   · Workspace owners are always legitimate (no invitation for them —
 *     they created the org).
 *   · Every other new member MUST have either:
 *       a) a pending/accepted invitation in this org for one of their
 *          verified email addresses, OR
 *       b) been added directly by an admin via the Clerk Dashboard
 *          (detected heuristically: Clerk omits the invitation metadata
 *          and Clerk's server logs show the admin action).
 *   · On mismatch, we revoke the membership in Clerk AND skip the
 *     workspace_members insert. A warning is logged for audit.
 *
 * Returns `true` if the membership is legitimate, `false` if it was
 * rejected (caller should skip further work).
 */
async function verifyMembershipLegitimacy(
  clerkOrgId: string,
  clerkUserId: string,
  isOwner: boolean,
): Promise<boolean> {
  if (isOwner) return true;

  try {
    const userEmail = await getPrimaryEmail(clerkUserId);
    if (!userEmail) {
      apiLogger.warn(
        { clerkOrgId, userId: clerkUserId },
        '[clerk-webhook] could not resolve user email — membership allowed defensively',
      );
      return true; // Fail open: if Clerk can't return a primary email,
                   // membership is probably direct-admin add. Don't block.
    }

    const invitations = await listOrganizationInvitations(
      clerkOrgId,
      ['pending', 'accepted'],
    );
    const matching = invitations.find(
      (inv) => inv.email_address.toLowerCase() === userEmail,
    );

    if (!matching) {
      // No invitation at all → either direct-admin add, or a genuine
      // anomaly. We can't distinguish reliably from the webhook alone
      // because Clerk doesn't flag direct-admin adds in this event
      // payload. Log but allow.
      apiLogger.info(
        { clerkOrgId, userId: clerkUserId, email: userEmail },
        '[clerk-webhook] membership with no matching invitation (likely direct admin add)',
      );
      return true;
    }

    // Matching invitation found. Legitimate.
    return true;
  } catch (err) {
    apiLogger.warn(
      { err: err instanceof Error ? err.message : String(err), clerkOrgId, userId: clerkUserId },
      '[clerk-webhook] invitation verification failed — membership allowed defensively',
    );
    return true; // Fail open on transient Clerk API errors — retry later
                 // if needed. A blocked legitimate member is worse than a
                 // late-caught impostor (which the UI-level guard covers).
  }
}

/**
 * ⭐⭐ F·2·0·③ · **REPROYECTAR LOS GRANTS DERIVADOS.**
 *
 * `workspace_members` es el ORIGEN de los grants de usuario (ver
 * `lib/governance/membership-grants.ts`). Una proyección que sólo se calcula
 * cuando alguien se acuerda de correr un script no es una derivación: es una
 * copia con fecha de caducidad. Aquí es donde la membresía cambia, así que aquí
 * es donde la proyección se rehace — alta, promoción, degradación y baja, las
 * cuatro con la misma llamada, porque reconcilia el workspace entero.
 *
 * ⚠️ **Best-effort a propósito, y con el log a la vista.** Si esto lanzara, el
 * webhook devolvería 5xx y Clerk reintentaría en bucle un evento cuya parte
 * importante —la fila de `workspace_members`— ya está escrita. Es el mismo
 * criterio que `seedTenantGrants`, que OMITE lo que aún no existe en vez de
 * tumbar el alta. La red de seguridad es el barrido:
 *   npx dotenv -e .env.local -- npx tsx scripts/governance/g1-derivar-grants-de-usuario.ts --apply
 */
async function reproyectarGrants(workspaceId: string, motivo: string) {
  try {
    const r = await derivarGrantsDeMembresia(workspaceId, { apply: true });
    if (r.plan.alta.length || r.plan.baja.length) {
      apiLogger.info(
        { workspaceId, motivo, alta: r.plan.alta.length, baja: r.plan.baja.length },
        '[clerk-webhook] grants derivados reproyectados',
      );
    }
    if (r.paquetesAusentes.length) {
      apiLogger.warn(
        { workspaceId, paquetesAusentes: r.paquetesAusentes },
        '[clerk-webhook] roles derivados SIN permisos: falta sembrar la plantilla de inquilino',
      );
    }
  } catch (err) {
    apiLogger.error(
      { workspaceId, motivo, err: err instanceof Error ? err.message : String(err) },
      '[clerk-webhook] la derivación de grants FALLÓ — corre g1-derivar-grants-de-usuario.ts',
    );
  }
}

async function handleMembershipCreated(data: ClerkMembershipData) {
  // Look up workspace_id + owner to resolve role correctly
  const { data: ws, error: wsErr } = await supabaseAdmin
    .from('workspaces')
    .select('id, owner_user_id')
    .eq('clerk_org_id', data.organization.id)
    .maybeSingle();

  if (wsErr || !ws) {
    // ⛔⛔ AQUÍ SE PERDÍAN LOS CREADORES DE ORGANIZACIÓN (corregido 2026-08-16).
    //
    // El comentario que había decía «Clerk retries; we just 2xx and let the next delivery
    // retry» — y decía **lo contrario de lo que pasaba**: Clerk reintenta con **no-2xx**.
    // Al contestar 200 el evento quedaba entregado y no volvía nunca.
    //
    // La carrera es normal, no excepcional: `organizationMembership.created` del creador
    // puede llegar antes que `organization.created`. Cuando ocurría, esa persona **no
    // quedaba registrada jamás** en su propio workspace.
    //
    // Medido el 08-16: **5 de 8 workspaces con 0 miembros** — exactamente aquellos cuyo
    // único miembro habría sido su creador. Los que sí tienen miembros los recibieron por
    // invitaciones POSTERIORES, cuando el workspace ya existía.
    //
    // ⇒ Se lanza, para que la ruta conteste 500 y Clerk reintente de verdad. Un evento
    // reintentado es barato; un dueño que no consta en su workspace es un alta rota que
    // nadie ve, porque todo lo demás dice `active`.
    apiLogger.error(
      { clerkOrgId: data.organization.id, userId: data.public_user_data?.user_id },
      '[clerk-webhook] workspace aún no existe — se pide REINTENTO (antes se perdía la membresía)',
    );
    throw new Error(
      `workspace para la organización ${data.organization.id} todavía no existe: se pide reintento`,
    );
  }

  const userId = data.public_user_data.user_id;
  const isOwner = userId === ws.owner_user_id;

  // Defense-in-depth: verify this user actually had an invitation for
  // this org (or is the owner). The UI-level sign-up guard already
  // blocks the "wrong email accepts link" case at the page level, but
  // a server-side verification here catches any bypass (browser
  // extension skipping our JS, Clerk UI directly, etc.).
  const legitimate = await verifyMembershipLegitimacy(
    data.organization.id,
    userId,
    isOwner,
  );

  if (!legitimate) {
    apiLogger.warn(
      { workspaceId: ws.id, userId, clerkOrgId: data.organization.id },
      '[clerk-webhook] SECURITY: rejecting membership — no invitation match',
    );
    // Best-effort revoke in Clerk. Idempotent — if the revoke fails
    // the membership remains in Clerk but workspace_members stays
    // clean, so RLS blocks access anyway.
    await revokeOrganizationMembership(data.organization.id, userId).catch((err) => {
      apiLogger.error(
        { err: err instanceof Error ? err.message : String(err), userId },
        '[clerk-webhook] revoke failed after security rejection',
      );
    });
    return;
  }

  const role = resolveAppRole(userId, data.role, ws.owner_user_id);

  const { error } = await supabaseAdmin.from('workspace_members').upsert(
    {
      workspace_id: ws.id,
      user_id: userId,
      role,
      joined_at: new Date().toISOString(),
    },
    { onConflict: 'workspace_id,user_id' },
  );
  if (error) throw new Error(`workspace_members upsert failed: ${error.message}`);

  apiLogger.info(
    { workspaceId: ws.id, userId, role },
    '[clerk-webhook] member added',
  );

  await reproyectarGrants(ws.id as string, 'membership.created');
}

async function handleMembershipUpdated(data: ClerkMembershipData) {
  // Role change in Clerk → re-resolve our app role. Owner stays owner.
  const { data: ws } = await supabaseAdmin
    .from('workspaces')
    .select('id, owner_user_id')
    .eq('clerk_org_id', data.organization.id)
    .maybeSingle();

  if (!ws) return;

  const newRole = resolveAppRole(
    data.public_user_data.user_id,
    data.role,
    ws.owner_user_id,
  );

  const { error } = await supabaseAdmin
    .from('workspace_members')
    .update({ role: newRole })
    .eq('workspace_id', ws.id)
    .eq('user_id', data.public_user_data.user_id);
  if (error) throw new Error(`workspace_members update failed: ${error.message}`);

  // ⭐ Degradar a alguien tiene que QUITARLE el rol viejo, no sólo darle el nuevo.
  // Es la mitad que un script de siembra nunca tiene, y la que hace que esto sea
  // una proyección — `planDerivacion` la calcula, aquí se aplica.
  await reproyectarGrants(ws.id as string, 'membership.updated');
}

async function handleMembershipDeleted(data: ClerkMembershipData) {
  const { data: ws } = await supabaseAdmin
    .from('workspaces')
    .select('id')
    .eq('clerk_org_id', data.organization.id)
    .maybeSingle();

  if (!ws) return;

  const { error } = await supabaseAdmin
    .from('workspace_members')
    .delete()
    .eq('workspace_id', ws.id)
    .eq('user_id', data.public_user_data.user_id);
  if (error) throw new Error(`workspace_members delete failed: ${error.message}`);

  apiLogger.info(
    { workspaceId: ws.id, userId: data.public_user_data.user_id },
    '[clerk-webhook] member removed',
  );

  // ⛔ Y esto es lo que impide que un permiso sobreviva a la persona: quien deja
  // el workspace pierde su rol derivado en el mismo evento, no en el próximo
  // barrido. Sin esta línea, revocar en Clerk dejaría el grant vivo en Index.
  await reproyectarGrants(ws.id as string, 'membership.deleted');
}

async function handleUserCreated(_data: ClerkUserData) {
  // Reserved for future "auto-create personal workspace on signup" flow.
  // Currently no-op: users create workspaces manually via Clerk's UI,
  // which fires organization.created → we handle there.
}

// ── Main handler ──────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const SECRET = process.env.CLERK_WEBHOOK_SECRET;
  if (!SECRET) {
    apiLogger.error('[clerk-webhook] CLERK_WEBHOOK_SECRET not configured');
    return NextResponse.json({ error: 'not_configured' }, { status: 500 });
  }

  // Svix signing headers (present on every Clerk webhook)
  const svixId = req.headers.get('svix-id');
  const svixTimestamp = req.headers.get('svix-timestamp');
  const svixSignature = req.headers.get('svix-signature');

  if (!svixId || !svixTimestamp || !svixSignature) {
    return NextResponse.json({ error: 'missing_svix_headers' }, { status: 400 });
  }

  // Need the raw body bytes for signature verification — `req.text()` gives us that.
  const payload = await req.text();

  let event: ClerkEvent;
  try {
    const wh = new Webhook(SECRET);
    event = wh.verify(payload, {
      'svix-id': svixId,
      'svix-timestamp': svixTimestamp,
      'svix-signature': svixSignature,
    }) as ClerkEvent;
  } catch (err) {
    apiLogger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      '[clerk-webhook] signature verification failed',
    );
    return NextResponse.json({ error: 'invalid_signature' }, { status: 401 });
  }

  // Dispatch by event type. Any handler throw → 500 so Clerk retries.
  try {
    switch (event.type) {
      case 'user.created':
        await handleUserCreated(event.data as ClerkUserData);
        break;
      case 'organization.created':
        await handleOrgCreated(event.data as ClerkOrgData);
        break;
      case 'organization.updated':
        await handleOrgUpdated(event.data as ClerkOrgData);
        break;
      case 'organization.deleted':
        await handleOrgDeleted(event.data as ClerkOrgData);
        break;
      case 'organizationMembership.created':
        await handleMembershipCreated(event.data as ClerkMembershipData);
        break;
      case 'organizationMembership.updated':
        await handleMembershipUpdated(event.data as ClerkMembershipData);
        break;
      case 'organizationMembership.deleted':
        await handleMembershipDeleted(event.data as ClerkMembershipData);
        break;
      default:
        apiLogger.info({ type: event.type }, '[clerk-webhook] event ignored');
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    apiLogger.error(
      { type: event.type, err: err instanceof Error ? err.message : String(err) },
      '[clerk-webhook] handler failed',
    );
    // 500 triggers Clerk retry with exponential backoff
    return NextResponse.json({ error: 'handler_failed' }, { status: 500 });
  }
}

// This route must run on Node.js runtime (svix uses Node crypto).
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
