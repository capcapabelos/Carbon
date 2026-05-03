// lib/ml/jupyter/buildIframeUrl.ts
//
// Pure helpers used by the JupyterTab to build the iframe `src` URL.
//
// The Hub's ClerkAuthenticator (services/jupyterhub/clerk_authenticator.py)
// extracts the JWT from `?token=` query param, validates against Clerk's
// JWKS, looks up workspace + role in Supabase, and rejects roles outside
// the write tier (owner / admin / editor). The frontend just has to
// fetch a Clerk token and append it to the Hub URL.

export type JupyterCapableRole = 'owner' | 'admin' | 'editor';
export type JupyterReadOnlyRole = 'viewer' | 'guest';
export type JupyterRole = JupyterCapableRole | JupyterReadOnlyRole;

const KERNEL_CAPABLE_ROLES: ReadonlySet<JupyterCapableRole> = new Set([
  'owner', 'admin', 'editor',
]);

/**
 * Whether a role can spawn its own JupyterLab kernel. Read-only roles
 * (viewer / guest) get the static notebook viewer instead — no kernel,
 * no compute cost.
 */
export function canSpawnJupyterKernel(role: string): role is JupyterCapableRole {
  return KERNEL_CAPABLE_ROLES.has(role as JupyterCapableRole);
}


export interface BuildJupyterIframeUrlInput {
  /** Public URL of the deployed JupyterHub (e.g. `https://node-production-c2a0.up.railway.app`).
   *  Comes from the `JUPYTERHUB_PUBLIC_URL` env exposed to the frontend. */
  hubUrl: string;
  /** Clerk session JWT obtained via `await session.getToken()`. */
  clerkToken: string;
  /** Optional Hub path the user should land on after auth.
   *  Defaults to `/hub/spawn` which triggers single-user server spawn
   *  and then auto-redirects to `/user/<username>/lab`. Idempotent if
   *  the server is already running.
   *
   *  DO NOT pass bare `/lab` — that's a path on the user's spawned
   *  server (`/user/<username>/lab`), not on the Hub. Passing `/lab`
   *  to /hub/login resolves to `/hub/lab` which 404s. */
  next?: string;
}


/**
 * Compose `${hubUrl}/hub/login?token=<jwt>&next=<encoded>`.
 *
 * The Hub's `auto_login = True` means hitting any URL with a valid
 * `?token=` triggers `ClerkAuthenticator.authenticate` — the user is
 * routed to /lab without ever seeing a login form.
 *
 * Throws on missing / malformed inputs so the caller never silently
 * builds a broken URL.
 */
export function buildJupyterIframeUrl(input: BuildJupyterIframeUrlInput): string {
  const hubUrl = input.hubUrl?.trim();
  if (!hubUrl) {
    throw new Error('buildJupyterIframeUrl: hubUrl is required');
  }
  if (!/^https?:\/\//i.test(hubUrl)) {
    throw new Error(
      `buildJupyterIframeUrl: hubUrl must include protocol (got '${hubUrl}')`,
    );
  }
  const token = input.clerkToken?.trim();
  if (!token) {
    throw new Error('buildJupyterIframeUrl: clerkToken is required');
  }

  const base = hubUrl.replace(/\/+$/, '');
  const next = input.next ?? jupyterDefaultLandingPath();

  const params = new URLSearchParams();
  params.set('token', token);
  params.set('next', next);

  return `${base}/hub/login?${params.toString()}`;
}


/**
 * Hub path that triggers spawn + lands on JupyterLab. Idempotent —
 * works whether the single-user server is already running or needs
 * to be spawned fresh.
 */
export function jupyterDefaultLandingPath(): string {
  return '/hub/spawn';
}
