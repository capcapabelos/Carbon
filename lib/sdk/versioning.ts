// lib/sdk/versioning.ts
//
// Phase 2.3 of the SDK hardening plan.
//
// Server-side enforcement of the X-Node-SDK header. Three policy
// dimensions, each tunable independently:
//
//   MIN_SUPPORTED_VERSION  — versions strictly below this are
//                            rejected with HTTP 426 UPGRADE_REQUIRED.
//                            The kernel can't make any progress
//                            until the user rebuilds the notebook
//                            environment.
//
//   DEPRECATED_BELOW       — versions strictly below this still
//                            work but receive `X-Node-SDK-Status:
//                            deprecated` in every response. The SDK
//                            logs a warning the first time it sees
//                            it; sdk_request_metrics records the
//                            sdk_version so we can audit adoption
//                            before raising MIN.
//
//   CURRENT_VERSION        — the latest known SDK version. Future
//                            handshake response field.
//
// Versions arrive as strings like "0.2.0". We do a strict semver-ish
// compare (major.minor.patch, dot-separated, ints). Pre-release
// suffixes (-rc.1, +build) are tolerated by the parser but compare
// equal to the bare version — pragmatic for the SDK's own builds.
//
// Why this lives here and not as a column in sdk_request_metrics:
// the policy is application-side and changes faster than the schema.
// One deploy of the Next.js app moves the cutoffs without a DB
// migration.

export const SDK_VERSION_POLICY = {
  /** The newest SDK version this Next deployment was built against. */
  CURRENT_VERSION: '0.3.0',

  /** Versions strictly below this trigger HTTP 426. Set to ``null``
   *  to disable hard-blocks entirely (the safe default during a
   *  rolling deprecation). When raising this, ALWAYS first set
   *  DEPRECATED_BELOW to the same value for at least one deploy
   *  cycle so users see the warning before the wall. */
  MIN_SUPPORTED_VERSION: null as string | null,

  /** Versions strictly below this still work but get the
   *  ``deprecated`` status header. Warn-without-block lane. */
  DEPRECATED_BELOW: '0.2.0',
} as const;


/** Parsed semver-ish triplet. Pre-release / build metadata are
 *  preserved on `tag` but not used in comparisons. */
interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  tag: string;
}

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:[-+](.+))?$/;

export function parseSdkVersion(raw: string | null | undefined): ParsedVersion | null {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(VERSION_RE);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    tag: m[4] ?? '',
  };
}


/** Strict major.minor.patch compare. Returns ``-1`` if a < b,
 *  ``1`` if a > b, ``0`` if equal (ignoring tag). */
export function compareSdkVersions(a: ParsedVersion, b: ParsedVersion): -1 | 0 | 1 {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return 0;
}


export type SdkVersionVerdict =
  | { status: 'ok' }
  /** Below the deprecation floor but above the hard-block. The
   *  request still runs; the wrapper sets the status header. */
  | { status: 'deprecated'; reason: string }
  /** Below the hard-block (or unparseable when MIN is set). The
   *  wrapper short-circuits with HTTP 426 before touching the
   *  handler. */
  | { status: 'blocked'; reason: string };


/**
 * Decide what to do with the X-Node-SDK header value the caller
 * sent. The wrapper calls this once per request, before invoking
 * the handler.
 *
 * ``null`` / unparseable versions:
 *   · If MIN is unset → treated as 'ok'. Pre-Phase-2 SDKs that
 *     don't send the header still work.
 *   · If MIN is set   → treated as 'blocked'. We explicitly require
 *     a parseable version once a hard-floor is in play.
 */
export function checkSdkVersion(rawVersion: string | null | undefined): SdkVersionVerdict {
  const parsed = parseSdkVersion(rawVersion);
  const min = SDK_VERSION_POLICY.MIN_SUPPORTED_VERSION
    ? parseSdkVersion(SDK_VERSION_POLICY.MIN_SUPPORTED_VERSION)
    : null;
  const deprecatedBelow = parseSdkVersion(SDK_VERSION_POLICY.DEPRECATED_BELOW);

  if (parsed === null) {
    if (min !== null) {
      return {
        status: 'blocked',
        reason: `X-Node-SDK header missing or unparseable; minimum supported is ${SDK_VERSION_POLICY.MIN_SUPPORTED_VERSION}`,
      };
    }
    // No header + no min floor → fine, pre-Phase-2 SDK or non-SDK probe.
    return { status: 'ok' };
  }

  if (min !== null && compareSdkVersions(parsed, min) < 0) {
    return {
      status: 'blocked',
      reason: `SDK version ${formatVersion(parsed)} is below the minimum ${SDK_VERSION_POLICY.MIN_SUPPORTED_VERSION}. Rebuild the notebook environment.`,
    };
  }

  if (deprecatedBelow !== null && compareSdkVersions(parsed, deprecatedBelow) < 0) {
    return {
      status: 'deprecated',
      reason: `SDK version ${formatVersion(parsed)} is deprecated. Upgrade to ${SDK_VERSION_POLICY.CURRENT_VERSION}; ${SDK_VERSION_POLICY.DEPRECATED_BELOW}+ recommended.`,
    };
  }

  return { status: 'ok' };
}


function formatVersion(v: ParsedVersion): string {
  const base = `${v.major}.${v.minor}.${v.patch}`;
  return v.tag ? `${base}-${v.tag}` : base;
}
