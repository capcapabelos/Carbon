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
// issued to the `node-platform` service in the Hub config. /hub/login
// uses the user's own Clerk JWT — that's the only call where we need
// per-user auth, because it triggers the authenticator and persists
// auth_state for the spawn that follows.

import { randomUUID } from 'node:crypto';

import {
  HubAuthError,
  HubError,
  HubNotFoundError,
  HubServerNotRunningError,
  HubServerSpawnError,
  HubUnreachableError,
} from './jupyterContents.errors';

// ─────────────────────────────────────────────────────────────────
// Canonical nbformat scaffolding
// ─────────────────────────────────────────────────────────────────
//
// Mirrors what JupyterLab emits when you click "+ New notebook → Python 3"
// inside the file browser. Two pieces matter:
//
//   1. `metadata.kernelspec` + `metadata.language_info` — without these,
//      JupyterLab can't tell the file is Python, so syntax highlighting
//      stays off until a kernel is attached (cells render as plain text).
//      Side-panel pushes inherit this metadata from the user-created
//      notebook they append to; our seed creates from scratch and has
//      to set it explicitly.
//
//   2. `cells[].id` — nbformat 4.5 (`nbformat_minor: 5`) REQUIRES a
//      per-cell id. Without it the snippet-bridge can't reference the
//      cell (it positions inserts relative to existing ids), so the
//      seeded cell appears invisible to downstream pushes. JupyterLab
//      tolerates the omission but auto-fixes only on save — until then
//      the cell is "orphan" from collaboration's perspective.

const PY3_KERNELSPEC = {
  display_name: 'Python 3 (ipykernel)',
  language: 'python',
  name: 'python3',
} as const;

const PY3_LANGUAGE_INFO = {
  name: 'python',
  version: '3.11',
  mimetype: 'text/x-python',
  // CodeMirror picks up `codemirror_mode` for highlighting in the
  // editor cell. Without it the editor falls back to "no language" =
  // plain monochrome text, which is what reports back as "no colour".
  codemirror_mode: { name: 'ipython', version: 3 },
  pygments_lexer: 'ipython3',
  nbconvert_exporter: 'python',
  file_extension: '.py',
} as const;

/** Build a single code cell that matches what JupyterLab emits — id,
 *  empty outputs, null execution_count. Exposed so other helpers
 *  (`appendCellToNotebook`) can share the shape rather than each
 *  emitting its own slightly-different version. */
export function buildCanonicalCodeCell(source: string): Record<string, unknown> {
  return {
    cell_type: 'code',
    id: randomUUID(),
    source,
    metadata: {},
    execution_count: null,
    outputs: [],
  };
}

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
      "the node-platform service has scopes admin:users + servers + " +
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
// Server status enum — UX projection of Hub's per-server dict
//
// JupyterHub's /hub/api/users/<u> returns `servers: { [name]: {ready,
// pending} }`. We collapse those raw flags into four states the
// frontend actually needs to render:
//
//   running   ↔  ready=true
//   resuming  ↔  pending='spawn'  (spawn in progress)
//   pausing   ↔  pending='stop'   (stop in progress, e.g. idle culler)
//   paused    ↔  ready=false && pending=null  OR  no entry at all
//
// "missing" (no entry) collapses into `paused` because for the user
// the effect is identical: "click resume to bring the kernel back".
// ─────────────────────────────────────────────────────────────────

export type NamedServerStatus = 'running' | 'paused' | 'resuming' | 'pausing';

export interface NamedServerInfo {
  status: NamedServerStatus;
  /** Raw `pending` value from the Hub when in transition; null otherwise. */
  pending: 'spawn' | 'stop' | null;
}

function deriveServerStatus(server: HubServerInfo | undefined | null): NamedServerInfo {
  if (!server) return { status: 'paused', pending: null };
  if (server.pending === 'spawn') return { status: 'resuming', pending: 'spawn' };
  if (server.pending === 'stop')  return { status: 'pausing',  pending: 'stop'  };
  if (server.ready === true)      return { status: 'running',  pending: null    };
  return { status: 'paused', pending: null };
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
 * server has been stopped. Calls the node-platform managed
 * service running inside the Hub container at
 * `/services/node-platform/workspace/<ws>/<notebookId>`. The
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
    `/services/node-platform/workspace/${encodeURIComponent(input.workspaceId)}` +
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

export interface GetNamedServerStatusInput {
  clerkUserId: string;
  notebookId: string;
}

/**
 * Read the lifecycle status of a notebook artifact's named server.
 * Single Hub API call (`GET /hub/api/users/<u>`); the server dict is
 * collapsed into the four-state enum the UX cares about.
 *
 * Treated as best-effort observability: any Hub-level error
 * (unreachable, auth, etc.) propagates as HubError so the API layer
 * can surface a 502 — the frontend will fall back to its `paused`
 * presentation if the status check itself fails, so the user always
 * has a path forward (click Resume).
 */
export async function getNamedServerStatus(
  input: GetNamedServerStatusInput,
): Promise<NamedServerInfo> {
  if (!input.clerkUserId || !input.notebookId) {
    throw new HubError(
      'HUB_USER_LOOKUP_FAILED',
      'getNamedServerStatus requires both clerkUserId and notebookId.',
    );
  }
  const username = clerkIdToHubUsername(input.clerkUserId);
  const info = await getHubUser(username);
  // Hub user record may not exist yet (e.g. user never opened /hub/login
  // and we skipped provisioning) — that's a paused state for our UX.
  if (!info) return { status: 'paused', pending: null };
  return deriveServerStatus(info.servers?.[input.notebookId]);
}


export interface PauseNamedServerInput {
  clerkUserId: string;
  notebookId: string;
}

/**
 * Pause (stop) a notebook artifact's named server WITHOUT removing
 * the Hub record. Equivalent to what the idle culler does — frees
 * RAM but preserves the server's identity so a subsequent resume
 * re-spawns the SAME server name (and thus the same notebook_dir on
 * disk). Distinct from {@link stopNotebookServer} which uses
 * `?remove=true` for hard-delete cleanup and would force a brand-new
 * named-server allocation on next start.
 *
 * Idempotent: 404 ("never existed" or "already gone") counts as
 * success — the desired end-state (server not running) is reached.
 */
export async function pauseNamedServer(
  input: PauseNamedServerInput,
): Promise<void> {
  if (!input.clerkUserId || !input.notebookId) {
    throw new HubError(
      'HUB_NAMED_SERVER_PAUSE_FAILED',
      'pauseNamedServer requires both clerkUserId and notebookId.',
    );
  }
  const username = clerkIdToHubUsername(input.clerkUserId);
  const res = await hubFetch(namedServerPath(username, input.notebookId), {
    method: 'DELETE',
    timeoutMs: 30_000,
  });
  if (res.ok || res.status === 204 || res.status === 404) return;
  throw new HubError(
    'HUB_NAMED_SERVER_PAUSE_FAILED',
    `Hub DELETE /servers/${input.notebookId} (pause) returned ${res.status}: ${await res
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
 * node-platform managed service.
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

// ─────────────────────────────────────────────────────────────────
// User-server REST API — kernel sessions
// ─────────────────────────────────────────────────────────────────
//
// /api/sessions on the user's named server lists every open kernel
// session — one per notebook tab the user has running, plus consoles
// and terminals. Used by the side-panel "Run snippet in a cell"
// picker to surface the notebooks the user could push a snippet
// into. Filtering to type='notebook' happens at the call site so
// other future call sites can pick a different filter.
//
// The platform service token has `access:servers` scope, which is
// what lets the Hub proxy authorize this call into the user's
// single-user server.

interface RawJupyterSession {
  id: string;
  path?: string;
  name?: string;
  type?: string; // 'notebook' | 'console' | 'terminal' | 'file'
  kernel?: {
    id?: string;
    name?: string;
    execution_state?: string;
    last_activity?: string;
  } | null;
}

export interface JupyterNotebookTab {
  /** Jupyter session id (NOT the kernel id). */
  sessionId: string;
  /** .ipynb path relative to the named server's notebook_dir. */
  path: string;
  /** Basename of the path — what we render in the menu. */
  name: string;
  /** Kernel name, e.g. 'python3'. */
  kernelName: string | null;
  /** 'idle' | 'busy' | 'starting' | etc. */
  kernelStatus: string | null;
  /** ISO timestamp of last kernel activity, when reported. Used as a
   *  proxy for "most recently used" so the picker can sort. */
  lastActivity: string | null;
}

export async function listNotebookTabs(input: {
  clerkUserId: string;
  notebookId: string;
}): Promise<JupyterNotebookTab[]> {
  const hubUsername = clerkIdToHubUsername(input.clerkUserId);
  const path =
    `/user/${encodeURIComponent(hubUsername)}` +
    `/${encodeURIComponent(input.notebookId)}/api/sessions`;

  const res = await hubFetch(path, { timeoutMs: 15_000 });

  // Server not running, never spawned, or transiently unavailable.
  // Treat as "no open tabs" — the picker shows an empty state.
  if (res.status === 404 || res.status === 503 || res.status === 424) {
    return [];
  }
  if (!res.ok) {
    throw new HubError(
      'HUB_USER_SESSIONS_FAILED',
      `Hub /user/${hubUsername}/${input.notebookId}/api/sessions returned ${res.status}: ${await res
        .text()
        .catch(() => '')}`,
    );
  }

  const raw = (await res.json()) as RawJupyterSession[] | unknown;
  if (!Array.isArray(raw)) return [];

  return raw
    .filter((s): s is RawJupyterSession => !!s && typeof s === 'object' && (s as any).type === 'notebook')
    .map((s) => {
      const fullPath = s.path ?? s.name ?? '';
      const base = fullPath.split('/').pop() ?? fullPath;
      return {
        sessionId: s.id,
        path: fullPath,
        name: base || 'Untitled.ipynb',
        kernelName: s.kernel?.name ?? null,
        kernelStatus: s.kernel?.execution_state ?? null,
        lastActivity: s.kernel?.last_activity ?? null,
      };
    });
}

// ─────────────────────────────────────────────────────────────────
// User-server REST API — notebook contents (append cell)
// ─────────────────────────────────────────────────────────────────
//
// Direct write to the .ipynb on the named server's filesystem via
// JupyterServer's /api/contents endpoint. Used by the side-panel
// picker as the load-bearing path for "drop this snippet into the
// chosen notebook" — independent of the iframe-side extension, so
// the snippet lands even when the extension is missing or misbehaves.
//
// Caveats: when the user has the notebook open with unsaved edits,
// JupyterLab will surface a "Notebook changed on disk" prompt on
// reload. With saved state, it auto-loads the new content silently.

interface JupyterContentsFile {
  type: string;
  format?: string | null;
  content?: {
    cells?: Array<Record<string, unknown>>;
    metadata?: Record<string, unknown>;
    nbformat?: number;
    nbformat_minor?: number;
  };
}

export interface AppendedCell {
  /** Index of the new cell within `cells` (0-based). */
  cellIndex: number;
  /** Total cell count after the append. */
  totalCells: number;
}

/**
 * Read a text file from the user-server's contents API. Used by the
 * environment apply flow: when the user saves manifest.yaml in
 * JupyterLab, Vercel needs the post-save bytes to persist them to
 * the DB and trigger a build. The user's browser can't read the
 * file directly (cross-origin friction with JupyterHub's session
 * cookie), but Vercel can — the platform service token has
 * `access:servers` scope which lets the Hub proxy this call into
 * the user's named server.
 *
 * Returns the file body as a string (UTF-8). The contents API
 * supports both binary and text; for our use case (YAML, JSON,
 * .ipynb sources) we always want text.
 */
export async function readUserNotebookFile(input: {
  clerkUserId: string;
  notebookId: string;
  /** Path relative to the named server's notebook_dir. */
  path: string;
}): Promise<string> {
  const username = clerkIdToHubUsername(input.clerkUserId);
  const encodedPath = input.path
    .split('/')
    .filter((s) => s.length > 0)
    .map(encodeURIComponent)
    .join('/');
  const url =
    `/user/${encodeURIComponent(username)}` +
    `/${encodeURIComponent(input.notebookId)}` +
    `/api/contents/${encodedPath}?content=1`;

  const res = await hubFetch(url, { timeoutMs: 15_000 });
  if (res.status === 404) {
    throw new HubNotFoundError(
      `File ${input.path} not found in ${username}/${input.notebookId}`,
    );
  }
  if (res.status === 302 || res.status === 303) {
    throw new HubServerNotRunningError(
      `Named server ${username}/${input.notebookId} is not running`,
    );
  }
  if (!res.ok) {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `GET ${url} returned ${res.status}: ${await res.text().catch(() => '')}`,
    );
  }

  const body = (await res.json()) as {
    type?: string;
    content?: unknown;
  };
  if (body.type === 'directory') {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `Path ${input.path} is a directory, not a file`,
    );
  }
  if (typeof body.content !== 'string') {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `Path ${input.path} content is not a string (type=${body.type})`,
    );
  }
  return body.content;
}


/**
 * Read a binary file from the user's named server filesystem.
 *
 * The Contents API serialises binary content as base64 when called
 * with `format=base64`. We decode here so callers see a clean
 * Uint8Array (Studio's headless-import flow uses this to pull the
 * `_model.pkl` and forward it to ml-runner without ever materialising
 * the bytes on the Next side).
 */
export async function readUserNotebookFileBinary(input: {
  clerkUserId: string;
  notebookId: string;
  /** Path relative to the named server's notebook_dir. */
  path: string;
}): Promise<Uint8Array> {
  const username = clerkIdToHubUsername(input.clerkUserId);
  const encodedPath = input.path
    .split('/')
    .filter((s) => s.length > 0)
    .map(encodeURIComponent)
    .join('/');
  const url =
    `/user/${encodeURIComponent(username)}` +
    `/${encodeURIComponent(input.notebookId)}` +
    `/api/contents/${encodedPath}?content=1&format=base64`;

  const res = await hubFetch(url, { timeoutMs: 60_000 });
  if (res.status === 404) {
    throw new HubNotFoundError(
      `File ${input.path} not found in ${username}/${input.notebookId}`,
    );
  }
  if (res.status === 302 || res.status === 303) {
    throw new HubServerNotRunningError(
      `Named server ${username}/${input.notebookId} is not running`,
    );
  }
  if (!res.ok) {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `GET ${url} returned ${res.status}: ${await res.text().catch(() => '')}`,
    );
  }

  const body = (await res.json()) as { content?: unknown; format?: string };
  if (typeof body.content !== 'string') {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `Path ${input.path} content is not base64-encoded`,
    );
  }
  // Buffer.from is base64-tolerant of whitespace, but the API emits
  // clean payloads — this just normalises the contract.
  return new Uint8Array(Buffer.from(body.content, 'base64'));
}


/**
 * List the contents of a directory inside the user's named server.
 *
 * Used by the ML "scan adapter" flow to discover .ipynb and *_adapter.py
 * files at the notebook root without forcing the caller to guess
 * filenames. Returns the same shape Jupyter emits — caller filters by
 * type/name.
 */
export async function listUserNotebookDir(input: {
  clerkUserId: string;
  notebookId: string;
  /** Path relative to notebook_dir. Empty / undefined = root. */
  path?: string;
}): Promise<Array<{ name: string; path: string; type: string; size: number | null }>> {
  const username = clerkIdToHubUsername(input.clerkUserId);
  const segs = (input.path ?? '')
    .split('/')
    .filter((s) => s.length > 0)
    .map(encodeURIComponent);
  const encodedPath = segs.join('/');
  const url =
    `/user/${encodeURIComponent(username)}` +
    `/${encodeURIComponent(input.notebookId)}` +
    `/api/contents/${encodedPath}?content=1`;

  const res = await hubFetch(url, { timeoutMs: 15_000 });
  if (res.status === 404) {
    throw new HubNotFoundError(
      `Directory ${input.path ?? '/'} not found in ${username}/${input.notebookId}`,
    );
  }
  // Hub redirects (302) when the named server isn't spawned. Caller
  // decides whether to spawn-then-retry or surface "open it first".
  if (res.status === 302 || res.status === 303) {
    throw new HubServerNotRunningError(
      `Named server ${username}/${input.notebookId} is not running`,
    );
  }
  if (!res.ok) {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `GET ${url} returned ${res.status}: ${await res.text().catch(() => '')}`,
    );
  }

  const body = (await res.json()) as {
    type?: string;
    content?: Array<{ name: string; path: string; type: string; size?: number | null }>;
  };
  if (body.type !== 'directory') {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `Path ${input.path ?? '/'} is not a directory (type=${body.type})`,
    );
  }
  return (body.content ?? []).map((item) => ({
    name: item.name,
    path: item.path,
    type: item.type,
    size: item.size ?? null,
  }));
}


/**
 * Write (create or overwrite) a text file in the user's named server
 * filesystem via the Jupyter Contents API.
 *
 * Used by the ML Wizard Step 2 to create the adapter scaffold file
 * directly in the user's JupyterLab workspace, then open it in a tab.
 *
 * The Jupyter Contents API uses PUT semantics — it creates the file if
 * it does not exist and overwrites it if it does. Parent directories
 * must already exist (the wizard defaults to the notebook root where
 * the user always has write access).
 */
export async function writeUserNotebookFile(input: {
  clerkUserId: string;
  notebookId: string;
  /** Path relative to the named server's notebook_dir. */
  path: string;
  /** UTF-8 content to write. */
  content: string;
}): Promise<void> {
  const username = clerkIdToHubUsername(input.clerkUserId);
  const encodedPath = input.path
    .split('/')
    .filter((s) => s.length > 0)
    .map(encodeURIComponent)
    .join('/');
  const url =
    `/user/${encodeURIComponent(username)}` +
    `/${encodeURIComponent(input.notebookId)}` +
    `/api/contents/${encodedPath}`;

  const res = await hubFetch(url, {
    method: 'PUT',
    timeoutMs: 20_000,
    body: {
      type: 'file',
      format: 'text',
      content: input.content,
    },
  });

  if (res.status === 302 || res.status === 303) {
    throw new HubServerNotRunningError(
      `Named server ${username}/${input.notebookId} is not running`,
    );
  }
  if (!res.ok) {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `PUT ${url} returned ${res.status}: ${await res.text().catch(() => '')}`,
    );
  }
}

/**
 * Check whether a file exists in the user's named server filesystem.
 *
 * Used by the ML Wizard Step 2 to ask for confirmation before
 * overwriting an existing adapter file.
 *
 * Returns false (not throws) on 404 — that is the expected "does not
 * exist" path. All other non-2xx statuses propagate as HubError.
 */
export async function fileExistsInNotebook(input: {
  clerkUserId: string;
  notebookId: string;
  path: string;
}): Promise<boolean> {
  const username = clerkIdToHubUsername(input.clerkUserId);
  const encodedPath = input.path
    .split('/')
    .filter((s) => s.length > 0)
    .map(encodeURIComponent)
    .join('/');
  const url =
    `/user/${encodeURIComponent(username)}` +
    `/${encodeURIComponent(input.notebookId)}` +
    `/api/contents/${encodedPath}?content=0`;

  const res = await hubFetch(url, { timeoutMs: 10_000 });
  if (res.status === 404) return false;
  if (!res.ok) {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `HEAD ${url} returned ${res.status}: ${await res.text().catch(() => '')}`,
    );
  }
  return true;
}

export async function appendCellToNotebook(input: {
  clerkUserId: string;
  notebookId: string;
  /** Path of the .ipynb relative to the named server's notebook_dir
   *  (matches the `path` field in /api/sessions). */
  ipynbPath: string;
  /** Source code of the new cell. */
  code: string;
  /** Cell type — defaults to 'code'. Markdown is also valid. */
  cellType?: 'code' | 'markdown';
}): Promise<AppendedCell> {
  const username = clerkIdToHubUsername(input.clerkUserId);

  // Encode each path segment but keep the slashes — Jupyter's
  // contents API takes the path as part of the URL with each
  // component URL-encoded (a single encodeURIComponent on the whole
  // path would over-encode the separators).
  const encodedPath = input.ipynbPath
    .split('/')
    .filter((s) => s.length > 0)
    .map(encodeURIComponent)
    .join('/');

  const userBase =
    `/user/${encodeURIComponent(username)}` +
    `/${encodeURIComponent(input.notebookId)}` +
    `/api/contents/${encodedPath}`;

  // 1. Read the current notebook content.
  // eslint-disable-next-line no-console
  console.info('[appendCell] GET', `${userBase}?content=1`);
  const getRes = await hubFetch(`${userBase}?content=1`, { timeoutMs: 20_000 });
  // eslint-disable-next-line no-console
  console.info('[appendCell] GET response', { status: getRes.status, ok: getRes.ok });
  if (getRes.status === 302 || getRes.status === 303) {
    throw new HubServerNotRunningError(
      `Named server ${username}/${input.notebookId} is not running`,
    );
  }
  if (!getRes.ok) {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `GET ${userBase} returned ${getRes.status}: ${await getRes.text().catch(() => '')}`,
    );
  }
  const file = (await getRes.json()) as JupyterContentsFile;
  // eslint-disable-next-line no-console
  console.info('[appendCell] file parsed', {
    type: file.type,
    cellCount: file.content?.cells?.length ?? 0,
  });
  if (file.type !== 'notebook' || !file.content) {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `Path ${input.ipynbPath} is not a notebook (type=${file.type})`,
    );
  }

  // 2. Append a fresh cell. Source as a plain string is valid in
  // nbformat 4 — the notebook server normalises it on read. We stamp
  // a UUID `id` so nbformat-4.5 notebooks (which require one) accept
  // the cell and the snippet-bridge can address it for future inserts.
  const cellType = input.cellType ?? 'code';
  const newCell: Record<string, unknown> = cellType === 'markdown'
    ? {
        cell_type: 'markdown',
        id: randomUUID(),
        source: input.code,
        metadata: {},
      }
    : buildCanonicalCodeCell(input.code);

  const cells = [...(file.content.cells ?? []), newCell];

  // 3. Write back. Preserve metadata + nbformat fields untouched —
  // overwriting them with defaults would drop kernel hints, custom
  // tags, etc.
  // eslint-disable-next-line no-console
  console.info('[appendCell] PUT', userBase, { newCellCount: cells.length });
  const putRes = await hubFetch(userBase, {
    method: 'PUT',
    timeoutMs: 20_000,
    body: {
      type: 'notebook',
      format: 'json',
      content: {
        ...file.content,
        cells,
      },
    },
  });
  // eslint-disable-next-line no-console
  console.info('[appendCell] PUT response', { status: putRes.status, ok: putRes.ok });
  if (putRes.status === 302 || putRes.status === 303) {
    throw new HubServerNotRunningError(
      `Named server ${username}/${input.notebookId} is not running`,
    );
  }
  if (!putRes.ok) {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `PUT ${userBase} returned ${putRes.status}: ${await putRes.text().catch(() => '')}`,
    );
  }

  return {
    cellIndex: cells.length - 1,
    totalCells: cells.length,
  };
}

// ─────────────────────────────────────────────────────────────────
// Seeded notebook creation — used by canvas-side "Analyze in Jupyter"
// ─────────────────────────────────────────────────────────────────
//
// Difference from `appendCellToNotebook`: that helper READ-MODIFY-WRITES
// an EXISTING .ipynb. This one CREATES a fresh .ipynb with a single
// pre-baked code cell, in one PUT. The two halves were never combined
// into a single helper because the canvas affordance ("Analyze in
// Jupyter") explicitly wants a fresh file at a known path so we can
// land the iframe directly on it via /lab/tree/<path> — appending to
// the user's existing notebooks would be presumptuous.
//
// The notebook artifact's workspace dir is empty by default (see the
// comment on `provisionNotebookServer`), so creating `analysis.ipynb`
// here is the FIRST .ipynb in that artifact — no overwrite risk.

export async function writeSeededNotebookFile(input: {
  clerkUserId: string;
  notebookId: string;
  /** Filename relative to the named server's notebook_dir. Must end in
   *  `.ipynb`. Typical value: `analysis.ipynb`. */
  ipynbName: string;
  /** Python source for the single seed cell. */
  code: string;
}): Promise<void> {
  if (!input.ipynbName.endsWith('.ipynb')) {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `writeSeededNotebookFile: ipynbName must end in .ipynb (got '${input.ipynbName}')`,
    );
  }

  const username = clerkIdToHubUsername(input.clerkUserId);
  const encodedPath = encodeURIComponent(input.ipynbName);
  const userBase =
    `/user/${encodeURIComponent(username)}` +
    `/${encodeURIComponent(input.notebookId)}` +
    `/api/contents/${encodedPath}`;

  // Canonical nbformat-4.5 notebook — same shape JupyterLab itself
  // emits when the user clicks "+ → Python 3". The kernelspec +
  // language_info stamps tell JupyterLab to apply Python highlighting
  // on first load (without them the editor renders cells as plain
  // text until a kernel attaches). The `id` on the cell satisfies
  // the nbformat_minor=5 requirement so the snippet-bridge can
  // address it.
  const notebookContent = {
    cells: [buildCanonicalCodeCell(input.code)],
    metadata: {
      kernelspec: PY3_KERNELSPEC,
      language_info: PY3_LANGUAGE_INFO,
    },
    nbformat: 4,
    nbformat_minor: 5,
  };

  const res = await hubFetch(userBase, {
    method: 'PUT',
    timeoutMs: 20_000,
    body: {
      type: 'notebook',
      format: 'json',
      content: notebookContent,
    },
  });

  if (!res.ok) {
    throw new HubError(
      'HUB_USER_CONTENTS_FAILED',
      `writeSeededNotebookFile PUT ${userBase} returned ${res.status}: ${await res
        .text()
        .catch(() => '')}`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────
// Lab page HTML — diagnostic helper
// ─────────────────────────────────────────────────────────────────
//
// Fetches the user-server's `/lab` page so callers can grep its HTML
// for the sentinels that our injected extensions plant:
//   • `__nodeThemeBridge`    — theme bridge IIFE wired up
//   • `__nodeSnippetBridge`  — snippet bridge IIFE wired up
//   • `__nodeAllowedOrigins` — allowlist injected
// Used by /api/notebooks/:id/lab/_diagnose to answer the recurring
// question "is the extension actually present in the running
// container?" without round-tripping through DevTools.

export interface LabPageProbe {
  /** Path probed (relative to hub base URL). */
  path: string;
  /** HTTP status returned by the Hub proxy. */
  status: number;
  /** True iff the response was 2xx — body parsed, others returned raw. */
  ok: boolean;
  /** Content-Type header, when present. */
  contentType: string | null;
  /** Response body (full HTML or raw error body, capped). */
  body: string;
}

export async function fetchLabPage(input: {
  clerkUserId: string;
  notebookId: string;
  /** Override the path probed — useful for trying variants like
   *  `/lab/` vs `/lab` vs `/lab/tree/<file>`. Defaults to `/lab`. */
  pathSuffix?: string;
}): Promise<LabPageProbe> {
  const username = clerkIdToHubUsername(input.clerkUserId);
  const suffix = input.pathSuffix ?? '/lab';
  const path =
    `/user/${encodeURIComponent(username)}` +
    `/${encodeURIComponent(input.notebookId)}${suffix}`;
  const res = await hubFetch(path, { timeoutMs: 15_000 });
  return {
    path,
    status: res.status,
    ok: res.ok,
    contentType: res.headers.get('content-type'),
    body: await res.text().catch(() => ''),
  };
}
