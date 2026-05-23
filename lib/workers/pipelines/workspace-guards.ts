// lib/workers/pipelines/workspace-guards.ts
// ═══════════════════════════════════════════════════════════════════
// Defense-in-depth workspace assertions for the deploy worker.
//
// The worker bypasses RLS (admin pool) and trusts the `workspaceId`
// threaded down from the HTTP route. If a future refactor ever drops
// that validation, OR if a hostile spec is injected (e.g. a
// sourceDatasetId pointing at someone else's workspace), the worker
// could read or write across tenant boundaries.
//
// `assertWorkspaceMatch` is the choke-point: every place where the
// worker resolves a row by ID (source dataset, source object_type,
// previously-produced artifact) re-validates that the row's
// `workspace_id` matches the deploy's expected workspace BEFORE
// using it. SELECT-time filters at the call sites are the first
// layer; this assert is the second; the materialisers' post-load
// checks were the third (now standardised through this helper).
//
// A dedicated error class lets ops + the deploy panel route these
// failures distinctly from generic infra errors — a workspace
// mismatch is ALWAYS a signal of a bug or attack, never a transient
// issue, so we want them loud in logs and unmistakable in the UI.
// ═══════════════════════════════════════════════════════════════════

export class WorkspaceMismatchError extends Error {
  override readonly name = 'WorkspaceMismatchError';
  /** Human-meaningful tag for what we were guarding when the
   *  mismatch fired (e.g. `'source dataset'`, `'pipeline'`). */
  readonly context: string;
  /** The workspace id we expected — typically the deploy's
   *  authoritative workspace. */
  readonly expectedWorkspaceId: string;
  /** The workspace id we actually saw on the row. */
  readonly actualWorkspaceId: string;
  /** Optional output name prefix when the guard fires inside a
   *  specific output's materialise — surfaces in the deploy panel
   *  task label without extra plumbing. */
  readonly outputName?: string;

  constructor(args: {
    context: string;
    expectedWorkspaceId: string;
    actualWorkspaceId: string;
    outputName?: string;
  }) {
    const prefix = args.outputName ? `Output "${args.outputName}": ` : '';
    super(
      `${prefix}cross-workspace ${args.context} blocked ` +
      `(expected workspace ${args.expectedWorkspaceId}, ` +
      `got ${args.actualWorkspaceId})`,
    );
    this.context = args.context;
    this.expectedWorkspaceId = args.expectedWorkspaceId;
    this.actualWorkspaceId = args.actualWorkspaceId;
    this.outputName = args.outputName;
    if (typeof Error.captureStackTrace === 'function') {
      Error.captureStackTrace(this, WorkspaceMismatchError);
    }
  }
}

/** Throw if `actual !== expected`. No-op on match. `context` is the
 *  tag the error carries (e.g. `'source dataset'`); `outputName`
 *  prefixes the message when the call site has it. */
export function assertWorkspaceMatch(
  actual: string,
  expected: string,
  context: string,
  outputName?: string,
): void {
  if (actual === expected) return;
  throw new WorkspaceMismatchError({
    context,
    expectedWorkspaceId: expected,
    actualWorkspaceId: actual,
    outputName,
  });
}
