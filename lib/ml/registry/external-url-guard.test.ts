// lib/ml/registry/external-url-guard.test.ts
//
// Locks down the SSRF guard. Coverage targets:
//   • Every blocked IPv4 range produces PRIVATE_IP
//   • Every blocked IPv6 range produces PRIVATE_IP (incl. mapped IPv4)
//   • Public IPs pass
//   • Metadata hostnames blocked literally
//   • Reserved TLDs blocked
//   • Empty host / malformed URL / wrong scheme each surface a distinct code
//   • DNS-resolved private IPs blocked (the rebinding attack)
//   • DNS resolution failure surfaces DNS_FAILURE (not generic crash)
//   • Pure helpers (isPrivateIPv4/IPv6/Metadata/TLD) are exercised
//     directly so the surface stays grep-able

import { describe, expect, it } from 'vitest';

import {
  UnsafeExternalUrlError,
  hasReservedTLD,
  isMetadataHostname,
  isPrivateIPv4,
  isPrivateIPv6,
  validateExternalUrl,
} from './external-url-guard';


// ──────────────────────────────────────────────────────────────────
// isPrivateIPv4
// ──────────────────────────────────────────────────────────────────


describe('isPrivateIPv4 — blocked ranges', () => {
  const blocked: Array<[string, string]> = [
    ['0.0.0.0',          '"current network" 0.0.0.0/8'],
    ['10.0.0.1',         'RFC 1918 10.0.0.0/8'],
    ['10.255.255.255',   'RFC 1918 upper bound'],
    ['100.64.0.0',       'CGNAT 100.64.0.0/10'],
    ['100.127.255.255',  'CGNAT upper bound'],
    ['127.0.0.1',        'loopback 127/8'],
    ['127.0.0.53',       'systemd-resolved'],
    ['169.254.169.254',  'AWS metadata link-local'],
    ['169.254.170.2',    'AWS ECS task metadata'],
    ['169.254.0.1',      'link-local lower bound'],
    ['172.16.0.1',       'RFC 1918 172.16/12 lower'],
    ['172.31.255.255',   'RFC 1918 172.16/12 upper'],
    ['192.0.0.0',        'IETF protocol assignments'],
    ['192.0.2.1',        'TEST-NET-1 docs'],
    ['192.168.1.1',      'RFC 1918 192.168/16'],
    ['198.18.0.0',       'benchmarking 198.18/15'],
    ['198.19.255.255',   'benchmarking upper'],
    ['198.51.100.1',     'TEST-NET-2 docs'],
    ['203.0.113.1',      'TEST-NET-3 docs'],
    ['224.0.0.1',        'multicast'],
    ['239.255.255.255',  'multicast upper'],
    ['240.0.0.0',        'reserved future'],
    ['255.255.255.255',  'broadcast'],
  ];
  it.each(blocked)('blocks %s (%s)', (ip) => {
    expect(isPrivateIPv4(ip)).toBe(true);
  });
});


describe('isPrivateIPv4 — public addresses pass', () => {
  const public_: string[] = [
    '8.8.8.8',           // Google DNS
    '1.1.1.1',           // Cloudflare DNS
    '52.94.0.1',         // AWS public
    '34.0.0.1',          // GCP public
    '172.15.255.255',    // Just below the private 172.16/12
    '172.32.0.0',        // Just above the private 172.16/12
    '169.253.255.255',   // Just below link-local
    '169.255.0.0',       // Just above link-local
    '11.0.0.0',          // Just above RFC 1918 10/8
  ];
  it.each(public_)('passes %s', (ip) => {
    expect(isPrivateIPv4(ip)).toBe(false);
  });
});


describe('isPrivateIPv4 — non-IPv4 input', () => {
  it('returns false for non-IPv4 strings', () => {
    expect(isPrivateIPv4('not-an-ip')).toBe(false);
    expect(isPrivateIPv4('::1')).toBe(false);
    expect(isPrivateIPv4('')).toBe(false);
    expect(isPrivateIPv4('300.0.0.1')).toBe(false);
  });
});


// ──────────────────────────────────────────────────────────────────
// isPrivateIPv6
// ──────────────────────────────────────────────────────────────────


describe('isPrivateIPv6 — blocked ranges', () => {
  const blocked: Array<[string, string]> = [
    ['::1',                  'loopback'],
    ['0:0:0:0:0:0:0:1',      'loopback expanded'],
    ['::',                   'unspecified'],
    ['0:0:0:0:0:0:0:0',      'unspecified expanded'],
    ['fe80::1',              'link-local'],
    ['fe80::abcd:1234',      'link-local with iface'],
    ['fc00::1',              'ULA fc'],
    ['fd00::1',              'ULA fd'],
    ['fdab::1234',           'ULA fd with bytes'],
    ['ff02::1',              'multicast all-nodes'],
    ['ff05::1',              'multicast site-local'],
    ['::ffff:127.0.0.1',     'IPv4-mapped loopback'],
    ['::ffff:10.0.0.1',      'IPv4-mapped RFC 1918'],
    ['::ffff:169.254.169.254', 'IPv4-mapped AWS metadata'],
    ['2001:db8::',           'documentation prefix'],
    ['2001:db8::1',          'documentation prefix populated'],
  ];
  it.each(blocked)('blocks %s (%s)', (ip) => {
    expect(isPrivateIPv6(ip)).toBe(true);
  });
});


describe('isPrivateIPv6 — public addresses pass', () => {
  const public_: string[] = [
    '2606:4700:4700::1111',  // Cloudflare DNS
    '2001:4860:4860::8888',  // Google DNS
    '2620::1',
    '::ffff:8.8.8.8',        // IPv4-mapped public
  ];
  it.each(public_)('passes %s', (ip) => {
    expect(isPrivateIPv6(ip)).toBe(false);
  });
});


describe('isPrivateIPv6 — non-IPv6 input', () => {
  it('returns false for non-IPv6 strings', () => {
    expect(isPrivateIPv6('not-an-ip')).toBe(false);
    expect(isPrivateIPv6('127.0.0.1')).toBe(false);
    expect(isPrivateIPv6('')).toBe(false);
  });
});


// ──────────────────────────────────────────────────────────────────
// isMetadataHostname
// ──────────────────────────────────────────────────────────────────


describe('isMetadataHostname — known services', () => {
  const blocked: string[] = [
    'metadata.google.internal',
    'metadata',
    'instance-data.ec2.internal',
    'instance-data',
    'metadata.azure.internal',
    'metadata.oraclecloud.com',
    'metadata.alibabacloud.com',
    'metadata.platformequinix.com',
    'metadata.packet.net',
    'kubernetes.default.svc',
    'kubernetes.default.svc.cluster.local',
  ];
  it.each(blocked)('blocks %s', (h) => {
    expect(isMetadataHostname(h)).toBe(true);
  });

  it('is case-insensitive', () => {
    expect(isMetadataHostname('METADATA.GOOGLE.INTERNAL')).toBe(true);
    expect(isMetadataHostname('Metadata.Google.Internal')).toBe(true);
  });
});


describe('isMetadataHostname — public hosts pass', () => {
  it.each(['api.openai.com', 'inference.acme.com', 'example.com'])(
    'passes %s',
    (h) => {
      expect(isMetadataHostname(h)).toBe(false);
    },
  );
});


// ──────────────────────────────────────────────────────────────────
// hasReservedTLD
// ──────────────────────────────────────────────────────────────────


describe('hasReservedTLD', () => {
  const blocked: string[] = [
    'localhost',
    'foo.localhost',
    'foo.local',
    'svc.local',
    'service.internal',
    'api.intranet',
    'something.invalid',
    'test.test',
    'foo.example',
    'router.home',
    'host.corp',
    'box.lan',
    'svc.private',
  ];
  it.each(blocked)('blocks %s', (h) => {
    expect(hasReservedTLD(h)).toBe(true);
  });

  const allowed: string[] = [
    'api.example.com',
    'inference.acme.io',
    'm.openai.com',
    'localhost.example.com',  // 'localhost' as a SUBDOMAIN of a public domain is fine
    'corp-example.com',
  ];
  it.each(allowed)('passes %s', (h) => {
    expect(hasReservedTLD(h)).toBe(false);
  });
});


// ──────────────────────────────────────────────────────────────────
// validateExternalUrl — scheme + structural rejections
// ──────────────────────────────────────────────────────────────────


describe('validateExternalUrl — scheme and structure', () => {
  it('rejects non-http(s) schemes', async () => {
    const cases = [
      'file:///etc/passwd',
      'gopher://example.com/foo',
      'data:text/plain,hello',
      'javascript:alert(1)',
      'ftp://example.com/x',
    ];
    for (const u of cases) {
      const err = await catchUnsafeUrlError(validateExternalUrl(u, neverResolve()));
      expect(err.code).toBe('NON_HTTP_SCHEME');
    }
  });

  it('rejects malformed URLs', async () => {
    const err = await catchUnsafeUrlError(
      validateExternalUrl('not a valid url', neverResolve()),
    );
    expect(err.code).toBe('MALFORMED_URL');
  });

  it('rejects URLs that embed credentials (userinfo)', async () => {
    for (const u of [
      'https://user:secret@example.com/predict',
      'https://user@example.com/predict',
      'http://:pw@example.com/x',
    ]) {
      const err = await catchUnsafeUrlError(validateExternalUrl(u, neverResolve()));
      expect(err.code).toBe('USERINFO_PRESENT');
    }
  });

  it('accepts both http and https for the same public host', async () => {
    const resolver = staticResolver({ 'inference.acme.com': ['52.94.0.1'] });
    await expect(
      validateExternalUrl('http://inference.acme.com/predict', { resolver }),
    ).resolves.toBeUndefined();
    await expect(
      validateExternalUrl('https://inference.acme.com/predict', { resolver }),
    ).resolves.toBeUndefined();
  });
});


// ──────────────────────────────────────────────────────────────────
// validateExternalUrl — IP literal rejections
// ──────────────────────────────────────────────────────────────────


describe('validateExternalUrl — IP literal in URL', () => {
  it('blocks AWS metadata IPv4 directly', async () => {
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://169.254.169.254/latest/meta-data/', neverResolve()),
    );
    expect(err.code).toBe('PRIVATE_IP');
  });

  it('blocks loopback IPv4 directly', async () => {
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://127.0.0.1:5432/predict', neverResolve()),
    );
    expect(err.code).toBe('PRIVATE_IP');
  });

  it('blocks IPv6 loopback in bracketed URL', async () => {
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://[::1]:8080/predict', neverResolve()),
    );
    expect(err.code).toBe('PRIVATE_IP');
  });

  it('blocks IPv4-mapped IPv6 loopback (bypass attempt)', async () => {
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://[::ffff:127.0.0.1]/predict', neverResolve()),
    );
    expect(err.code).toBe('PRIVATE_IP');
  });

  it('blocks IPv4-mapped AWS metadata via IPv6 (bypass attempt)', async () => {
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://[::ffff:169.254.169.254]/x', neverResolve()),
    );
    expect(err.code).toBe('PRIVATE_IP');
  });

  it('blocks IPv6 ULA', async () => {
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://[fc00::1]/predict', neverResolve()),
    );
    expect(err.code).toBe('PRIVATE_IP');
  });

  it('passes public IPv4 literal', async () => {
    await expect(
      validateExternalUrl('http://8.8.8.8/predict', neverResolve()),
    ).resolves.toBeUndefined();
  });

  it('passes public IPv6 literal', async () => {
    await expect(
      validateExternalUrl('http://[2606:4700:4700::1111]/predict', neverResolve()),
    ).resolves.toBeUndefined();
  });
});


// ──────────────────────────────────────────────────────────────────
// validateExternalUrl — hostname rejections (cheap path)
// ──────────────────────────────────────────────────────────────────


describe('validateExternalUrl — metadata + reserved TLD shortcuts', () => {
  it('blocks the GCP metadata hostname before any DNS lookup', async () => {
    let dnsCalls = 0;
    const resolver = async () => { dnsCalls += 1; return ['127.0.0.1']; };
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://metadata.google.internal/x', { resolver }),
    );
    expect(err.code).toBe('METADATA_HOST');
    expect(dnsCalls).toBe(0);
  });

  it('blocks .localhost TLD before any DNS lookup', async () => {
    let dnsCalls = 0;
    const resolver = async () => { dnsCalls += 1; return ['127.0.0.1']; };
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://foo.localhost/x', { resolver }),
    );
    expect(err.code).toBe('RESERVED_TLD');
    expect(dnsCalls).toBe(0);
  });

  it('blocks bare "localhost" hostname', async () => {
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://localhost:5432/x', neverResolve()),
    );
    expect(err.code).toBe('RESERVED_TLD');
  });
});


// ──────────────────────────────────────────────────────────────────
// validateExternalUrl — DNS rebinding scenarios
// ──────────────────────────────────────────────────────────────────


describe('validateExternalUrl — DNS resolution', () => {
  it('blocks a hostname that resolves to a private IPv4', async () => {
    // The classic rebind: hostname looks innocuous but maps to 127.0.0.1.
    const resolver = staticResolver({ 'evil.example.com': ['127.0.0.1'] });
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://evil.example.com/predict', { resolver }),
    );
    expect(err.code).toBe('PRIVATE_IP');
    expect(err.message).toContain('127.0.0.1');
  });

  it('blocks a hostname that resolves to AWS metadata IPv4', async () => {
    const resolver = staticResolver({ 'evil.example.com': ['169.254.169.254'] });
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://evil.example.com/x', { resolver }),
    );
    expect(err.code).toBe('PRIVATE_IP');
  });

  it('blocks a hostname that resolves to multiple IPs where ANY is private', async () => {
    // Multi-homed evasion: return a public IP first then sneak a
    // private one in the next slot. Both must be checked.
    const resolver = staticResolver({
      'evil.example.com': ['8.8.8.8', '10.0.0.1'],
    });
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://evil.example.com/x', { resolver }),
    );
    expect(err.code).toBe('PRIVATE_IP');
  });

  it('blocks a hostname that resolves only to a private IPv6', async () => {
    const resolver = staticResolver({ 'v6.example.com': ['fc00::1'] });
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://v6.example.com/x', { resolver }),
    );
    expect(err.code).toBe('PRIVATE_IP');
  });

  it('passes a hostname that resolves only to public IPs', async () => {
    const resolver = staticResolver({
      'inference.acme.com': ['52.94.0.1', '2606:4700:4700::1111'],
    });
    await expect(
      validateExternalUrl('https://inference.acme.com/predict', { resolver }),
    ).resolves.toBeUndefined();
  });

  it('surfaces DNS_FAILURE when the resolver throws', async () => {
    const resolver = async () => {
      throw new Error('NXDOMAIN');
    };
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://nonexistent.example.com/x', { resolver }),
    );
    expect(err.code).toBe('DNS_FAILURE');
    expect(err.message).toContain('NXDOMAIN');
  });

  it('surfaces DNS_FAILURE when the resolver returns zero addresses', async () => {
    const resolver = async () => [];
    const err = await catchUnsafeUrlError(
      validateExternalUrl('http://no-records.example.com/x', { resolver }),
    );
    expect(err.code).toBe('DNS_FAILURE');
    expect(err.message).toContain('zero addresses');
  });
});


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────


/** A resolver that throws if called — used for tests where the URL
 *  should be rejected before any DNS lookup happens. */
function neverResolve(): { resolver: (h: string) => Promise<string[]> } {
  return {
    resolver: async (h) => {
      throw new Error(`unexpected DNS lookup for ${h}`);
    },
  };
}


/** A resolver backed by a static host → IPs map. Unknown hosts throw
 *  to surface bugs (a test shouldn't accidentally rely on DNS). */
function staticResolver(
  map: Record<string, string[]>,
): (h: string) => Promise<string[]> {
  return async (host: string) => {
    if (!(host in map)) {
      throw new Error(`unmocked DNS lookup: ${host}`);
    }
    return map[host]!;
  };
}


async function catchUnsafeUrlError(p: Promise<void>): Promise<UnsafeExternalUrlError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof UnsafeExternalUrlError) return err;
    throw err;
  }
  throw new Error('expected UnsafeExternalUrlError to be thrown');
}
