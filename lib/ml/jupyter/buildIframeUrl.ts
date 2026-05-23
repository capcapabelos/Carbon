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
  /** Optional JupyterHub named-server name (= the notebook artifact's
   *  UUID in the Node Foundry-style model). When provided, the
   *  iframe lands on /user-redirect/<serverName>/lab/ — the full Lab
   *  UI scoped to that named server's per-artifact filesystem.
   *  /user-redirect resolves to the spawning user without us needing
   *  to know the Hub username; the named server is spawned on demand
   *  by the platform service before the iframe loads. */
  serverName?: string;
  /** When set alongside `serverName`, lands the iframe on a specific
   *  .ipynb inside the named server (`/lab/tree/<path>`) instead of
   *  the file-browser root. Used by canvas-side "Analyze in Jupyter"
   *  so the seeded `analysis.ipynb` opens directly without the user
   *  having to double-click it in the file browser. Ignored when
   *  `serverName` is not set or when an explicit `next` overrides. */
  ipynbPath?: string;
  /** Escape hatch: an explicit Hub-relative path to land on after auth
   *  (overrides serverName). Defaults to `/hub/spawn`.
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
    (input.serverName
      ? jupyterNamedServerLandingPath(input.serverName, input.ipynbPath)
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
 * Hub path that opens a specific named server's JupyterLab. Uses the
 * `/user-redirect/` shortcut so the frontend never has to know the
 * Hub username (Node sanitises the Clerk user_id into the Hub
 * username; that mapping is owned by clerk_authenticator.py).
 *
 * The `serverName` is the Node notebook UUID — each artifact
 * gets its own JupyterHub named server with a per-artifact dir
 * mounted by pre_spawn_hook (see services/jupyterhub/jupyterhub_config.py).
 *
 * encodeURIComponent is paranoid here — UUIDs are URL-safe by shape —
 * but it's defense in depth in case the caller ever passes something
 * unexpected.
 */
export function jupyterNamedServerLandingPath(
  serverName: string,
  ipynbPath?: string,
): string {
  const cleaned = serverName.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleaned) return jupyterDefaultLandingPath();
  const base = `/user-redirect/${encodeURIComponent(cleaned)}/lab/`;
  if (!ipynbPath) return base;

  // /lab/tree/<path> opens that .ipynb directly. We strip any leading
  // slashes and `..` segments (defense in depth — the helper already
  // exists, but a future caller might forget) then encode each segment
  // while preserving the slashes between them, the same way
  // `appendCellToNotebook` does for the contents API.
  const cleanedPath = ipynbPath
    .split('/')
    .filter((s) => s.length > 0 && s !== '..')
    .map(encodeURIComponent)
    .join('/');
  if (!cleanedPath) return base;
  return `${base}tree/${cleanedPath}`;
}
