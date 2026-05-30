// lib/ml/registry/external-url-guard.ts
//
// SSRF guard for user-provided endpoint URLs. Every external version's
// `external_config.url` lands here twice:
//
//   1. WRITE time   — POST /api/ml/models/:n/versions/external rejects
//      bad URLs at registration so the row never gets created.
//   2. PREDICT time — proxyExternal() re-validates on every call so a
//      hostname that resolved public at write time but later flipped
//      to a private IP (DNS rebinding) can't smuggle a request to our
//      internal services.
//
// What gets blocked:
//
//   • Non-http(s) schemes (file:, javascript:, data:, gopher:, etc.)
//   • Empty/malformed host
//   • IP literal hostnames in private / loopback / link-local /
//     metadata / reserved ranges (IPv4 + IPv6)
//   • Cloud metadata host names (AWS / GCP / Azure / OCI / Alibaba)
//   • Reserved TLDs (.localhost / .local / .internal / etc.)
//   • Any hostname that DNS-resolves to a blocked IP
//
// What does NOT get blocked (out of scope here):
//
//   • Egress to public IPs the user doesn't actually own. Add an
//     org-level allowlist in EH-2 if the threat model needs it.
//   • Authoritative-server rebinding mid-fetch. Defending against
//     that requires pinning a connect-time IP and rewriting Host;
//     Node's global fetch doesn't expose that surface cleanly. Two
//     resolutions (validate-time + fetch-time) close the practical
//     window while keeping the code simple.

import { isIPv4, isIPv6 } from 'net';
import { promises as dns } from 'dns';


// ──────────────────────────────────────────────────────────────────
// Errors
// ──────────────────────────────────────────────────────────────────


/** Discriminating code for the kind of safety violation. The route
 *  surface uses this verbatim in its JSON error responses. */
export type UnsafeUrlReason =
  | 'NON_HTTP_SCHEME'
  | 'MALFORMED_URL'
  | 'EMPTY_HOST'
  | 'USERINFO_PRESENT'
  | 'PRIVATE_IP'
  | 'METADATA_HOST'
  | 'RESERVED_TLD'
  | 'DNS_FAILURE';


export class UnsafeExternalUrlError extends Error {
  override readonly name = 'UnsafeExternalUrlError';
  readonly code: UnsafeUrlReason;
  constructor(code: UnsafeUrlReason, message: string) {
    super(`[ml/external-url-guard] ${code}: ${message}`);
    this.code = code;
  }
}


// ──────────────────────────────────────────────────────────────────
// Pure helpers — synchronous, no I/O
// ──────────────────────────────────────────────────────────────────


/** Returns true when `ip` is an IPv4 literal that belongs to any
 *  reserved / private / loopback / metadata range. The full list
 *  follows IANA's "IPv4 Special-Purpose Address Registry" plus the
 *  major cloud-metadata link-local addresses (covered by 169.254/16).
 */
export function isPrivateIPv4(ip: string): boolean {
  if (!isIPv4(ip)) return false;
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [a, b] = parts as [number, number, number, number];
  // 0.0.0.0/8 "current network"
  if (a === 0) return true;
  // 10.0.0.0/8 — RFC 1918 private
  if (a === 10) return true;
  // 100.64.0.0/10 — Carrier-Grade NAT
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 — loopback
  if (a === 127) return true;
  // 169.254.0.0/16 — link-local (covers AWS/GCP/Azure metadata at
  // 169.254.169.254, 169.254.170.2, etc.)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 — RFC 1918 private
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 — IETF protocol assignments
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  // 192.0.2.0/24 — TEST-NET-1 documentation
  if (a === 192 && b === 0 && parts[2] === 2) return true;
  // 192.168.0.0/16 — RFC 1918 private
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 — benchmarking
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 198.51.100.0/24 — TEST-NET-2 documentation
  if (a === 198 && b === 51 && parts[2] === 100) return true;
  // 203.0.113.0/24 — TEST-NET-3 documentation
  if (a === 203 && b === 0 && parts[2] === 113) return true;
  // 224.0.0.0/4 — multicast
  if (a >= 224 && a <= 239) return true;
  // 240.0.0.0/4 — reserved for future use
  if (a >= 240) return true;
  return false;
}


/** Returns true when `ip` is an IPv6 literal that belongs to a
 *  reserved / loopback / link-local / ULA / multicast / IPv4-mapped-
 *  to-private range. */
export function isPrivateIPv6(ip: string): boolean {
  if (!isIPv6(ip)) return false;
  const normalized = ip.toLowerCase();

  // ::1 — loopback (covers '::1', '0:0:0:0:0:0:0:1')
  if (normalized === '::1' || normalized === '0:0:0:0:0:0:0:1') return true;
  // :: — unspecified
  if (normalized === '::' || normalized === '0:0:0:0:0:0:0:0') return true;

  // ::ffff:0:0/96 — IPv4-mapped. We rebuild the inner IPv4 and check
  // against the IPv4 blocklist so e.g. ::ffff:127.0.0.1 is rejected.
  const mappedV4 = extractMappedIPv4(normalized);
  if (mappedV4 !== null) return isPrivateIPv4(mappedV4);

  // ::ffff:0:0:0:0/96 — IPv4-translated (RFC 6052) — same handling.
  // Already covered by the prefix check above in most stacks.

  // fc00::/7 — Unique Local Addresses (private). Either fc or fd
  // as the high-order byte.
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
    // Strict: only block when the first hextet starts with fc/fd AND
    // is exactly two hex digits before ':' — protects against names
    // like 'fcc1::' which would still match the startsWith.
    const firstHextet = normalized.split(':')[0] ?? '';
    if (/^f[cd][0-9a-f]{0,2}$/.test(firstHextet)) return true;
  }
  // fe80::/10 — link-local
  if (/^fe[89ab][0-9a-f]?:/.test(normalized)) return true;
  // ff00::/8 — multicast
  if (normalized.startsWith('ff')) {
    const firstHextet = normalized.split(':')[0] ?? '';
    if (/^ff[0-9a-f]{0,2}$/.test(firstHextet)) return true;
  }
  // 2001:db8::/32 — documentation
  if (normalized.startsWith('2001:db8:') || normalized === '2001:db8::') return true;

  return false;
}


/** Returns true for hostnames that are known cloud metadata services.
 *  IP literals are caught separately by the link-local IPv4 check;
 *  this catches the named alternatives that some SDKs prefer. */
export function isMetadataHostname(host: string): boolean {
  const h = host.toLowerCase();
  return (
    // AWS — instance metadata service v1 / v2
    h === 'instance-data.ec2.internal'
    || h === 'instance-data'
    // GCP
    || h === 'metadata.google.internal'
    || h === 'metadata'
    // Azure — IMDS
    || h === 'metadata.azure.internal'
    // OCI
    || h === 'metadata.oraclecloud.com'
    // Alibaba Cloud
    || h === 'metadata.alibabacloud.com'
    || h === 'meta-data.alicloud.com'
    // Equinix Metal
    || h === 'metadata.platformequinix.com'
    || h === 'metadata.packet.net'
    // Generic K8s in-cluster
    || h === 'kubernetes.default.svc'
    || h === 'kubernetes.default.svc.cluster.local'
  );
}


/** Returns true for hostnames that end in a reserved TLD. The IETF
 *  list (RFC 6761 + 2606) is small; this is defense in depth. */
export function hasReservedTLD(host: string): boolean {
  const h = host.toLowerCase();
  // Bare 'localhost' is RFC 6761 reserved on its own; without a dot
  // hasReservedTLD wouldn't match below otherwise.
  if (h === 'localhost') return true;
  return RESERVED_TLDS.some((tld) => h.endsWith(`.${tld}`));
}


const RESERVED_TLDS: readonly string[] = [
  'localhost',
  'local',        // mDNS / Bonjour
  'internal',
  'intranet',
  'invalid',      // RFC 2606 — guaranteed not to exist
  'test',         // RFC 2606 — testing
  'example',      // RFC 2606 — documentation
  'home',         // homenet / RFC 8375 (.home.arpa is the IETF version)
  'corp',         // historically used internally
  'lan',          // historically used internally
  'private',
];


// ──────────────────────────────────────────────────────────────────
// validateExternalUrl — the public entry point
// ──────────────────────────────────────────────────────────────────


export interface ValidateExternalUrlOptions {
  /** Injected DNS resolver, returns a list of resolved IP addresses
   *  for the host. Defaults to `dns.lookup(host, { all: true })`. The
   *  injection point exists so tests can short-circuit DNS deterministically. */
  resolver?: (host: string) => Promise<string[]>;
}


/** Validate a URL string for use as an external prediction endpoint.
 *
 *  Resolves the hostname via DNS and verifies every returned IP is
 *  public. Throws `UnsafeExternalUrlError` with a discriminating code
 *  on any violation; resolves silently when the URL passes.
 *
 *  Call this at BOTH write time (POST /versions/external) and at
 *  predict time (proxyExternal). The double check closes the DNS
 *  rebinding window where a hostname resolved public during
 *  registration but later flips to a private IP. */
export async function validateExternalUrl(
  url: string,
  opts: ValidateExternalUrlOptions = {},
): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UnsafeExternalUrlError('MALFORMED_URL', `not a valid URL: ${url}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeExternalUrlError(
      'NON_HTTP_SCHEME',
      `scheme must be http or https, got ${parsed.protocol}`,
    );
  }
  // Embedded credentials (user:pass@host) are a secret channel that
  // would be persisted + sent on every predict. The token must live in
  // the dedicated authToken field (encrypted at rest), never the URL.
  if (parsed.username || parsed.password) {
    throw new UnsafeExternalUrlError(
      'USERINFO_PRESENT',
      'URL must not embed credentials (user:pass@host)',
    );
  }

  // Node's WHATWG URL preserves the brackets around IPv6 hostnames
  // ('[::1]' stays '[::1]'); strip them before the IP-literal checks
  // so `isIPv6` and the blocklist matchers see the bare address.
  let host = parsed.hostname;
  if (!host) {
    throw new UnsafeExternalUrlError('EMPTY_HOST', `URL has no host: ${url}`);
  }
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }

  // Cheap synchronous checks first — no DNS round trip if we can
  // reject from the literal text.
  if (isMetadataHostname(host)) {
    throw new UnsafeExternalUrlError(
      'METADATA_HOST',
      `host ${host} is a known cloud metadata service`,
    );
  }
  if (hasReservedTLD(host)) {
    throw new UnsafeExternalUrlError(
      'RESERVED_TLD',
      `host ${host} uses a reserved TLD`,
    );
  }
  if (isIPv4(host)) {
    if (isPrivateIPv4(host)) {
      throw new UnsafeExternalUrlError(
        'PRIVATE_IP',
        `host ${host} is a private/reserved IPv4`,
      );
    }
    return;
  }
  if (isIPv6(host)) {
    if (isPrivateIPv6(host)) {
      throw new UnsafeExternalUrlError(
        'PRIVATE_IP',
        `host ${host} is a private/reserved IPv6`,
      );
    }
    return;
  }

  // Hostname — resolve and check every returned IP.
  const resolver = opts.resolver ?? defaultDnsLookup;
  let addresses: string[];
  try {
    addresses = await resolver(host);
  } catch (err) {
    throw new UnsafeExternalUrlError(
      'DNS_FAILURE',
      `could not resolve ${host}: ${err instanceof Error ? err.message : 'unknown'}`,
    );
  }
  if (addresses.length === 0) {
    throw new UnsafeExternalUrlError(
      'DNS_FAILURE',
      `${host} resolved to zero addresses`,
    );
  }
  for (const ip of addresses) {
    if (isIPv4(ip) && isPrivateIPv4(ip)) {
      throw new UnsafeExternalUrlError(
        'PRIVATE_IP',
        `host ${host} resolves to a private/reserved IPv4: ${ip}`,
      );
    }
    if (isIPv6(ip) && isPrivateIPv6(ip)) {
      throw new UnsafeExternalUrlError(
        'PRIVATE_IP',
        `host ${host} resolves to a private/reserved IPv6: ${ip}`,
      );
    }
  }
}


// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────


async function defaultDnsLookup(host: string): Promise<string[]> {
  const records = await dns.lookup(host, { all: true });
  return records.map((r) => r.address);
}


/** Extract the embedded IPv4 from an IPv4-mapped IPv6 address.
 *
 *  Node's `isIPv6` reports e.g. '::ffff:127.0.0.1' (dotted form) and
 *  '::ffff:7f00:1' (hex form) both as IPv6. The hex form gets
 *  canonicalized to dotted by some stacks; we handle both for
 *  defense in depth. Returns null when the address isn't IPv4-mapped. */
function extractMappedIPv4(ipv6: string): string | null {
  // Dotted form: '::ffff:127.0.0.1'
  const dottedMatch = ipv6.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
  if (dottedMatch) return dottedMatch[1]!;
  // Hex form: '::ffff:7f00:1' — last two hextets carry the v4 bytes.
  const hexMatch = ipv6.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hexMatch) {
    const hi = Number.parseInt(hexMatch[1]!, 16);
    const lo = Number.parseInt(hexMatch[2]!, 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}
