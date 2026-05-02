// lib/ml/runner/python/errors.ts
//
// Typed error hierarchy for the Node↔Python bridge. Each error class
// carries enough context that the worker can branch + log + decide
// whether to retry without parsing strings.
//
// Mapping to wire-level events:
//   - HTTP non-2xx response       → RunnerHttpError
//   - Terminal SSE 'error' event  → RunnerSseError (carries the Python `code`)
//   - Connection broken mid-stream → RunnerStreamError
//   - Caller AbortSignal fired    → RunnerAbortError
//   - Configurable timeout hit    → RunnerTimeoutError

export class RunnerError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = this.constructor.name;
  }
}

export class RunnerHttpError extends RunnerError {
  readonly status: number;
  readonly bodyPreview: string;

  constructor(status: number, bodyPreview: string) {
    super(`Python runner returned HTTP ${status}: ${bodyPreview}`);
    this.status = status;
    this.bodyPreview = bodyPreview;
  }
}

export class RunnerSseError extends RunnerError {
  readonly code: string;
  readonly remoteMessage: string;

  constructor(code: string, remoteMessage: string) {
    super(`Python runner emitted SSE error: ${code}: ${remoteMessage}`);
    this.code = code;
    this.remoteMessage = remoteMessage;
  }
}

export class RunnerStreamError extends RunnerError {
  constructor(message: string, options?: ErrorOptions) {
    super(`SSE stream broken: ${message}`, options);
  }
}

export class RunnerAbortError extends RunnerError {
  constructor() {
    super('SSE stream aborted by caller');
  }
}

export class RunnerTimeoutError extends RunnerError {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(`SSE stream exceeded ${timeoutMs}ms`);
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Snapshot was observed in `'failed'` state — either we read it that way
 * before triggering anything, or polling against a peer worker's run
 * surfaced a terminal failure. We never marked it ourselves.
 */
export class SnapshotFailedError extends RunnerError {
  readonly snapshotId: string;
  readonly remoteMessage: string;

  constructor(snapshotId: string, remoteMessage: string) {
    super(`snapshot ${snapshotId} is in 'failed' state: ${remoteMessage}`);
    this.snapshotId = snapshotId;
    this.remoteMessage = remoteMessage;
  }
}

/**
 * Snapshot stayed in `'materializing'` state past the poll budget.
 * Indicates either an orphaned worker, a runner that crashed mid-stream,
 * or a misconfigured pollTimeoutMs. The caller may retry; the snapshot
 * row will eventually be flipped to 'failed' by the runner cleanup.
 */
export class SnapshotPollTimeoutError extends RunnerError {
  readonly snapshotId: string;
  readonly waitedMs: number;

  constructor(snapshotId: string, waitedMs: number) {
    super(
      `snapshot ${snapshotId} stayed in 'materializing' for ${waitedMs}ms — timed out waiting`,
    );
    this.snapshotId = snapshotId;
    this.waitedMs = waitedMs;
  }
}

/**
 * `TrainingRunConfig` could not be translated to a Python `TrainRequest`.
 * Covers: unknown algorithm, unsupported ml_task, missing target_column,
 * target column not in snapshot, no feature columns left after filtering.
 *
 * Thrown by `buildTrainRequest` before any IO — caller never reaches the
 * runner if the config is invalid.
 */
export class TrainConfigInvalidError extends RunnerError {
  readonly reason: string;

  constructor(reason: string) {
    super(`training config invalid: ${reason}`);
    this.reason = reason;
  }
}

/**
 * /predict returned a structured non-2xx body of shape `{code, message}`.
 * The serving layer always emits these for failures it understands
 * (INSTANCES_INVALID / MODEL_DOWNLOAD_FAILED / MODEL_LOAD_FAILED / etc.),
 * so `code` is the stable contract field — callers branch on it without
 * parsing the message.
 */
export class RunnerPredictError extends RunnerError {
  readonly status: number;
  readonly code: string;
  readonly remoteMessage: string;

  constructor(status: number, code: string, remoteMessage: string) {
    super(`Python /predict returned ${status} ${code}: ${remoteMessage}`);
    this.status = status;
    this.code = code;
    this.remoteMessage = remoteMessage;
  }
}
