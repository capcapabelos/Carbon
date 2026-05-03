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
  /** Optional notebook path inside the user-server filesystem (e.g.
   *  `notebooks/<id>.ipynb`). When provided, the iframe lands directly
   *  on that notebook in JupyterLab via /user-redirect/lab/tree/<path>,
   *  which JupyterHub resolves to the spawning user without us needing
   *  to know the Hub username. Spawning is still triggered if the
   *  user-server is not yet running. */
  notebookPath?: string;
  /** Escape hatch: an explicit Hub-relative path to land on after auth
   *  (overrides notebookPath). Defaults to `/hub/spawn`.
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
  const next =
    input.next ??
    (input.notebookPath
      ? jupyterNotebookLandingPath(input.notebookPath)
      : jupyterDefaultLandingPath());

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


/**
 * Hub path that opens a specific notebook in JupyterLab. Uses the
 * `/user-redirect/` shortcut so the frontend never has to know the
 * Hub username (which on storelyAI is the workspace_id, but that's
 * an implementation detail of clerk_authenticator.py).
 *
 * Each path segment is encoded with encodeURIComponent so spaces and
 * slashes inside file names survive intact; we then re-join with raw
 * `/` because the path semantics belong to JupyterLab, not the URL.
 */
export function jupyterNotebookLandingPath(notebookPath: string): string {
  const cleaned = notebookPath.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleaned) return jupyterDefaultLandingPath();
  const encoded = cleaned.split('/').map(encodeURIComponent).join('/');
  return `/user-redirect/lab/tree/${encoded}`;
}
