// lib/notebooks/jupyterContents.ts
//
// Server-side bridge between Next and the JupyterHub deployment for
// materializing notebook artifacts on disk.
//
// Two HTTP surfaces are involved:
//
//   • Hub API at /hub/api/*     — global control plane (spawn / status)
//   • Contents API at /user/<u>/api/contents/* — per-user-server file IO
//
// Both authenticate with the same `JUPYTERHUB_PLATFORM_TOKEN` issued
// to the `storely-platform` service registered in jupyterhub_config.py
// (see scopes there). The token has admin:users + access:servers so
// it can spawn user-servers and write files into the per-workspace
// shared notebook directory (`/workspace/<workspace_id>/`).
//
// Why we go through a user-server rather than writing the file
// directly: only a running jupyter-server can serve the .ipynb back
// over WebSockets to JupyterLab. Writing through the Contents API
// guarantees the file's nbformat is correct AND the server's content
// manager picks it up immediately when the iframe opens it.

import {
  HubAuthError,
  HubBadRequestError,
  HubError,
  HubServerSpawnError,
  HubUnreachableError,
  HubNotFoundError,
} from './jupyterContents.errors';

// ─────────────────────────────────────────────────────────────────
// Config — env-driven
// ─────────────────────────────────────────────────────────────────

/** Public URL of the Hub. Server-side only — uses the same value the
 *  iframe URL is built against. JUPYTERHUB_INTERNAL_URL overrides it
 *  when Hub and Next share a private network (Railway / k8s). */
function getHubBaseUrl(): string {
  const internal = process.env.JUPYTERHUB_INTERNAL_URL?.trim();
  if (internal) return internal.replace(/\/+$/, '');
  const host = process.env.NEXT_PUBLIC_JUPYTER_HOST?.trim();
  if (!host) {
    throw new HubError(
      'HUB_NOT_CONFIGURED',
      'No Jupyter Hub URL configured. Set JUPYTERHUB_INTERNAL_URL or NEXT_PUBLIC_JUPYTER_HOST.',
    );
  }
  // NEXT_PUBLIC_JUPYTER_HOST is just the host (no scheme); add https.
  return /^https?:\/\//i.test(host)
    ? host.replace(/\/+$/, '')
    : `https://${host}`;
}

function getServiceToken(): string {
  const token = process.env.JUPYTERHUB_PLATFORM_TOKEN?.trim();
  if (!token) {
    throw new HubError(
      'HUB_TOKEN_MISSING',
      'JUPYTERHUB_PLATFORM_TOKEN is not set. The Next backend cannot ' +
      'authenticate against the Hub for notebook materialization. ' +
      'Generate a token (openssl rand -hex 32) and set it on both the ' +
      'Hub deployment AND the Next deployment.',
    );
  }
  return token;
}

// ─────────────────────────────────────────────────────────────────
// Username — same sanitization as clerk_authenticator.py
// ─────────────────────────────────────────────────────────────────

/** Mirror of services/jupyterhub/clerk_authenticator.py:clerk_id_to_username.
 *  The Hub creates users keyed on this exact slug, so the Next side has
 *  to build the same string when it talks to the Hub on a user's behalf. */
export function clerkIdToHubUsername(clerkUserId: string): string {
  return clerkUserId.toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

// ─────────────────────────────────────────────────────────────────
// Empty .ipynb template — what the file looks like before any cells
// ─────────────────────────────────────────────────────────────────

interface IpynbTemplate {
  cells: unknown[];
  metadata: {
    kernelspec: { display_name: string; language: string; name: string };
  };
  nbformat: number;
  nbformat_minor: number;
}

function emptyNotebookTemplate(kernelSpec: string): IpynbTemplate {
  // python3 is the only kernel deployed today (services/jupyterhub/Dockerfile)
  // — schema is forward-compatible for ir/julia when those land.
  const display = kernelSpec === 'python3' ? 'Python 3 (ipykernel)' : kernelSpec;
  return {
    cells: [],
    metadata: {
      kernelspec: { display_name: display, language: 'python', name: kernelSpec },
    },
    nbformat: 4,
    nbformat_minor: 5,
  };
}

// ─────────────────────────────────────────────────────────────────
// HTTP wrappers
// ─────────────────────────────────────────────────────────────────

interface HubFetchOpts {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: Record<string, unknown>;
  /** Aborts the underlying request after this many ms (defaults to 30s). */
  timeoutMs?: number;
}

async function hubFetch(path: string, opts: HubFetchOpts = {}): Promise<Response> {
  const base = getHubBaseUrl();
  const token = getServiceToken();
  const method = opts.method ?? 'GET';
  const url = `${base}${path}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 30_000);

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `token ${token}`,
        Accept: 'application/json',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      throw new HubUnreachableError(`Timed out talking to Hub at ${url}`);
    }
    throw new HubUnreachableError(
      `Network error talking to Hub at ${url}: ${(err as Error).message}`,
    );
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401 || res.status === 403) {
    throw new HubAuthError(
      `Hub rejected the platform service token (${res.status}). ` +
      'Check JUPYTERHUB_PLATFORM_TOKEN matches on both sides and that ' +
      "the storely-platform service has scopes admin:users + access:servers.",
    );
  }
  return res;
}

// ─────────────────────────────────────────────────────────────────
// Hub-API: spawn-on-demand
// ─────────────────────────────────────────────────────────────────

interface HubUserInfo {
  name: string;
  servers?: Record<string, { ready?: boolean; pending?: string | null }>;
}

async function getHubUser(username: string): Promise<HubUserInfo | null> {
  const res = await hubFetch(`/hub/api/users/${encodeURIComponent(username)}`);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new HubError(
      'HUB_USER_LOOKUP_FAILED',
      `Hub /users/${username} returned ${res.status}: ${await res.text().catch(() => '')}`,
    );
  }
  return (await res.json()) as HubUserInfo;
}

/** Trigger the Hub authenticator login flow server-to-server with the
 *  user's Clerk JWT. Side effects:
 *
 *    1. Creates the Hub user record if it didn't exist.
 *    2. Calls ClerkAuthenticator.authenticate() — validates the JWT
 *       against the Clerk JWKS, looks up workspace_id+role in Supabase.
 *    3. Persists `auth_state = { workspace_id, role, token, ... }` on
 *       the user. This is what `pre_spawn_hook` reads to mount the
 *       per-workspace notebook dir; without it the spawn raises
 *       "auth_state missing — ClerkAuthenticator misconfigured?".
 *
 *  We don't follow the redirect or store any cookies — we only care
 *  about the side effects above. The Hub redirects 302 → /hub/spawn
 *  on success which is enough signal. */
async function populateUserAuthState(clerkToken: string): Promise<void> {
  const base = getHubBaseUrl();
  const url = `${base}/hub/login?token=${encodeURIComponent(clerkToken)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      throw new HubUnreachableError(`Timed out hitting /hub/login at ${url}`);
    }
    throw new HubUnreachableError(
      `Network error hitting /hub/login: ${(err as Error).message}`,
    );
  } finally {
    clearTimeout(timer);
  }

  // 302 redirect = login succeeded, auth_state saved.
  // 200 also OK (already logged in / redirect short-circuited).
  if (res.status === 302 || res.status === 200) return;

  // 401/403 — authenticator rejected the JWT. Causes:
  //   • Clerk session expired / wrong CLERK_FRONTEND_API on the Hub
  //   • User lacks owner/admin/editor role on this workspace
  //   • JWT was issued by a different Clerk instance than the Hub trusts
  if (res.status === 401 || res.status === 403) {
    throw new HubAuthError(
      `Hub /hub/login rejected the user JWT (${res.status}). The user's ` +
      'Clerk session may be stale, the authenticator may be misconfigured ' +
      '(CLERK_FRONTEND_API on the Hub), or the user lacks the role ' +
      'required to spawn (owner / admin / editor).',
    );
  }

  throw new HubError(
    'HUB_LOGIN_FAILED',
    `Hub /hub/login returned ${res.status}: ${await res.text().catch(() => '')}`,
  );
}


async function spawnUserServer(username: string): Promise<void> {
  const res = await hubFetch(
    `/hub/api/users/${encodeURIComponent(username)}/server`,
    { method: 'POST', timeoutMs: 60_000 },
  );
  // 201 Created = ready. 202 Accepted = spawn in progress (we'll poll).
  // 400 = already running (treat as success — same end state).
  if (res.status === 400) return;
  if (res.status === 201 || res.status === 202) {
    if (res.status === 201) return;
    // Poll up to 60s for the server to become ready.
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1000));
      const info = await getHubUser(username);
      const server = info?.servers?.[''];
      if (server?.ready) return;
      // pending=null + ready=false means spawn failed somewhere
      if (server && server.pending == null && !server.ready) {
        throw new HubServerSpawnError(
          `Spawn for user ${username} ended without becoming ready`,
        );
      }
    }
    throw new HubServerSpawnError(
      `Spawn for user ${username} did not become ready within 60s`,
    );
  }
  throw new HubServerSpawnError(
    `Hub spawn for ${username} returned ${res.status}: ${await res.text().catch(() => '')}`,
  );
}

/** Make sure the user's single-user server is up. Idempotent.
 *
 *  Caller must have already populated auth_state via populateUserAuthState
 *  — pre_spawn_hook depends on it. Otherwise the spawn returns 500 with
 *  "auth_state missing — ClerkAuthenticator misconfigured?". */
export async function ensureUserServerRunning(username: string): Promise<void> {
  const info = await getHubUser(username);
  const ready = info?.servers?.[''] ?? null;
  if (ready?.ready) return;
  await spawnUserServer(username);
}

// ─────────────────────────────────────────────────────────────────
// Contents API — file IO scoped to the user's notebook_dir
// ─────────────────────────────────────────────────────────────────

interface ContentsOpts {
  /** Hub username (clerkIdToHubUsername(clerkUserId)). */
  hubUsername: string;
  /** Path relative to notebook_dir (e.g. 'notebooks/<id>.ipynb'). */
  path: string;
}

async function contentsFetch(
  opts: ContentsOpts,
  init: HubFetchOpts,
): Promise<Response> {
  const path = opts.path.replace(/^\/+/, '');
  const url = `/user/${encodeURIComponent(opts.hubUsername)}/api/contents/${path
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
  return hubFetch(url, init);
}

async function ensureDirectory(opts: { hubUsername: string; dirPath: string }): Promise<void> {
  // Idempotent: if the directory already exists, the PUT is treated as a
  // no-op by Jupyter Server (it returns 200 and leaves contents alone).
  const res = await contentsFetch(
    { hubUsername: opts.hubUsername, path: opts.dirPath },
    { method: 'PUT', body: { type: 'directory' } },
  );
  if (res.ok) return;
  // 409 = path exists with a different type (very unlikely for our
  // canonical "notebooks/" subdir but worth surfacing if so).
  throw new HubError(
    'CONTENTS_DIR_FAILED',
    `Failed to ensure directory ${opts.dirPath} for user ${opts.hubUsername}: ` +
    `${res.status} ${await res.text().catch(() => '')}`,
  );
}

// ─────────────────────────────────────────────────────────────────
// Public API — what /api/notebooks calls
// ─────────────────────────────────────────────────────────────────

export interface MaterializeNotebookInput {
  /** Clerk user_id of the creator (server-resolved from the JWT). */
  clerkUserId: string;
  /** The creator's Clerk session JWT — fed to /hub/login server-side
   *  to populate auth_state before spawn. Required because pre_spawn_hook
   *  reads workspace_id/role/token from auth_state. */
  clerkUserToken: string;
  /** Path relative to the user-server's notebook_dir, e.g.
   *  'notebooks/<id>.ipynb'. The parent directory is created on the
   *  fly if it doesn't exist yet. */
  path: string;
  /** Kernel spec — flows into the .ipynb's metadata.kernelspec. */
  kernelSpec: string;
}

/**
 * Materialize an empty .ipynb file at the given path inside the
 * creator's workspace directory.
 *
 * Sequence:
 *   1. Hit /hub/login server-side with the user's JWT — creates the
 *      Hub user record AND saves auth_state.
 *   2. Spawn the user's server (auth_state is now in DB so
 *      pre_spawn_hook succeeds).
 *   3. Ensure the parent directory exists.
 *   4. PUT the empty .ipynb via the Contents API.
 *
 * Throws HubError on any failure — the caller (POST /api/notebooks)
 * uses this to drive a DB rollback so the workspace never sees a
 * notebook artifact whose .ipynb doesn't exist.
 */
export async function materializeNotebook(
  input: MaterializeNotebookInput,
): Promise<void> {
  if (!input.clerkUserToken) {
    throw new HubError(
      'HUB_USER_TOKEN_MISSING',
      'materializeNotebook requires the user Clerk JWT to populate the ' +
      "Hub's auth_state before spawn. Pass auth().getToken() from the API route.",
    );
  }

  const hubUsername = clerkIdToHubUsername(input.clerkUserId);

  // 1. Login flow side-effects: user record + auth_state.
  await populateUserAuthState(input.clerkUserToken);

  // 2. Cold-spawn if needed (auth_state is in DB now).
  await ensureUserServerRunning(hubUsername);

  // 3. Ensure parent dir.
  const lastSlash = input.path.lastIndexOf('/');
  if (lastSlash > 0) {
    const dir = input.path.slice(0, lastSlash);
    await ensureDirectory({ hubUsername, dirPath: dir });
  }

  // 4. Write the empty .ipynb.
  const res = await contentsFetch(
    { hubUsername, path: input.path },
    {
      method: 'PUT',
      body: {
        type: 'notebook',
        format: 'json',
        content: emptyNotebookTemplate(input.kernelSpec),
      },
    },
  );

  if (res.status === 201 || res.status === 200) return;
  if (res.status === 400) {
    throw new HubBadRequestError(
      `Hub Contents API rejected the .ipynb body: ${await res.text().catch(() => '')}`,
    );
  }
  throw new HubError(
    'CONTENTS_PUT_FAILED',
    `PUT contents for ${input.path} returned ${res.status}: ${await res
      .text()
      .catch(() => '')}`,
  );
}

export interface DeleteNotebookFileInput {
  clerkUserId: string;
  path: string;
}

/**
 * Best-effort delete of a notebook file. Used by hard-delete to keep
 * the FS clean. Failures are reported back so the caller can decide
 * whether to log + continue or surface an error — for our /api use
 * case we log + continue (reconciliation will catch stragglers).
 */
export async function deleteNotebookFile(
  input: DeleteNotebookFileInput,
): Promise<void> {
  const hubUsername = clerkIdToHubUsername(input.clerkUserId);
  // We do NOT spawn for delete — if the server isn't running the file
  // is on disk and any subsequent server start will see the deletion
  // we couldn't perform. That's a reconciliation concern, not a
  // happy-path concern.
  const info = await getHubUser(hubUsername);
  if (!info?.servers?.['']?.ready) {
    throw new HubNotFoundError(
      `User-server for ${hubUsername} is not running; skipping FS delete`,
    );
  }
  const res = await contentsFetch(
    { hubUsername, path: input.path },
    { method: 'DELETE' },
  );
  if (res.status === 204 || res.status === 200) return;
  if (res.status === 404) return; // already gone — fine
  throw new HubError(
    'CONTENTS_DELETE_FAILED',
    `DELETE contents for ${input.path} returned ${res.status}: ${await res
      .text()
      .catch(() => '')}`,
  );
}
