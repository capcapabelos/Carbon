// lib/notebooks/jupyterContents.ts
//
// Server-side bridge between Next and the JupyterHub deployment.
//
// Phase 3 model — "Foundry-style" named servers:
// each notebook artifact is one JupyterHub *named server*. The
// server name in the URL is the notebook UUID, and the spawner
// mounts a per-artifact directory at /workspace/<ws>/<uuid>/ (see
// services/jupyterhub/jupyterhub_config.py:pre_spawn_hook). Two
// HTTP surfaces are involved:
//
//   • Hub API at /hub/api/*           — control plane (login, spawn, stop)
//   • Single-user proxy /user/<u>/<server-name>/* — file IO inside the
//                                         named server (not used yet;
//                                         will be in 2.2 reconciliation)
//
// All Hub-API requests authenticate with `JUPYTERHUB_PLATFORM_TOKEN`
// issued to the `storely-platform` service in the Hub config. /hub/login
// uses the user's own Clerk JWT — that's the only call where we need
// per-user auth, because it triggers the authenticator and persists
// auth_state for the spawn that follows.

import {
  HubAuthError,
  HubError,
  HubNotFoundError,
  HubServerSpawnError,
  HubUnreachableError,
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
      'authenticate against the Hub. Generate a token (openssl rand -hex 32) ' +
      'and set it on both the Hub deployment AND the Next deployment.',
    );
  }
  return token;
}

// ─────────────────────────────────────────────────────────────────
// Username — same sanitization as clerk_authenticator.py
// ─────────────────────────────────────────────────────────────────

/** Mirror of services/jupyterhub/clerk_authenticator.py:clerk_id_to_username. */
export function clerkIdToHubUsername(clerkUserId: string): string {
  return clerkUserId.toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

// ─────────────────────────────────────────────────────────────────
// HTTP helpers
// ─────────────────────────────────────────────────────────────────

interface HubFetchOpts {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: Record<string, unknown>;
  /** Aborts the underlying request after this many ms (defaults to 30s). */
  timeoutMs?: number;
  /** Skip the platform Authorization header — used by /hub/login which
   *  authenticates with the user's own JWT in the query string. */
  skipServiceAuth?: boolean;
}

async function hubFetch(path: string, opts: HubFetchOpts = {}): Promise<Response> {
  const base = getHubBaseUrl();
  const method = opts.method ?? 'GET';
  const url = `${base}${path}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 30_000);

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (!opts.skipServiceAuth) {
    headers.Authorization = `token ${getServiceToken()}`;
  }
  if (opts.body) {
    headers['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
      redirect: 'manual',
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

  // 401/403 on PLATFORM-authed calls = service-token problem.
  // /hub/login (skipServiceAuth) maps these to its own error path.
  if (!opts.skipServiceAuth && (res.status === 401 || res.status === 403)) {
    throw new HubAuthError(
      `Hub rejected the platform service token (${res.status}). ` +
      'Check JUPYTERHUB_PLATFORM_TOKEN matches on both sides and that ' +
      "the storely-platform service has scopes admin:users + servers + " +
      'access:servers.',
    );
  }
  return res;
}

// ─────────────────────────────────────────────────────────────────
// Login flow — populates auth_state (workspace_id/role/token) so
// pre_spawn_hook works. Without this, spawn returns 500 with
// "auth_state missing — ClerkAuthenticator misconfigured?".
// ─────────────────────────────────────────────────────────────────

async function populateUserAuthState(clerkToken: string): Promise<void> {
  const url = `/hub/login?token=${encodeURIComponent(clerkToken)}`;
  const res = await hubFetch(url, { skipServiceAuth: true });

  // 302 redirect = login succeeded, auth_state saved.
  // 200 also acceptable.
  if (res.status === 302 || res.status === 200) return;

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

// ─────────────────────────────────────────────────────────────────
// User lookups
// ─────────────────────────────────────────────────────────────────

interface HubServerInfo {
  ready?: boolean;
  pending?: string | null;
}

interface HubUserInfo {
  name: string;
  servers?: Record<string, HubServerInfo>;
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

// ─────────────────────────────────────────────────────────────────
// Named-server lifecycle
// ─────────────────────────────────────────────────────────────────

function namedServerPath(username: string, serverName: string): string {
  return (
    `/hub/api/users/${encodeURIComponent(username)}` +
    `/servers/${encodeURIComponent(serverName)}`
  );
}

async function spawnNamedServer(
  username: string,
  serverName: string,
): Promise<void> {
  const res = await hubFetch(namedServerPath(username, serverName), {
    method: 'POST',
    timeoutMs: 60_000,
  });

  // 201 = ready. 202 = pending — poll. 400 = already running (idempotent OK).
  if (res.status === 400 || res.status === 201) return;
  if (res.status === 202) {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1000));
      const info = await getHubUser(username);
      const server = info?.servers?.[serverName];
      if (server?.ready) return;
      if (server && server.pending == null && !server.ready) {
        throw new HubServerSpawnError(
          `Spawn for ${username}/${serverName} ended without becoming ready`,
        );
      }
    }
    throw new HubServerSpawnError(
      `Spawn for ${username}/${serverName} did not become ready within 60s`,
    );
  }

  throw new HubServerSpawnError(
    `Hub spawn for ${username}/${serverName} returned ${res.status}: ${await res
      .text()
      .catch(() => '')}`,
  );
}

/** Make sure the user's named server is up. Idempotent.
 *
 *  Caller must have populated auth_state via populateUserAuthState first
 *  (pre_spawn_hook depends on it). */
async function ensureNamedServerRunning(
  username: string,
  serverName: string,
): Promise<void> {
  const info = await getHubUser(username);
  const ready = info?.servers?.[serverName] ?? null;
  if (ready?.ready) return;
  await spawnNamedServer(username, serverName);
}

// ─────────────────────────────────────────────────────────────────
// Public API — what /api/notebooks calls
// ─────────────────────────────────────────────────────────────────

export interface ProvisionNotebookServerInput {
  /** Clerk user_id of the creator (server-resolved from the JWT). */
  clerkUserId: string;
  /** The creator's Clerk session JWT — fed to /hub/login server-side
   *  to populate auth_state before spawn. */
  clerkUserToken: string;
  /** Notebook artifact UUID — used directly as the JupyterHub
   *  named-server name and as the per-artifact dir under
   *  /workspace/<ws>/<id>/ on the Hub side. */
  notebookId: string;
}

/**
 * Create + spawn the JupyterHub named server backing a notebook artifact.
 *
 * Sequence:
 *   1. /hub/login with the user's JWT — creates the user record (if needed)
 *      AND saves auth_state. pre_spawn_hook reads workspace_id from there.
 *   2. POST /hub/api/users/<u>/servers/<notebookId> — the Hub spawns a
 *      jupyter-server with notebook_dir = /workspace/<ws>/<notebookId>/.
 *
 * Files inside the named server are created by the user inside JupyterLab —
 * we deliberately do NOT pre-populate an Untitled.ipynb. Each artifact
 * starts as an empty workspace.
 *
 * Throws HubError on any failure — POST /api/notebooks uses this to
 * roll the DB rows back so the home grid never lists an artifact whose
 * Hub server failed to spawn.
 */
export async function provisionNotebookServer(
  input: ProvisionNotebookServerInput,
): Promise<void> {
  if (!input.clerkUserToken) {
    throw new HubError(
      'HUB_USER_TOKEN_MISSING',
      'provisionNotebookServer requires the user Clerk JWT to populate ' +
      "the Hub's auth_state before spawn. Pass auth().getToken() from the " +
      'API route.',
    );
  }
  if (!input.notebookId) {
    throw new HubError(
      'HUB_USER_LOOKUP_FAILED',
      'provisionNotebookServer requires a notebookId (= named-server name).',
    );
  }

  const hubUsername = clerkIdToHubUsername(input.clerkUserId);

  // 1. User record + auth_state.
  await populateUserAuthState(input.clerkUserToken);

  // 2. Spawn the per-artifact named server (pre_spawn_hook mounts the
  //    per-artifact dir based on spawner.name = input.notebookId).
  await ensureNamedServerRunning(hubUsername, input.notebookId);
}

export interface DeleteNotebookWorkspaceDirInput {
  workspaceId: string;
  notebookId: string;
}

/**
 * Remove the per-artifact filesystem directory after the named
 * server has been stopped. Calls the storely-platform managed
 * service running inside the Hub container at
 * `/services/storely-platform/workspace/<ws>/<notebookId>`. The
 * service path-validates both segments, resolves the target, and
 * `rmtree`s only if it lives under `/workspace/`.
 *
 * Best-effort: 404 from the service means the dir was already
 * absent (idempotent). Network/auth failures bubble up as
 * `HubError` so the caller (hard-delete) can decide whether to
 * surface or log.
 */
export async function deleteNotebookWorkspaceDir(
  input: DeleteNotebookWorkspaceDirInput,
): Promise<void> {
  if (!input.workspaceId || !input.notebookId) {
    throw new HubError(
      'HUB_FS_DELETE_FAILED',
      'deleteNotebookWorkspaceDir requires workspaceId AND notebookId.',
    );
  }
  const path = (
    `/services/storely-platform/workspace/${encodeURIComponent(input.workspaceId)}` +
    `/${encodeURIComponent(input.notebookId)}`
  );
  const res = await hubFetch(path, { method: 'DELETE', timeoutMs: 30_000 });

  if (res.status === 204 || res.ok) return;
  // 404 from the FS service shouldn't happen because it returns 204
  // when the dir is already gone; but if the Hub itself can't route
  // (service down / no scope) we get 404 from the Hub. Surface that
  // explicitly so the caller can log.
  throw new HubError(
    'HUB_FS_DELETE_FAILED',
    `DELETE workspace dir for ${input.notebookId} returned ${res.status}: ${await res
      .text()
      .catch(() => '')}`,
  );
}

export interface StopNotebookServerInput {
  clerkUserId: string;
  notebookId: string;
}

/**
 * Stop and remove the JupyterHub named server backing a notebook
 * artifact. Used by hard-delete to release memory and clean up the
 * Hub's user record.
 *
 * Best-effort: if the user-server isn't even registered (404) or the
 * Hub is unreachable, the caller logs and continues — reconciliation
 * sweeps stragglers. Cleaning the per-artifact directory on disk is
 * a separate call (`deleteNotebookWorkspaceDir`) routed through the
 * storely-platform managed service.
 */
export async function stopNotebookServer(
  input: StopNotebookServerInput,
): Promise<void> {
  const hubUsername = clerkIdToHubUsername(input.clerkUserId);

  // Use `?remove=true` so the Hub also drops the named-server record
  // after the spawner stops it. Without that the row sits around as
  // a "stopped" entry and the user can't reuse the same notebookId.
  const res = await hubFetch(
    `${namedServerPath(hubUsername, input.notebookId)}?remove=true`,
    { method: 'DELETE', timeoutMs: 30_000 },
  );

  if (res.ok || res.status === 204) return;
  if (res.status === 404) {
    // Already gone or never existed. That's fine for a cleanup path.
    throw new HubNotFoundError(
      `Named server ${hubUsername}/${input.notebookId} not found`,
    );
  }
  throw new HubError(
    'HUB_NAMED_SERVER_DELETE_FAILED',
    `Hub DELETE /servers/${input.notebookId} returned ${res.status}: ${await res
      .text()
      .catch(() => '')}`,
  );
}
