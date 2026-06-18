// lib/workers/pipelines/expectations/errors.ts
// ═══════════════════════════════════════════════════════════════════
// Dedicated error for a failed build-time data expectation.
//
// Mirrors `WriteModeConfigError`: a distinct class so the deploy panel
// can render an actionable "expectation failed" chip (CTA back to the
// Configure expectations popover) instead of the catch-all worker-error
// treatment. Thrown by `runExpectations` when one or more 'fail'-
// behavior expectations don't hold; the caller's SAVEPOINT then rolls
// the output back so the bad data never commits.
// ═══════════════════════════════════════════════════════════════════

import type { ExpectationOutcome } from './types';

export class ExpectationCheckError extends Error {
  override readonly name = 'ExpectationCheckError';
  /** Machine-readable discriminator — paired with `WriteModeConfig
   *  Error.code` semantics so the deploy worker can treat both as the
   *  "fix your config" failure tier. */
  readonly code = 'expectation_failed' as const;
  /** Every 'fail'-behavior expectation that failed this build, in
   *  configuration order. `[0]` is the headline the panel shows. */
  readonly failures: ExpectationOutcome[];

  constructor(failures: ExpectationOutcome[], outputName: string) {
    super(ExpectationCheckError.composeMessage(failures, outputName));
    this.failures = failures;
    if (typeof Error.captureStackTrace === 'function') {
      Error.captureStackTrace(this, ExpectationCheckError);
    }
  }

  /** The first failure — the headline the deploy task surfaces. */
  get primary(): ExpectationOutcome {
    return this.failures[0];
  }

  private static composeMessage(
    failures: ExpectationOutcome[],
    outputName: string,
  ): string {
    const head = failures[0];
    const more = failures.length > 1 ? ` (+${failures.length - 1} more)` : '';
    const why = head?.reason ?? 'an expectation was not met';
    return `Output "${outputName}": ${why}${more}`;
  }
}
