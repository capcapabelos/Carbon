// lib/ml/registry/egress-headers.ts
//
// Allowlist filter for adapter-supplied request headers at the egress
// chokepoint. The outbound header set Node sends upstream is built from:
//   {Content-Type, the registered version's static headers, the
//    Node-injected Authorization} ∪ {allowlisted adapter headers}.
// Adapter headers are accepted ONLY if their lowercased name is in the
// allowlist AND not on the hard-drop floor. This blocks Authorization /
// Cookie smuggling (incl. lowercase variants) and confused-deputy
// forwarding-header attacks. Auth is attached server-side, never here.

/** Headers an adapter may set. Small by design; a version can widen it
 *  via the per-version `extraAllowed` arg. */
const DEFAULT_ALLOWED = new Set(['content-type', 'accept']);

/** Hard floor — dropped even if a (mis)configured allowlist names them.
 *  Auth/identity, hop-by-hop, and forwarding/confused-deputy headers. */
const ALWAYS_DROP = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'host',
  'content-length',
  // hop-by-hop
  'connection',
  'keep-alive',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  // forwarding / confused-deputy
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-port',
  'x-real-ip',
]);

export interface FilteredHeaders {
  headers: Record<string, string>;
  dropped: string[];
}

export function filterEgressHeaders(
  input: Record<string, string> | undefined | null,
  extraAllowed: readonly string[] = [],
): FilteredHeaders {
  const allow = new Set([...DEFAULT_ALLOWED, ...extraAllowed.map((h) => h.toLowerCase())]);
  const out: Record<string, string> = {};
  const dropped: string[] = [];
  const seen = new Set<string>();

  for (const [rawName, value] of Object.entries(input ?? {})) {
    const name = rawName.trim().toLowerCase();
    if (seen.has(name)) {
      // Case-variant duplicate of an already-seen header — drop the
      // second defensively (folded/duplicate-header smuggling).
      dropped.push(rawName);
      continue;
    }
    seen.add(name);
    if (allow.has(name) && !ALWAYS_DROP.has(name)) {
      out[rawName] = value;
    } else {
      dropped.push(rawName);
    }
  }

  return { headers: out, dropped };
}


/** Strip ONLY the hard-drop floor (auth/identity/hop-by-hop/forwarding)
 *  from a TRUSTED, operator-registered header set. Unlike
 *  filterEgressHeaders (allowlist), this keeps arbitrary custom headers
 *  (e.g. a model-deployment selector) — those are legitimately registered
 *  on the version — but never lets an Authorization / Cookie / forwarding
 *  header ride along. Defense-in-depth: registration also validates these. */
export function stripForbiddenHeaders(
  input: Record<string, string> | undefined | null,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawName, value] of Object.entries(input ?? {})) {
    if (!ALWAYS_DROP.has(rawName.trim().toLowerCase())) out[rawName] = value;
  }
  return out;
}
