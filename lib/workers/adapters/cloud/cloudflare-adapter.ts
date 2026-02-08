// lib/workers/adapters/cloud/cloudflare-adapter.ts
/**
 * Cloudflare API Adapter v1.0
 *
 * Handles ALL data extraction from Cloudflare accounts.
 * Unlike DB adapters that discover "tables", this adapter discovers
 * "resources" — the API endpoints the token has access to.
 *
 * PHILOSOPHY:
 * - Probe first: Check what the token CAN access via test calls
 * - Extract everything: For each accessible resource, pull all data
 * - Graceful degradation: 403/404 = no permission, skip silently
 * - Rate-limit aware: Cloudflare is generous (1200 req/5min) but we pace
 *
 * RESOURCE CATEGORIES:
 * ┌──────────────────────────────────────────────────────────┐
 * │ Account-level (no zone needed)                          │
 * │  - Account details & memberships                        │
 * │  - Workers scripts                                      │
 * │  - Workers KV namespaces + keys                         │
 * │  - R2 buckets                                           │
 * │  - Pages projects + deployments                         │
 * │  - D1 databases                                         │
 * │  - Queues                                               │
 * ├──────────────────────────────────────────────────────────┤
 * │ Zone-level (per domain)                                 │
 * │  - Zone config & settings                               │
 * │  - DNS records                                          │
 * │  - Analytics (requests, bandwidth, threats, etc.)       │
 * │  - Firewall rules                                       │
 * │  - Page rules                                           │
 * │  - SSL/TLS settings                                     │
 * │  - Cache settings                                       │
 * ├──────────────────────────────────────────────────────────┤
 * │ User-level                                              │
 * │  - Token details & permissions                          │
 * │  - User info                                            │
 * └──────────────────────────────────────────────────────────┘
 *
 * DEDUPLICATION:
 * - sourceId = cloudflare:{userId}:{resourceType}
 * - Each resource type produces ONE document (overview + details)
 * - Incremental syncs UPDATE the same document
 */

import { workerLogger } from '@/lib/logger';

// ============================================================================
// CONSTANTS
// ============================================================================

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_PAGES = 10; // Max paginated pages per resource

// ============================================================================
// TYPES
// ============================================================================

export interface CloudflareCredentials {
  apiToken: string;
}

export interface CloudflareAccountInfo {
  accountId: string;
  accountName: string;
  email?: string;
  tokenPermissions: string[];
}

/** A "resource" = one category of data we can extract */
export interface CloudflareResource {
  key: string;           // e.g. 'zones', 'workers', 'kv_namespaces'
  name: string;          // Human-readable: 'Zones & Domains'
  scope: 'account' | 'zone' | 'user';
  available: boolean;    // Whether the token grants access
  itemCount?: number;    // How many items discovered
  error?: string;        // If probe failed
}

export interface CloudflareDiscoveryResult {
  account: CloudflareAccountInfo;
  resources: CloudflareResource[];
  totalResourceTypes: number;
  accessibleResourceTypes: number;
}

export interface CloudflareExtractedData {
  resourceKey: string;
  title: string;
  markdown: string;
  itemCount: number;
  metadata: Record<string, any>;
}

// ============================================================================
// HELPER: SAFE FETCH WITH TIMEOUT + AUTH
// ============================================================================

async function cfFetch(
  token: string,
  path: string,
  options: {
    method?: string;
    params?: Record<string, string>;
    timeout?: number;
  } = {}
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  const { method = 'GET', params, timeout = REQUEST_TIMEOUT_MS } = options;

  let url = path.startsWith('http') ? path : `${CF_API_BASE}${path}`;
  if (params) {
    const searchParams = new URLSearchParams(params);
    url += `?${searchParams.toString()}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      if (res.status === 403 || res.status === 401) {
        return { ok: false, status: res.status, data: null, error: 'no_permission' };
      }
      if (res.status === 404) {
        return { ok: false, status: res.status, data: null, error: 'not_found' };
      }
      const body = await res.text().catch(() => '');
      return { ok: false, status: res.status, data: null, error: `HTTP ${res.status}: ${body.substring(0, 200)}` };
    }

    const json = await res.json();
    return { ok: true, status: res.status, data: json };
  } catch (err: any) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      return { ok: false, status: 0, data: null, error: 'timeout' };
    }
    return { ok: false, status: 0, data: null, error: err.message };
  }
}

/**
 * Paginated fetch — collects all pages of a paginated CF endpoint
 */
async function cfFetchAll(
  token: string,
  path: string,
  params: Record<string, string> = {}
): Promise<any[]> {
  const allResults: any[] = [];
  let page = 1;

  while (page <= MAX_PAGES) {
    const res = await cfFetch(token, path, {
      params: { ...params, page: String(page), per_page: '50' },
    });
    if (!res.ok || !res.data?.result) break;

    const results = res.data.result;
    if (!Array.isArray(results) || results.length === 0) break;

    allResults.push(...results);

    const totalPages = res.data.result_info?.total_pages || 1;
    if (page >= totalPages) break;
    page++;
  }

  return allResults;
}

// ============================================================================
// CLOUDFLARE ADAPTER
// ============================================================================

export class CloudflareAdapter {
  private token: string = '';
  private accountId: string = '';
  private accountName: string = '';
  private email: string = '';
  private zones: Array<{ id: string; name: string; status: string }> = [];

  // ==========================================================================
  // CONNECTION
  // ==========================================================================

  async connect(credentials: CloudflareCredentials): Promise<void> {
    this.token = credentials.apiToken;

    // Verify token
    const verify = await cfFetch(this.token, '/user/tokens/verify');
    if (!verify.ok) {
      throw new Error(`Token verification failed: ${verify.error}`);
    }

    // Get user info
    const userRes = await cfFetch(this.token, '/user');
    if (userRes.ok) {
      this.email = userRes.data.result?.email || '';
    }

    // Get accounts (the token may have access to multiple)
    const accountsRes = await cfFetch(this.token, '/accounts', {
      params: { page: '1', per_page: '10' },
    });
    if (accountsRes.ok && accountsRes.data.result?.length > 0) {
      // Use first account
      this.accountId = accountsRes.data.result[0].id;
      this.accountName = accountsRes.data.result[0].name;
    }

    workerLogger.info({
      email: this.email,
      accountId: this.accountId,
      accountName: this.accountName,
    }, '✅ [Cloudflare] Connected');
  }

  disconnect(): void {
    this.token = '';
    this.accountId = '';
    this.zones = [];
  }

  // ==========================================================================
  // DISCOVERY — Probe what the token can access
  // ==========================================================================

  async discover(): Promise<CloudflareDiscoveryResult> {
    const resources: CloudflareResource[] = [];

    // ── 1. ZONES (always probe first — many permissions are zone-scoped) ──
    const zonesRes = await cfFetchAll(this.token, '/zones');
    this.zones = zonesRes.map(z => ({ id: z.id, name: z.name, status: z.status }));

    resources.push({
      key: 'zones',
      name: 'Zones & Domains',
      scope: 'zone',
      available: this.zones.length > 0,
      itemCount: this.zones.length,
    });

    // ── 2. DNS RECORDS (per zone) ──
    if (this.zones.length > 0) {
      const dnsProbe = await cfFetch(this.token, `/zones/${this.zones[0].id}/dns_records`, {
        params: { per_page: '1' },
      });
      resources.push({
        key: 'dns_records',
        name: 'DNS Records',
        scope: 'zone',
        available: dnsProbe.ok,
        error: dnsProbe.ok ? undefined : dnsProbe.error,
      });
    }

    // ── 3. ZONE ANALYTICS (per zone) ──
    if (this.zones.length > 0) {
      const analyticsProbe = await cfFetch(this.token,
        `/zones/${this.zones[0].id}/analytics/dashboard`, {
          params: { since: '-1440', continuous: 'true' },
        }
      );
      resources.push({
        key: 'zone_analytics',
        name: 'Zone Analytics (Traffic, Requests, Bandwidth)',
        scope: 'zone',
        available: analyticsProbe.ok,
        error: analyticsProbe.ok ? undefined : analyticsProbe.error,
      });
    }

    // ── 4. FIREWALL RULES (per zone) ──
    if (this.zones.length > 0) {
      const fwProbe = await cfFetch(this.token,
        `/zones/${this.zones[0].id}/firewall/rules`, {
          params: { per_page: '1' },
        }
      );
      resources.push({
        key: 'firewall_rules',
        name: 'Firewall Rules',
        scope: 'zone',
        available: fwProbe.ok,
        error: fwProbe.ok ? undefined : fwProbe.error,
      });
    }

    // ── 5. PAGE RULES (per zone) ──
    if (this.zones.length > 0) {
      const prProbe = await cfFetch(this.token,
        `/zones/${this.zones[0].id}/pagerules`, {
          params: { per_page: '1' },
        }
      );
      resources.push({
        key: 'page_rules',
        name: 'Page Rules',
        scope: 'zone',
        available: prProbe.ok,
        error: prProbe.ok ? undefined : prProbe.error,
      });
    }

    // ── 6. SSL/TLS (per zone) ──
    if (this.zones.length > 0) {
      const sslProbe = await cfFetch(this.token,
        `/zones/${this.zones[0].id}/ssl/verification`
      );
      resources.push({
        key: 'ssl_settings',
        name: 'SSL/TLS Certificates & Settings',
        scope: 'zone',
        available: sslProbe.ok,
        error: sslProbe.ok ? undefined : sslProbe.error,
      });
    }

    // ── ACCOUNT-LEVEL RESOURCES (need accountId) ──
    if (this.accountId) {
      // 7. Workers Scripts
      const workersProbe = await cfFetch(this.token,
        `/accounts/${this.accountId}/workers/scripts`
      );
      resources.push({
        key: 'workers',
        name: 'Workers Scripts',
        scope: 'account',
        available: workersProbe.ok,
        itemCount: workersProbe.ok ? (workersProbe.data.result?.length || 0) : undefined,
        error: workersProbe.ok ? undefined : workersProbe.error,
      });

      // 8. Workers KV Namespaces
      const kvProbe = await cfFetch(this.token,
        `/accounts/${this.accountId}/storage/kv/namespaces`
      );
      resources.push({
        key: 'kv_namespaces',
        name: 'Workers KV Namespaces',
        scope: 'account',
        available: kvProbe.ok,
        itemCount: kvProbe.ok ? (kvProbe.data.result?.length || 0) : undefined,
        error: kvProbe.ok ? undefined : kvProbe.error,
      });

      // 9. R2 Buckets
      const r2Probe = await cfFetch(this.token,
        `/accounts/${this.accountId}/r2/buckets`
      );
      resources.push({
        key: 'r2_buckets',
        name: 'R2 Storage Buckets',
        scope: 'account',
        available: r2Probe.ok,
        itemCount: r2Probe.ok ? (r2Probe.data.result?.buckets?.length || r2Probe.data.result?.length || 0) : undefined,
        error: r2Probe.ok ? undefined : r2Probe.error,
      });

      // 10. Pages Projects
      const pagesProbe = await cfFetch(this.token,
        `/accounts/${this.accountId}/pages/projects`
      );
      resources.push({
        key: 'pages_projects',
        name: 'Cloudflare Pages Projects',
        scope: 'account',
        available: pagesProbe.ok,
        itemCount: pagesProbe.ok ? (pagesProbe.data.result?.length || 0) : undefined,
        error: pagesProbe.ok ? undefined : pagesProbe.error,
      });

      // 11. D1 Databases
      const d1Probe = await cfFetch(this.token,
        `/accounts/${this.accountId}/d1/database`
      );
      resources.push({
        key: 'd1_databases',
        name: 'D1 Databases',
        scope: 'account',
        available: d1Probe.ok,
        itemCount: d1Probe.ok ? (d1Probe.data.result?.length || 0) : undefined,
        error: d1Probe.ok ? undefined : d1Probe.error,
      });

      // 12. Queues
      const queuesProbe = await cfFetch(this.token,
        `/accounts/${this.accountId}/queues`
      );
      resources.push({
        key: 'queues',
        name: 'Cloudflare Queues',
        scope: 'account',
        available: queuesProbe.ok,
        itemCount: queuesProbe.ok ? (queuesProbe.data.result?.length || 0) : undefined,
        error: queuesProbe.ok ? undefined : queuesProbe.error,
      });

      // 13. Durable Objects
      const doProbe = await cfFetch(this.token,
        `/accounts/${this.accountId}/workers/durable_objects/namespaces`
      );
      resources.push({
        key: 'durable_objects',
        name: 'Durable Objects Namespaces',
        scope: 'account',
        available: doProbe.ok,
        itemCount: doProbe.ok ? (doProbe.data.result?.length || 0) : undefined,
        error: doProbe.ok ? undefined : doProbe.error,
      });
    }

    const accessible = resources.filter(r => r.available);

    workerLogger.info({
      totalProbed: resources.length,
      accessible: accessible.length,
      zones: this.zones.length,
      accountId: this.accountId,
    }, '🔍 [Cloudflare] Discovery complete');

    return {
      account: {
        accountId: this.accountId,
        accountName: this.accountName,
        email: this.email,
        tokenPermissions: accessible.map(r => r.key),
      },
      resources,
      totalResourceTypes: resources.length,
      accessibleResourceTypes: accessible.length,
    };
  }

  // ==========================================================================
  // FULL EXTRACTION — Pull all data from accessible resources
  // ==========================================================================

  async extractAll(resources: CloudflareResource[]): Promise<CloudflareExtractedData[]> {
    const results: CloudflareExtractedData[] = [];
    const accessible = resources.filter(r => r.available);

    for (const resource of accessible) {
      try {
        const data = await this.extractResource(resource.key);
        if (data) results.push(data);
      } catch (err: any) {
        workerLogger.warn({
          resource: resource.key,
          error: err.message?.substring(0, 150),
        }, `⚠️ [Cloudflare] Failed to extract ${resource.key}`);
      }
    }

    // Always generate an account overview document
    results.unshift(this.generateAccountOverview(resources));

    return results;
  }

  // ==========================================================================
  // RESOURCE EXTRACTORS
  // ==========================================================================

  private async extractResource(key: string): Promise<CloudflareExtractedData | null> {
    switch (key) {
      case 'zones': return this.extractZones();
      case 'dns_records': return this.extractDnsRecords();
      case 'zone_analytics': return this.extractZoneAnalytics();
      case 'firewall_rules': return this.extractFirewallRules();
      case 'page_rules': return this.extractPageRules();
      case 'ssl_settings': return this.extractSslSettings();
      case 'workers': return this.extractWorkers();
      case 'kv_namespaces': return this.extractKvNamespaces();
      case 'r2_buckets': return this.extractR2Buckets();
      case 'pages_projects': return this.extractPagesProjects();
      case 'd1_databases': return this.extractD1Databases();
      case 'queues': return this.extractQueues();
      case 'durable_objects': return this.extractDurableObjects();
      default: return null;
    }
  }

  // ── ZONES ──────────────────────────────────────────────────────────────────

  private async extractZones(): Promise<CloudflareExtractedData> {
    const zones = await cfFetchAll(this.token, '/zones');
    const lines = ['# Cloudflare Zones (Domains)', ''];

    for (const z of zones) {
      lines.push(`## ${z.name}`);
      lines.push(`- **ID:** ${z.id}`);
      lines.push(`- **Status:** ${z.status}`);
      lines.push(`- **Plan:** ${z.plan?.name || 'Unknown'}`);
      lines.push(`- **Type:** ${z.type || 'full'}`);
      lines.push(`- **Name Servers:** ${(z.name_servers || []).join(', ')}`);
      lines.push(`- **Created:** ${z.created_on || 'Unknown'}`);
      lines.push(`- **Modified:** ${z.modified_on || 'Unknown'}`);
      if (z.meta) {
        lines.push(`- **SSL Enabled:** ${z.meta.ssl_status || 'unknown'}`);
        lines.push(`- **CDN Only:** ${z.meta.cdn_only ?? 'unknown'}`);
        lines.push(`- **Page Rule Quota:** ${z.meta.page_rule_quota ?? 'unknown'}`);
      }
      lines.push('');
    }

    return {
      resourceKey: 'zones',
      title: 'Zones & Domains',
      markdown: lines.join('\n'),
      itemCount: zones.length,
      metadata: { zones: zones.map(z => ({ id: z.id, name: z.name, status: z.status })) },
    };
  }

  // ── DNS RECORDS ────────────────────────────────────────────────────────────

  private async extractDnsRecords(): Promise<CloudflareExtractedData> {
    const lines = ['# DNS Records', ''];
    let totalRecords = 0;

    for (const zone of this.zones) {
      const records = await cfFetchAll(this.token, `/zones/${zone.id}/dns_records`);
      if (records.length === 0) continue;

      lines.push(`## ${zone.name} (${records.length} records)`);
      lines.push('');

      // Group by type
      const byType = new Map<string, any[]>();
      for (const r of records) {
        const arr = byType.get(r.type) || [];
        arr.push(r);
        byType.set(r.type, arr);
      }

      for (const [type, recs] of byType) {
        lines.push(`### ${type} Records (${recs.length})`);
        for (const r of recs.slice(0, 50)) {
          const proxied = r.proxied ? ' 🟠 proxied' : ' ⚪ DNS only';
          lines.push(`- **${r.name}** → ${r.content} (TTL: ${r.ttl === 1 ? 'auto' : r.ttl}${proxied})`);
        }
        if (recs.length > 50) lines.push(`  _(... and ${recs.length - 50} more)_`);
        lines.push('');
      }

      totalRecords += records.length;
    }

    return {
      resourceKey: 'dns_records',
      title: 'DNS Records',
      markdown: lines.join('\n'),
      itemCount: totalRecords,
      metadata: { zones_scanned: this.zones.length, total_records: totalRecords },
    };
  }

  // ── ZONE ANALYTICS ─────────────────────────────────────────────────────────

  private async extractZoneAnalytics(): Promise<CloudflareExtractedData> {
    const lines = ['# Zone Analytics (Last 24 Hours)', ''];

    for (const zone of this.zones) {
      const res = await cfFetch(this.token,
        `/zones/${zone.id}/analytics/dashboard`, {
          params: { since: '-1440', continuous: 'true' },
        }
      );
      if (!res.ok || !res.data?.result) continue;

      const totals = res.data.result.totals;
      if (!totals) continue;

      lines.push(`## ${zone.name}`);
      lines.push('');

      // Requests
      if (totals.requests) {
        lines.push(`### Requests`);
        lines.push(`- **Total:** ${(totals.requests.all || 0).toLocaleString()}`);
        lines.push(`- **Cached:** ${(totals.requests.cached || 0).toLocaleString()}`);
        lines.push(`- **Uncached:** ${(totals.requests.uncached || 0).toLocaleString()}`);
        if (totals.requests.ssl) {
          lines.push(`- **HTTPS:** ${(totals.requests.ssl?.encrypted || 0).toLocaleString()}`);
          lines.push(`- **HTTP:** ${(totals.requests.ssl?.unencrypted || 0).toLocaleString()}`);
        }
        if (totals.requests.http_status) {
          const statuses = Object.entries(totals.requests.http_status)
            .sort(([, a]: any, [, b]: any) => b - a)
            .slice(0, 10)
            .map(([code, count]) => `${code}: ${(count as number).toLocaleString()}`)
            .join(', ');
          lines.push(`- **Status Codes:** ${statuses}`);
        }
        if (totals.requests.country) {
          const countries = Object.entries(totals.requests.country)
            .sort(([, a]: any, [, b]: any) => b - a)
            .slice(0, 10)
            .map(([c, count]) => `${c}: ${(count as number).toLocaleString()}`)
            .join(', ');
          lines.push(`- **Top Countries:** ${countries}`);
        }
        lines.push('');
      }

      // Bandwidth
      if (totals.bandwidth) {
        lines.push(`### Bandwidth`);
        const formatBytes = (b: number) => {
          if (b > 1e9) return `${(b / 1e9).toFixed(2)} GB`;
          if (b > 1e6) return `${(b / 1e6).toFixed(2)} MB`;
          if (b > 1e3) return `${(b / 1e3).toFixed(2)} KB`;
          return `${b} B`;
        };
        lines.push(`- **Total:** ${formatBytes(totals.bandwidth.all || 0)}`);
        lines.push(`- **Cached:** ${formatBytes(totals.bandwidth.cached || 0)}`);
        lines.push(`- **Uncached:** ${formatBytes(totals.bandwidth.uncached || 0)}`);
        lines.push('');
      }

      // Threats
      if (totals.threats) {
        lines.push(`### Threats`);
        lines.push(`- **Total Threats:** ${(totals.threats.all || 0).toLocaleString()}`);
        if (totals.threats.type && Object.keys(totals.threats.type).length > 0) {
          const types = Object.entries(totals.threats.type)
            .map(([t, count]) => `${t}: ${(count as number).toLocaleString()}`)
            .join(', ');
          lines.push(`- **Types:** ${types}`);
        }
        if (totals.threats.country && Object.keys(totals.threats.country).length > 0) {
          const threatCountries = Object.entries(totals.threats.country)
            .sort(([, a]: any, [, b]: any) => b - a)
            .slice(0, 5)
            .map(([c, count]) => `${c}: ${(count as number).toLocaleString()}`)
            .join(', ');
          lines.push(`- **Top Threat Origins:** ${threatCountries}`);
        }
        lines.push('');
      }

      // Pageviews
      if (totals.pageviews) {
        lines.push(`### Pageviews`);
        lines.push(`- **Total:** ${(totals.pageviews.all || 0).toLocaleString()}`);
        if (totals.pageviews.search_engine) {
          const engines = Object.entries(totals.pageviews.search_engine)
            .filter(([, count]) => (count as number) > 0)
            .map(([e, count]) => `${e}: ${(count as number).toLocaleString()}`)
            .join(', ');
          if (engines) lines.push(`- **Search Engines:** ${engines}`);
        }
        lines.push('');
      }

      // Uniques
      if (totals.uniques) {
        lines.push(`### Unique Visitors`);
        lines.push(`- **Total:** ${(totals.uniques.all || 0).toLocaleString()}`);
        lines.push('');
      }
    }

    return {
      resourceKey: 'zone_analytics',
      title: 'Zone Analytics',
      markdown: lines.join('\n'),
      itemCount: this.zones.length,
      metadata: { period: 'last_24h', zones_scanned: this.zones.length },
    };
  }

  // ── FIREWALL RULES ─────────────────────────────────────────────────────────

  private async extractFirewallRules(): Promise<CloudflareExtractedData> {
    const lines = ['# Firewall Rules', ''];
    let totalRules = 0;

    for (const zone of this.zones) {
      const rules = await cfFetchAll(this.token, `/zones/${zone.id}/firewall/rules`);
      if (rules.length === 0) continue;

      lines.push(`## ${zone.name} (${rules.length} rules)`);
      for (const r of rules) {
        lines.push(`- **${r.description || 'Unnamed'}** — Action: ${r.action}, Priority: ${r.priority || 'auto'}`);
        if (r.filter?.expression) {
          lines.push(`  Expression: \`${r.filter.expression.substring(0, 200)}\``);
        }
      }
      lines.push('');
      totalRules += rules.length;
    }

    if (totalRules === 0) lines.push('_No firewall rules configured._');

    return {
      resourceKey: 'firewall_rules',
      title: 'Firewall Rules',
      markdown: lines.join('\n'),
      itemCount: totalRules,
      metadata: { total_rules: totalRules },
    };
  }

  // ── PAGE RULES ─────────────────────────────────────────────────────────────

  private async extractPageRules(): Promise<CloudflareExtractedData> {
    const lines = ['# Page Rules', ''];
    let totalRules = 0;

    for (const zone of this.zones) {
      const rules = await cfFetchAll(this.token, `/zones/${zone.id}/pagerules`);
      if (rules.length === 0) continue;

      lines.push(`## ${zone.name} (${rules.length} rules)`);
      for (const r of rules) {
        lines.push(`- **Target:** ${r.targets?.[0]?.constraint?.value || 'Unknown'}`);
        lines.push(`  **Status:** ${r.status} | **Priority:** ${r.priority}`);
        if (r.actions?.length > 0) {
          const actions = r.actions.map((a: any) => `${a.id}=${JSON.stringify(a.value).substring(0, 100)}`).join(', ');
          lines.push(`  **Actions:** ${actions}`);
        }
      }
      lines.push('');
      totalRules += rules.length;
    }

    if (totalRules === 0) lines.push('_No page rules configured._');

    return {
      resourceKey: 'page_rules',
      title: 'Page Rules',
      markdown: lines.join('\n'),
      itemCount: totalRules,
      metadata: { total_rules: totalRules },
    };
  }

  // ── SSL/TLS SETTINGS ──────────────────────────────────────────────────────

  private async extractSslSettings(): Promise<CloudflareExtractedData> {
    const lines = ['# SSL/TLS Certificates & Settings', ''];

    for (const zone of this.zones) {
      lines.push(`## ${zone.name}`);

      // SSL Verification
      const sslRes = await cfFetch(this.token, `/zones/${zone.id}/ssl/verification`);
      if (sslRes.ok && sslRes.data.result) {
        const certs = sslRes.data.result;
        lines.push(`### Certificates (${certs.length})`);
        for (const c of certs) {
          lines.push(`- **${c.hostname || c.certificate_authority || 'Unknown'}** — Status: ${c.certificate_status || c.status || 'unknown'}, Method: ${c.validation_method || 'auto'}`);
        }
      }

      // SSL Settings
      const settingsRes = await cfFetch(this.token, `/zones/${zone.id}/settings/ssl`);
      if (settingsRes.ok && settingsRes.data.result) {
        lines.push(`### Settings`);
        lines.push(`- **SSL Mode:** ${settingsRes.data.result.value || 'unknown'}`);
      }

      const httpsRes = await cfFetch(this.token, `/zones/${zone.id}/settings/always_use_https`);
      if (httpsRes.ok && httpsRes.data.result) {
        lines.push(`- **Always Use HTTPS:** ${httpsRes.data.result.value || 'unknown'}`);
      }

      const minTlsRes = await cfFetch(this.token, `/zones/${zone.id}/settings/min_tls_version`);
      if (minTlsRes.ok && minTlsRes.data.result) {
        lines.push(`- **Min TLS Version:** ${minTlsRes.data.result.value || 'unknown'}`);
      }

      lines.push('');
    }

    return {
      resourceKey: 'ssl_settings',
      title: 'SSL/TLS Settings',
      markdown: lines.join('\n'),
      itemCount: this.zones.length,
      metadata: { zones_scanned: this.zones.length },
    };
  }

  // ── WORKERS SCRIPTS ────────────────────────────────────────────────────────

  private async extractWorkers(): Promise<CloudflareExtractedData> {
    const lines = ['# Workers Scripts', ''];

    const scripts = await cfFetchAll(this.token,
      `/accounts/${this.accountId}/workers/scripts`
    );

    if (scripts.length === 0) {
      lines.push('_No Workers scripts deployed._');
    }

    for (const s of scripts) {
      lines.push(`## ${s.id}`);
      lines.push(`- **Created:** ${s.created_on || 'Unknown'}`);
      lines.push(`- **Modified:** ${s.modified_on || 'Unknown'}`);
      lines.push(`- **Compatibility Date:** ${s.compatibility_date || 'not set'}`);
      if (s.usage_model) lines.push(`- **Usage Model:** ${s.usage_model}`);
      if (s.handlers?.length) lines.push(`- **Handlers:** ${s.handlers.join(', ')}`);
      if (s.logpush !== undefined) lines.push(`- **Logpush:** ${s.logpush}`);
      if (s.last_deployed_from) lines.push(`- **Last Deployed From:** ${s.last_deployed_from}`);
      if (s.placement?.mode) lines.push(`- **Placement:** ${s.placement.mode}`);
      lines.push('');

      // Try to get routes for this worker
      const routesRes = await cfFetch(this.token,
        `/accounts/${this.accountId}/workers/scripts/${s.id}/routes`
      );
      if (routesRes.ok && routesRes.data.result?.length > 0) {
        lines.push(`### Routes`);
        for (const r of routesRes.data.result) {
          lines.push(`- ${r.pattern}`);
        }
        lines.push('');
      }

      // Try to get custom domains
      const domainsRes = await cfFetch(this.token,
        `/accounts/${this.accountId}/workers/scripts/${s.id}/custom-domains`
      );
      if (domainsRes.ok && domainsRes.data.result?.length > 0) {
        lines.push(`### Custom Domains`);
        for (const d of domainsRes.data.result) {
          lines.push(`- ${d.hostname} (${d.service})`);
        }
        lines.push('');
      }
    }

    return {
      resourceKey: 'workers',
      title: 'Workers Scripts',
      markdown: lines.join('\n'),
      itemCount: scripts.length,
      metadata: { total_scripts: scripts.length },
    };
  }

  // ── KV NAMESPACES ──────────────────────────────────────────────────────────

  private async extractKvNamespaces(): Promise<CloudflareExtractedData> {
    const lines = ['# Workers KV Namespaces', ''];

    const namespaces = await cfFetchAll(this.token,
      `/accounts/${this.accountId}/storage/kv/namespaces`
    );

    if (namespaces.length === 0) {
      lines.push('_No KV namespaces found._');
    }

    for (const ns of namespaces) {
      lines.push(`## ${ns.title}`);
      lines.push(`- **ID:** ${ns.id}`);

      // List keys (first 100)
      const keysRes = await cfFetch(this.token,
        `/accounts/${this.accountId}/storage/kv/namespaces/${ns.id}/keys`, {
          params: { limit: '100' },
        }
      );
      if (keysRes.ok && keysRes.data.result?.length > 0) {
        const keys = keysRes.data.result;
        lines.push(`- **Keys (${keys.length}${keysRes.data.result_info?.count > 100 ? '+' : ''}):**`);
        for (const k of keys.slice(0, 50)) {
          const expStr = k.expiration ? ` (expires: ${new Date(k.expiration * 1000).toISOString()})` : '';
          lines.push(`  - \`${k.name}\`${expStr}`);
        }
        if (keys.length > 50) lines.push(`  _(... and ${keys.length - 50} more)_`);
      } else {
        lines.push(`- **Keys:** 0 (empty)`);
      }
      lines.push('');
    }

    return {
      resourceKey: 'kv_namespaces',
      title: 'KV Namespaces',
      markdown: lines.join('\n'),
      itemCount: namespaces.length,
      metadata: { total_namespaces: namespaces.length },
    };
  }

  // ── R2 BUCKETS ─────────────────────────────────────────────────────────────

  private async extractR2Buckets(): Promise<CloudflareExtractedData> {
    const lines = ['# R2 Storage Buckets', ''];

    const res = await cfFetch(this.token,
      `/accounts/${this.accountId}/r2/buckets`
    );

    const buckets = res.ok ? (res.data.result?.buckets || res.data.result || []) : [];

    if (buckets.length === 0) {
      lines.push('_No R2 buckets found._');
    }

    for (const b of buckets) {
      lines.push(`## ${b.name}`);
      lines.push(`- **Location:** ${b.location || 'auto'}`);
      lines.push(`- **Created:** ${b.creation_date || 'Unknown'}`);
      if (b.storage_class) lines.push(`- **Storage Class:** ${b.storage_class}`);
      lines.push('');
    }

    return {
      resourceKey: 'r2_buckets',
      title: 'R2 Buckets',
      markdown: lines.join('\n'),
      itemCount: buckets.length,
      metadata: { total_buckets: buckets.length },
    };
  }

  // ── PAGES PROJECTS ─────────────────────────────────────────────────────────

  private async extractPagesProjects(): Promise<CloudflareExtractedData> {
    const lines = ['# Cloudflare Pages Projects', ''];

    const projects = await cfFetchAll(this.token,
      `/accounts/${this.accountId}/pages/projects`
    );

    if (projects.length === 0) {
      lines.push('_No Pages projects found._');
    }

    for (const p of projects) {
      lines.push(`## ${p.name}`);
      lines.push(`- **Subdomain:** ${p.subdomain || `${p.name}.pages.dev`}`);
      lines.push(`- **Created:** ${p.created_on || 'Unknown'}`);
      lines.push(`- **Production Branch:** ${p.production_branch || 'main'}`);
      if (p.source?.type) {
        lines.push(`- **Source:** ${p.source.type} (${p.source.config?.owner}/${p.source.config?.repo_name || 'unknown'})`);
      }
      if (p.latest_deployment) {
        const d = p.latest_deployment;
        lines.push(`- **Latest Deployment:** ${d.url || 'unknown'}`);
        lines.push(`  - Deployed: ${d.created_on || 'Unknown'}`);
        lines.push(`  - Environment: ${d.environment || 'production'}`);
        lines.push(`  - Branch: ${d.deployment_trigger?.metadata?.branch || 'unknown'}`);
        lines.push(`  - Commit: ${d.deployment_trigger?.metadata?.commit_message?.substring(0, 100) || 'unknown'}`);
      }
      if (p.domains?.length > 0) {
        lines.push(`- **Custom Domains:** ${p.domains.join(', ')}`);
      }
      lines.push('');
    }

    return {
      resourceKey: 'pages_projects',
      title: 'Pages Projects',
      markdown: lines.join('\n'),
      itemCount: projects.length,
      metadata: { total_projects: projects.length },
    };
  }

  // ── D1 DATABASES ───────────────────────────────────────────────────────────

  private async extractD1Databases(): Promise<CloudflareExtractedData> {
    const lines = ['# D1 Databases', ''];

    const dbs = await cfFetchAll(this.token,
      `/accounts/${this.accountId}/d1/database`
    );

    if (dbs.length === 0) {
      lines.push('_No D1 databases found._');
    }

    for (const db of dbs) {
      lines.push(`## ${db.name}`);
      lines.push(`- **UUID:** ${db.uuid}`);
      lines.push(`- **Version:** ${db.version || 'unknown'}`);
      lines.push(`- **Created:** ${db.created_at || 'Unknown'}`);
      if (db.file_size) lines.push(`- **Size:** ${(db.file_size / 1024).toFixed(2)} KB`);
      if (db.num_tables !== undefined) lines.push(`- **Tables:** ${db.num_tables}`);
      lines.push('');
    }

    return {
      resourceKey: 'd1_databases',
      title: 'D1 Databases',
      markdown: lines.join('\n'),
      itemCount: dbs.length,
      metadata: { total_databases: dbs.length },
    };
  }

  // ── QUEUES ─────────────────────────────────────────────────────────────────

  private async extractQueues(): Promise<CloudflareExtractedData> {
    const lines = ['# Cloudflare Queues', ''];

    const res = await cfFetch(this.token,
      `/accounts/${this.accountId}/queues`
    );
    const queues = res.ok ? (res.data.result || []) : [];

    if (queues.length === 0) {
      lines.push('_No Queues found._');
    }

    for (const q of queues) {
      lines.push(`## ${q.queue_name || q.name}`);
      lines.push(`- **ID:** ${q.queue_id || q.id}`);
      lines.push(`- **Created:** ${q.created_on || 'Unknown'}`);
      if (q.producers?.length) {
        lines.push(`- **Producers:** ${q.producers.map((p: any) => p.script || p.service).join(', ')}`);
      }
      if (q.consumers?.length) {
        lines.push(`- **Consumers:** ${q.consumers.map((c: any) => c.script || c.service).join(', ')}`);
      }
      lines.push('');
    }

    return {
      resourceKey: 'queues',
      title: 'Queues',
      markdown: lines.join('\n'),
      itemCount: queues.length,
      metadata: { total_queues: queues.length },
    };
  }

  // ── DURABLE OBJECTS ────────────────────────────────────────────────────────

  private async extractDurableObjects(): Promise<CloudflareExtractedData> {
    const lines = ['# Durable Objects Namespaces', ''];

    const namespaces = await cfFetchAll(this.token,
      `/accounts/${this.accountId}/workers/durable_objects/namespaces`
    );

    if (namespaces.length === 0) {
      lines.push('_No Durable Objects namespaces found._');
    }

    for (const ns of namespaces) {
      lines.push(`## ${ns.name}`);
      lines.push(`- **ID:** ${ns.id}`);
      lines.push(`- **Class:** ${ns.class || 'Unknown'}`);
      lines.push(`- **Script:** ${ns.script || 'Unknown'}`);
      if (ns.environment) lines.push(`- **Environment:** ${ns.environment}`);
      lines.push('');
    }

    return {
      resourceKey: 'durable_objects',
      title: 'Durable Objects',
      markdown: lines.join('\n'),
      itemCount: namespaces.length,
      metadata: { total_namespaces: namespaces.length },
    };
  }

  // ==========================================================================
  // ACCOUNT OVERVIEW DOCUMENT
  // ==========================================================================

  private generateAccountOverview(resources: CloudflareResource[]): CloudflareExtractedData {
    const accessible = resources.filter(r => r.available);
    const denied = resources.filter(r => !r.available);

    const lines = [
      '# Cloudflare Account Overview',
      '',
      `**Account:** ${this.accountName || 'Unknown'}`,
      `**Account ID:** ${this.accountId || 'Unknown'}`,
      `**Email:** ${this.email || 'Unknown'}`,
      `**Extracted At:** ${new Date().toISOString()}`,
      '',
      `## Accessible Resources (${accessible.length}/${resources.length})`,
      '',
    ];

    for (const r of accessible) {
      const count = r.itemCount !== undefined ? ` — ${r.itemCount} items` : '';
      lines.push(`- ✅ **${r.name}**${count}`);
    }

    if (denied.length > 0) {
      lines.push('');
      lines.push(`## Denied Resources (${denied.length})`);
      lines.push('');
      for (const r of denied) {
        lines.push(`- ❌ **${r.name}** — ${r.error || 'No permission'}`);
      }
    }

    lines.push('');
    lines.push(`## Infrastructure Summary`);
    lines.push(`- **Domains/Zones:** ${this.zones.length}`);
    lines.push(`- **Active Zones:** ${this.zones.filter(z => z.status === 'active').length}`);

    return {
      resourceKey: 'account_overview',
      title: 'Account Overview',
      markdown: lines.join('\n'),
      itemCount: resources.length,
      metadata: {
        accountId: this.accountId,
        accountName: this.accountName,
        accessible_count: accessible.length,
        denied_count: denied.length,
        zones_count: this.zones.length,
      },
    };
  }
}

export default CloudflareAdapter;