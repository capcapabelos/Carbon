// lib/workers/adapters/cloud/hubspot-adapter.ts
/**
 * HubSpot API Adapter v1.0
 *
 * Extracts ALL accessible data from a HubSpot account via Private App Token.
 * Like the Cloudflare adapter, probes permissions first, then pulls everything.
 *
 * HUBSPOT API SURFACE:
 * ┌──────────────────────────────────────────────────────────────────┐
 * │ CRM Objects (v3)                                                │
 * │  - Contacts (people, leads)                                     │
 * │  - Companies (organizations)                                    │
 * │  - Deals (sales pipeline opportunities)                         │
 * │  - Tickets (support issues)                                     │
 * │  - Line Items (products in deals)                               │
 * │  - Products (catalog)                                           │
 * ├──────────────────────────────────────────────────────────────────┤
 * │ CRM Infrastructure                                              │
 * │  - Pipelines & Stages (sales + tickets)                         │
 * │  - Owners (sales reps / agents)                                 │
 * │  - Properties (custom fields per object)                        │
 * │  - Lists (smart & static contact/deal lists)                    │
 * ├──────────────────────────────────────────────────────────────────┤
 * │ Engagement / Activity                                           │
 * │  - Engagements: emails, calls, meetings, notes, tasks           │
 * │  - Email Events (opens, clicks, bounces — marketing scope)      │
 * ├──────────────────────────────────────────────────────────────────┤
 * │ Account                                                         │
 * │  - Account info (portal ID, timezone, currency)                 │
 * │  - Users / Teams                                                │
 * └──────────────────────────────────────────────────────────────────┘
 *
 * RATE LIMITS:
 * Private App Token: 500 requests / 10 seconds — very generous.
 * We pace with small delays between heavy extractors.
 *
 * DEDUPLICATION: sourceId = hubspot:{userId}:{resourceKey}
 */

import { workerLogger } from '@/lib/logger';

// ============================================================================
// CONSTANTS
// ============================================================================

const HS_API_BASE = 'https://api.hubapi.com';
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_PAGES = 20;           // Max paginated fetches per resource
const CRM_PAGE_SIZE = 100;      // HubSpot CRM max per_page

// ============================================================================
// TYPES
// ============================================================================

export interface HubSpotCredentials {
  appToken?: string;
  apiKey?: string;
}

export interface HubSpotAccountInfo {
  portalId: number;
  accountType: string;
  timeZone: string;
  currency: string;
  companyCurrency: string;
}

export interface HubSpotResource {
  key: string;
  name: string;
  scope: string;       // HubSpot scope needed (for reference)
  available: boolean;
  itemCount?: number;
  error?: string;
}

export interface HubSpotDiscoveryResult {
  account: HubSpotAccountInfo;
  resources: HubSpotResource[];
  totalResourceTypes: number;
  accessibleResourceTypes: number;
}

export interface HubSpotExtractedData {
  resourceKey: string;
  title: string;
  markdown: string;
  itemCount: number;
  metadata: Record<string, any>;
}

// ============================================================================
// SAFE FETCH
// ============================================================================

async function hsFetch(
  token: string,
  path: string,
  options: { method?: string; params?: Record<string, string>; body?: any; timeout?: number } = {}
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  const { method = 'GET', params, body, timeout = REQUEST_TIMEOUT_MS } = options;

  let url = path.startsWith('http') ? path : `${HS_API_BASE}${path}`;
  if (params) {
    const sp = new URLSearchParams(params);
    url += (url.includes('?') ? '&' : '?') + sp.toString();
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
      body: body ? JSON.stringify(body) : undefined,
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
      const text = await res.text().catch(() => '');
      return { ok: false, status: res.status, data: null, error: `HTTP ${res.status}: ${text.substring(0, 200)}` };
    }

    const json = await res.json();
    return { ok: true, status: res.status, data: json };
  } catch (err: any) {
    clearTimeout(timer);
    if (err.name === 'AbortError') return { ok: false, status: 0, data: null, error: 'timeout' };
    return { ok: false, status: 0, data: null, error: err.message };
  }
}

/**
 * Paginated CRM object fetch using cursor-based 'after' pagination.
 */
async function hsFetchAllCRM(
  token: string,
  objectType: string,
  properties: string[] = [],
  limit: number = 500
): Promise<any[]> {
  const allResults: any[] = [];
  let after: string | undefined;
  let pages = 0;

  while (pages < MAX_PAGES && allResults.length < limit) {
    const params: Record<string, string> = {
      limit: String(Math.min(CRM_PAGE_SIZE, limit - allResults.length)),
    };
    if (properties.length > 0) params.properties = properties.join(',');
    if (after) params.after = after;

    const res = await hsFetch(token, `/crm/v3/objects/${objectType}`, { params });
    if (!res.ok || !res.data?.results) break;

    allResults.push(...res.data.results);

    if (res.data.paging?.next?.after) {
      after = res.data.paging.next.after;
    } else {
      break;
    }
    pages++;
  }

  return allResults;
}

// ============================================================================
// HUBSPOT ADAPTER
// ============================================================================

export class HubSpotAdapter {
  private token: string = '';
  private portalId: number = 0;
  private accountType: string = '';
  private timeZone: string = '';
  private currency: string = '';

  // ==========================================================================
  // CONNECTION
  // ==========================================================================

  async connect(credentials: HubSpotCredentials): Promise<void> {
    this.token = credentials.appToken || credentials.apiKey || '';
    if (!this.token) throw new Error('HubSpot token is required');

    // Verify + get account info
    const res = await hsFetch(this.token, '/account-info/v3/details');
    if (!res.ok) throw new Error(`HubSpot verification failed: ${res.error}`);

    this.portalId = res.data.portalId;
    this.accountType = res.data.accountType || 'unknown';
    this.timeZone = res.data.timeZone || 'UTC';
    this.currency = res.data.companyCurrency || res.data.currency || 'USD';

    workerLogger.info({
      portalId: this.portalId,
      accountType: this.accountType,
    }, '✅ [HubSpot] Connected');
  }

  disconnect(): void {
    this.token = '';
    this.portalId = 0;
  }

  // ==========================================================================
  // DISCOVERY — Probe what the token can access
  // ==========================================================================

  async discover(): Promise<HubSpotDiscoveryResult> {
    const resources: HubSpotResource[] = [];

    // Helper to probe a CRM object endpoint
    const probeCRM = async (key: string, name: string, objectType: string, scope: string) => {
      const res = await hsFetch(this.token, `/crm/v3/objects/${objectType}`, {
        params: { limit: '1' },
      });
      const total = res.ok ? (res.data?.total || res.data?.results?.length || 0) : undefined;
      resources.push({
        key, name, scope, available: res.ok,
        itemCount: total,
        error: res.ok ? undefined : res.error,
      });
    };

    // Helper to probe a generic endpoint
    const probeEndpoint = async (key: string, name: string, path: string, scope: string) => {
      const res = await hsFetch(this.token, path);
      let count: number | undefined;
      if (res.ok) {
        if (Array.isArray(res.data?.results)) count = res.data.results.length;
        else if (Array.isArray(res.data)) count = res.data.length;
      }
      resources.push({
        key, name, scope, available: res.ok,
        itemCount: count,
        error: res.ok ? undefined : res.error,
      });
    };

    // ── CRM OBJECTS ──
    await probeCRM('contacts', 'Contacts', 'contacts', 'crm.objects.contacts.read');
    await probeCRM('companies', 'Companies', 'companies', 'crm.objects.companies.read');
    await probeCRM('deals', 'Deals', 'deals', 'crm.objects.deals.read');
    await probeCRM('tickets', 'Tickets', 'tickets', 'tickets');
    await probeCRM('products', 'Products', 'products', 'e-commerce');
    await probeCRM('line_items', 'Line Items', 'line_items', 'e-commerce');

    // ── ENGAGEMENTS ──
    await probeCRM('notes', 'Notes', 'notes', 'crm.objects.contacts.read');
    await probeCRM('emails', 'Emails (logged)', 'emails', 'sales-email-read');
    await probeCRM('calls', 'Calls', 'calls', 'crm.objects.contacts.read');
    await probeCRM('meetings', 'Meetings', 'meetings', 'crm.objects.contacts.read');
    await probeCRM('tasks', 'Tasks', 'tasks', 'crm.objects.contacts.read');

    // ── PIPELINES ──
    await probeEndpoint('deal_pipelines', 'Deal Pipelines', '/crm/v3/pipelines/deals', 'crm.objects.deals.read');
    await probeEndpoint('ticket_pipelines', 'Ticket Pipelines', '/crm/v3/pipelines/tickets', 'tickets');

    // ── OWNERS ──
    await probeEndpoint('owners', 'Owners (Sales Reps)', '/crm/v3/owners', 'crm.objects.owners.read');

    // ── LISTS ──
    const listsProbe = await hsFetch(this.token, '/crm/v3/lists', { params: { count: '1' } });
    resources.push({
      key: 'lists', name: 'Lists (Smart & Static)', scope: 'crm.lists.read',
      available: listsProbe.ok,
      itemCount: listsProbe.ok ? (listsProbe.data?.total || listsProbe.data?.lists?.length) : undefined,
      error: listsProbe.ok ? undefined : listsProbe.error,
    });

    // ── EMAIL EVENTS (Marketing) ──
    const emailEventsProbe = await hsFetch(this.token, '/email/public/v1/events', {
      params: { limit: '1' },
    });
    resources.push({
      key: 'email_events', name: 'Email Events (Opens, Clicks, Bounces)', scope: 'content',
      available: emailEventsProbe.ok,
      error: emailEventsProbe.ok ? undefined : emailEventsProbe.error,
    });

    const accessible = resources.filter(r => r.available);

    workerLogger.info({
      totalProbed: resources.length,
      accessible: accessible.length,
      portalId: this.portalId,
    }, '🔍 [HubSpot] Discovery complete');

    return {
      account: {
        portalId: this.portalId,
        accountType: this.accountType,
        timeZone: this.timeZone,
        currency: this.currency,
        companyCurrency: this.currency,
      },
      resources,
      totalResourceTypes: resources.length,
      accessibleResourceTypes: accessible.length,
    };
  }

  // ==========================================================================
  // FULL EXTRACTION
  // ==========================================================================

  async extractAll(resources: HubSpotResource[]): Promise<HubSpotExtractedData[]> {
    const results: HubSpotExtractedData[] = [];
    const accessible = resources.filter(r => r.available);

    for (const resource of accessible) {
      try {
        const data = await this.extractResource(resource.key);
        if (data) results.push(data);
      } catch (err: any) {
        workerLogger.warn({ resource: resource.key, error: err.message?.substring(0, 150) },
          `⚠️ [HubSpot] Failed to extract ${resource.key}`);
      }
    }

    // Always add account overview first
    results.unshift(this.generateAccountOverview(resources));
    return results;
  }

  // ==========================================================================
  // RESOURCE EXTRACTORS
  // ==========================================================================

  private async extractResource(key: string): Promise<HubSpotExtractedData | null> {
    switch (key) {
      case 'contacts':        return this.extractContacts();
      case 'companies':       return this.extractCompanies();
      case 'deals':           return this.extractDeals();
      case 'tickets':         return this.extractTickets();
      case 'products':        return this.extractProducts();
      case 'line_items':      return this.extractLineItems();
      case 'notes':           return this.extractEngagements('notes', 'Notes');
      case 'emails':          return this.extractEngagements('emails', 'Emails');
      case 'calls':           return this.extractEngagements('calls', 'Calls');
      case 'meetings':        return this.extractEngagements('meetings', 'Meetings');
      case 'tasks':           return this.extractEngagements('tasks', 'Tasks');
      case 'deal_pipelines':  return this.extractPipelines('deals', 'Deal Pipelines');
      case 'ticket_pipelines': return this.extractPipelines('tickets', 'Ticket Pipelines');
      case 'owners':          return this.extractOwners();
      case 'lists':           return this.extractLists();
      case 'email_events':    return this.extractEmailEvents();
      default: return null;
    }
  }

  // ── CONTACTS ───────────────────────────────────────────────────────────────

  private async extractContacts(): Promise<HubSpotExtractedData> {
    const props = [
      'email', 'firstname', 'lastname', 'phone', 'company',
      'jobtitle', 'lifecyclestage', 'hs_lead_status',
      'lastmodifieddate', 'createdate', 'hubspot_owner_id',
      'num_associated_deals', 'hs_email_open_rate',
    ];
    const contacts = await hsFetchAllCRM(this.token, 'contacts', props, 500);
    const lines = ['# HubSpot Contacts', '', `**Total fetched:** ${contacts.length}`, ''];

    // Summary stats
    const byStage = new Map<string, number>();
    const byLeadStatus = new Map<string, number>();
    for (const c of contacts) {
      const stage = c.properties?.lifecyclestage || 'unknown';
      byStage.set(stage, (byStage.get(stage) || 0) + 1);
      const status = c.properties?.hs_lead_status || 'none';
      byLeadStatus.set(status, (byLeadStatus.get(status) || 0) + 1);
    }

    lines.push('## Lifecycle Stage Distribution');
    for (const [stage, count] of [...byStage.entries()].sort((a, b) => b[1] - a[1])) {
      lines.push(`- **${stage}:** ${count}`);
    }

    if (byLeadStatus.size > 1 || !byLeadStatus.has('none')) {
      lines.push('', '## Lead Status Distribution');
      for (const [status, count] of [...byLeadStatus.entries()].sort((a, b) => b[1] - a[1])) {
        lines.push(`- **${status}:** ${count}`);
      }
    }

    // Recent contacts
    const sorted = contacts
      .filter(c => c.properties?.createdate)
      .sort((a, b) => new Date(b.properties.createdate).getTime() - new Date(a.properties.createdate).getTime());

    lines.push('', `## Most Recent Contacts (${Math.min(sorted.length, 30)})`);
    for (const c of sorted.slice(0, 30)) {
      const p = c.properties || {};
      const name = [p.firstname, p.lastname].filter(Boolean).join(' ') || p.email || `ID:${c.id}`;
      lines.push(`- **${name}** — ${p.email || 'no email'} | ${p.company || 'no company'} | Stage: ${p.lifecyclestage || '?'} | Created: ${(p.createdate || '').split('T')[0]}`);
    }

    return {
      resourceKey: 'contacts',
      title: 'Contacts',
      markdown: lines.join('\n'),
      itemCount: contacts.length,
      metadata: { total: contacts.length, lifecycle_distribution: Object.fromEntries(byStage) },
    };
  }

  // ── COMPANIES ──────────────────────────────────────────────────────────────

  private async extractCompanies(): Promise<HubSpotExtractedData> {
    const props = [
      'name', 'domain', 'industry', 'numberofemployees', 'annualrevenue',
      'city', 'state', 'country', 'lifecyclestage',
      'createdate', 'lastmodifieddate', 'num_associated_contacts',
      'num_associated_deals', 'hubspot_owner_id',
    ];
    const companies = await hsFetchAllCRM(this.token, 'companies', props, 500);
    const lines = ['# HubSpot Companies', '', `**Total fetched:** ${companies.length}`, ''];

    // Industry distribution
    const byIndustry = new Map<string, number>();
    let totalRevenue = 0;
    for (const c of companies) {
      const industry = c.properties?.industry || 'Unknown';
      byIndustry.set(industry, (byIndustry.get(industry) || 0) + 1);
      if (c.properties?.annualrevenue) totalRevenue += parseFloat(c.properties.annualrevenue) || 0;
    }

    lines.push('## Industry Distribution');
    for (const [ind, count] of [...byIndustry.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
      lines.push(`- **${ind}:** ${count}`);
    }

    if (totalRevenue > 0) {
      lines.push('', `## Aggregate Revenue: ${this.currency} ${totalRevenue.toLocaleString()}`);
    }

    // Top companies by revenue
    const byRevenue = companies
      .filter(c => c.properties?.annualrevenue)
      .sort((a, b) => (parseFloat(b.properties.annualrevenue) || 0) - (parseFloat(a.properties.annualrevenue) || 0));

    if (byRevenue.length > 0) {
      lines.push('', `## Top Companies by Revenue (${Math.min(byRevenue.length, 20)})`);
      for (const c of byRevenue.slice(0, 20)) {
        const p = c.properties || {};
        lines.push(`- **${p.name || `ID:${c.id}`}** — ${p.domain || 'no domain'} | ${p.industry || '?'} | Revenue: ${this.currency} ${parseFloat(p.annualrevenue || 0).toLocaleString()} | Employees: ${p.numberofemployees || '?'} | Deals: ${p.num_associated_deals || 0}`);
      }
    }

    return {
      resourceKey: 'companies',
      title: 'Companies',
      markdown: lines.join('\n'),
      itemCount: companies.length,
      metadata: { total: companies.length, total_revenue: totalRevenue, industries: Object.fromEntries(byIndustry) },
    };
  }

  // ── DEALS ──────────────────────────────────────────────────────────────────

  private async extractDeals(): Promise<HubSpotExtractedData> {
    const props = [
      'dealname', 'amount', 'dealstage', 'pipeline',
      'closedate', 'createdate', 'lastmodifieddate',
      'hubspot_owner_id', 'hs_deal_stage_probability',
      'num_associated_contacts', 'hs_closed_won_date',
      'hs_is_closed_won', 'hs_is_closed',
    ];
    const deals = await hsFetchAllCRM(this.token, 'deals', props, 500);
    const lines = ['# HubSpot Deals', '', `**Total fetched:** ${deals.length}`, ''];

    // Pipeline / stage distribution
    const byStage = new Map<string, { count: number; totalAmount: number }>();
    let totalValue = 0;
    let wonValue = 0;
    let wonCount = 0;
    let lostCount = 0;
    let openCount = 0;

    for (const d of deals) {
      const p = d.properties || {};
      const stage = p.dealstage || 'unknown';
      const amount = parseFloat(p.amount) || 0;
      totalValue += amount;

      const entry = byStage.get(stage) || { count: 0, totalAmount: 0 };
      entry.count++;
      entry.totalAmount += amount;
      byStage.set(stage, entry);

      if (p.hs_is_closed_won === 'true') { wonCount++; wonValue += amount; }
      else if (p.hs_is_closed === 'true') lostCount++;
      else openCount++;
    }

    lines.push(`## Pipeline Summary`);
    lines.push(`- **Open Deals:** ${openCount}`);
    lines.push(`- **Won Deals:** ${wonCount} (${this.currency} ${wonValue.toLocaleString()})`);
    lines.push(`- **Lost Deals:** ${lostCount}`);
    lines.push(`- **Total Pipeline Value:** ${this.currency} ${totalValue.toLocaleString()}`);
    if (wonCount + lostCount > 0) {
      const winRate = ((wonCount / (wonCount + lostCount)) * 100).toFixed(1);
      lines.push(`- **Win Rate:** ${winRate}%`);
    }

    lines.push('', '## Deals by Stage');
    for (const [stage, info] of [...byStage.entries()].sort((a, b) => b[1].totalAmount - a[1].totalAmount)) {
      lines.push(`- **${stage}:** ${info.count} deals (${this.currency} ${info.totalAmount.toLocaleString()})`);
    }

    // Recent deals
    const sorted = deals
      .filter(d => d.properties?.createdate)
      .sort((a, b) => new Date(b.properties.createdate).getTime() - new Date(a.properties.createdate).getTime());

    lines.push('', `## Most Recent Deals (${Math.min(sorted.length, 30)})`);
    for (const d of sorted.slice(0, 30)) {
      const p = d.properties || {};
      const amount = p.amount ? `${this.currency} ${parseFloat(p.amount).toLocaleString()}` : 'no amount';
      lines.push(`- **${p.dealname || `ID:${d.id}`}** — ${amount} | Stage: ${p.dealstage || '?'} | Close: ${(p.closedate || '').split('T')[0] || '?'} | Created: ${(p.createdate || '').split('T')[0]}`);
    }

    return {
      resourceKey: 'deals',
      title: 'Deals',
      markdown: lines.join('\n'),
      itemCount: deals.length,
      metadata: {
        total: deals.length, total_value: totalValue, won_value: wonValue,
        won_count: wonCount, lost_count: lostCount, open_count: openCount,
        stages: Object.fromEntries([...byStage.entries()].map(([k, v]) => [k, v.count])),
      },
    };
  }

  // ── TICKETS ────────────────────────────────────────────────────────────────

  private async extractTickets(): Promise<HubSpotExtractedData> {
    const props = [
      'subject', 'content', 'hs_pipeline', 'hs_pipeline_stage',
      'hs_ticket_priority', 'hs_ticket_category', 'createdate',
      'lastmodifieddate', 'closed_date', 'hubspot_owner_id',
    ];
    const tickets = await hsFetchAllCRM(this.token, 'tickets', props, 500);
    const lines = ['# HubSpot Tickets', '', `**Total fetched:** ${tickets.length}`, ''];

    const byPriority = new Map<string, number>();
    const byStage = new Map<string, number>();
    for (const t of tickets) {
      const p = t.properties || {};
      const priority = p.hs_ticket_priority || 'none';
      byPriority.set(priority, (byPriority.get(priority) || 0) + 1);
      const stage = p.hs_pipeline_stage || 'unknown';
      byStage.set(stage, (byStage.get(stage) || 0) + 1);
    }

    lines.push('## Priority Distribution');
    for (const [pri, count] of [...byPriority.entries()].sort((a, b) => b[1] - a[1])) {
      lines.push(`- **${pri}:** ${count}`);
    }

    lines.push('', '## Stage Distribution');
    for (const [stage, count] of [...byStage.entries()].sort((a, b) => b[1] - a[1])) {
      lines.push(`- **${stage}:** ${count}`);
    }

    const sorted = tickets
      .filter(t => t.properties?.createdate)
      .sort((a, b) => new Date(b.properties.createdate).getTime() - new Date(a.properties.createdate).getTime());

    lines.push('', `## Most Recent Tickets (${Math.min(sorted.length, 20)})`);
    for (const t of sorted.slice(0, 20)) {
      const p = t.properties || {};
      lines.push(`- **${p.subject || `Ticket #${t.id}`}** — Priority: ${p.hs_ticket_priority || '?'} | Stage: ${p.hs_pipeline_stage || '?'} | Created: ${(p.createdate || '').split('T')[0]}`);
    }

    return {
      resourceKey: 'tickets',
      title: 'Tickets',
      markdown: lines.join('\n'),
      itemCount: tickets.length,
      metadata: { total: tickets.length, priorities: Object.fromEntries(byPriority) },
    };
  }

  // ── PRODUCTS ───────────────────────────────────────────────────────────────

  private async extractProducts(): Promise<HubSpotExtractedData> {
    const props = ['name', 'description', 'price', 'hs_sku', 'hs_cost_of_goods_sold', 'createdate'];
    const products = await hsFetchAllCRM(this.token, 'products', props, 200);
    const lines = ['# HubSpot Products', '', `**Total fetched:** ${products.length}`, ''];

    for (const pr of products.slice(0, 50)) {
      const p = pr.properties || {};
      const price = p.price ? `${this.currency} ${parseFloat(p.price).toLocaleString()}` : 'no price';
      lines.push(`- **${p.name || `ID:${pr.id}`}** — ${price} | SKU: ${p.hs_sku || '?'}`);
    }
    if (products.length > 50) lines.push(`_(... and ${products.length - 50} more)_`);

    return {
      resourceKey: 'products',
      title: 'Products',
      markdown: lines.join('\n'),
      itemCount: products.length,
      metadata: { total: products.length },
    };
  }

  // ── LINE ITEMS ─────────────────────────────────────────────────────────────

  private async extractLineItems(): Promise<HubSpotExtractedData> {
    const props = ['name', 'quantity', 'price', 'amount', 'hs_product_id', 'createdate'];
    const items = await hsFetchAllCRM(this.token, 'line_items', props, 200);
    const lines = ['# HubSpot Line Items', '', `**Total fetched:** ${items.length}`, ''];

    let totalAmount = 0;
    for (const li of items) {
      totalAmount += parseFloat(li.properties?.amount) || 0;
    }
    lines.push(`**Total Amount:** ${this.currency} ${totalAmount.toLocaleString()}`);

    for (const li of items.slice(0, 30)) {
      const p = li.properties || {};
      lines.push(`- **${p.name || `ID:${li.id}`}** — Qty: ${p.quantity || 1} × ${this.currency} ${parseFloat(p.price || 0).toLocaleString()} = ${this.currency} ${parseFloat(p.amount || 0).toLocaleString()}`);
    }
    if (items.length > 30) lines.push(`_(... and ${items.length - 30} more)_`);

    return {
      resourceKey: 'line_items',
      title: 'Line Items',
      markdown: lines.join('\n'),
      itemCount: items.length,
      metadata: { total: items.length, total_amount: totalAmount },
    };
  }

  // ── ENGAGEMENTS (generic: notes, emails, calls, meetings, tasks) ──────────

  private async extractEngagements(objectType: string, title: string): Promise<HubSpotExtractedData> {
    const propsMap: Record<string, string[]> = {
      notes:    ['hs_note_body', 'hs_timestamp', 'hubspot_owner_id', 'hs_lastmodifieddate'],
      emails:   ['hs_email_subject', 'hs_email_status', 'hs_email_direction', 'hs_timestamp', 'hs_lastmodifieddate'],
      calls:    ['hs_call_title', 'hs_call_status', 'hs_call_duration', 'hs_timestamp', 'hs_lastmodifieddate'],
      meetings: ['hs_meeting_title', 'hs_meeting_start_time', 'hs_meeting_end_time', 'hs_meeting_outcome', 'hs_lastmodifieddate'],
      tasks:    ['hs_task_subject', 'hs_task_status', 'hs_task_priority', 'hs_timestamp', 'hs_lastmodifieddate'],
    };

    const props = propsMap[objectType] || ['hs_timestamp'];
    const items = await hsFetchAllCRM(this.token, objectType, props, 300);
    const lines = [`# HubSpot ${title}`, '', `**Total fetched:** ${items.length}`, ''];

    // Distribution (for calls, tasks, emails)
    if (objectType === 'emails') {
      const byDir = new Map<string, number>();
      for (const item of items) {
        const dir = item.properties?.hs_email_direction || 'unknown';
        byDir.set(dir, (byDir.get(dir) || 0) + 1);
      }
      lines.push('## Direction');
      for (const [dir, count] of byDir) lines.push(`- **${dir}:** ${count}`);
      lines.push('');
    }

    if (objectType === 'tasks') {
      const byStatus = new Map<string, number>();
      for (const item of items) {
        const st = item.properties?.hs_task_status || 'unknown';
        byStatus.set(st, (byStatus.get(st) || 0) + 1);
      }
      lines.push('## Status');
      for (const [st, count] of byStatus) lines.push(`- **${st}:** ${count}`);
      lines.push('');
    }

    // Recent items
    const sorted = items
      .sort((a, b) => {
        const ta = a.properties?.hs_timestamp || a.properties?.hs_lastmodifieddate || '';
        const tb = b.properties?.hs_timestamp || b.properties?.hs_lastmodifieddate || '';
        return new Date(tb).getTime() - new Date(ta).getTime();
      });

    lines.push(`## Most Recent (${Math.min(sorted.length, 20)})`);
    for (const item of sorted.slice(0, 20)) {
      const p = item.properties || {};
      const subject = p.hs_email_subject || p.hs_call_title || p.hs_meeting_title || p.hs_task_subject || p.hs_note_body?.substring(0, 80) || `ID:${item.id}`;
      const ts = (p.hs_timestamp || p.hs_meeting_start_time || '').split('T')[0] || '?';
      lines.push(`- **${subject}** — ${ts}`);
    }

    return {
      resourceKey: objectType,
      title,
      markdown: lines.join('\n'),
      itemCount: items.length,
      metadata: { total: items.length },
    };
  }

  // ── PIPELINES ──────────────────────────────────────────────────────────────

  private async extractPipelines(objectType: string, title: string): Promise<HubSpotExtractedData> {
    const res = await hsFetch(this.token, `/crm/v3/pipelines/${objectType}`);
    const pipelines = res.ok ? (res.data?.results || []) : [];
    const lines = [`# HubSpot ${title}`, '', `**Total:** ${pipelines.length}`, ''];

    for (const pl of pipelines) {
      lines.push(`## ${pl.label}`);
      lines.push(`- **ID:** ${pl.id}`);
      lines.push(`- **Display Order:** ${pl.displayOrder}`);
      lines.push(`- **Created:** ${pl.createdAt || 'Unknown'}`);

      if (pl.stages?.length > 0) {
        lines.push(`- **Stages (${pl.stages.length}):**`);
        const sorted = [...pl.stages].sort((a: any, b: any) => (a.displayOrder || 0) - (b.displayOrder || 0));
        for (const s of sorted) {
          const winProb = s.metadata?.probability !== undefined ? ` (${(parseFloat(s.metadata.probability) * 100).toFixed(0)}% probability)` : '';
          lines.push(`  ${s.displayOrder + 1}. **${s.label}**${winProb}`);
        }
      }
      lines.push('');
    }

    return {
      resourceKey: objectType === 'deals' ? 'deal_pipelines' : 'ticket_pipelines',
      title,
      markdown: lines.join('\n'),
      itemCount: pipelines.length,
      metadata: {
        total: pipelines.length,
        pipelines: pipelines.map((p: any) => ({
          id: p.id, label: p.label, stages: p.stages?.length || 0,
        })),
      },
    };
  }

  // ── OWNERS ─────────────────────────────────────────────────────────────────

  private async extractOwners(): Promise<HubSpotExtractedData> {
    const res = await hsFetch(this.token, '/crm/v3/owners', { params: { limit: '500' } });
    const owners = res.ok ? (res.data?.results || []) : [];
    const lines = ['# HubSpot Owners (Sales Reps / Agents)', '', `**Total:** ${owners.length}`, ''];

    for (const o of owners) {
      const teams = o.teams?.map((t: any) => t.name).join(', ') || 'no team';
      lines.push(`- **${o.firstName || ''} ${o.lastName || ''}** — ${o.email || 'no email'} | Teams: ${teams} | ID: ${o.id}`);
    }

    return {
      resourceKey: 'owners',
      title: 'Owners',
      markdown: lines.join('\n'),
      itemCount: owners.length,
      metadata: { total: owners.length },
    };
  }

  // ── LISTS ──────────────────────────────────────────────────────────────────

  private async extractLists(): Promise<HubSpotExtractedData> {
    const res = await hsFetch(this.token, '/crm/v3/lists', {
      params: { count: '250' },
    });
    const lists = res.ok ? (res.data?.lists || res.data?.results || []) : [];
    const lines = ['# HubSpot Lists', '', `**Total:** ${lists.length}`, ''];

    for (const l of lists.slice(0, 50)) {
      const type = l.processingType || l.listType || '?';
      const size = l.size !== undefined ? l.size : l.additionalProperties?.size || '?';
      lines.push(`- **${l.name}** — Type: ${type} | Size: ${size} | ID: ${l.listId || l.hs_list_id || l.id}`);
    }
    if (lists.length > 50) lines.push(`_(... and ${lists.length - 50} more)_`);

    return {
      resourceKey: 'lists',
      title: 'Lists',
      markdown: lines.join('\n'),
      itemCount: lists.length,
      metadata: { total: lists.length },
    };
  }

  // ── EMAIL EVENTS ───────────────────────────────────────────────────────────

  private async extractEmailEvents(): Promise<HubSpotExtractedData> {
    const res = await hsFetch(this.token, '/email/public/v1/events', {
      params: { limit: '500' },
    });
    const events = res.ok ? (res.data?.events || []) : [];
    const lines = ['# HubSpot Email Events (Marketing)', '', `**Fetched:** ${events.length}`, ''];

    const byType = new Map<string, number>();
    for (const e of events) {
      const type = e.type || 'unknown';
      byType.set(type, (byType.get(type) || 0) + 1);
    }

    lines.push('## Event Type Distribution');
    for (const [type, count] of [...byType.entries()].sort((a, b) => b[1] - a[1])) {
      lines.push(`- **${type}:** ${count}`);
    }

    return {
      resourceKey: 'email_events',
      title: 'Email Events',
      markdown: lines.join('\n'),
      itemCount: events.length,
      metadata: { total: events.length, event_types: Object.fromEntries(byType) },
    };
  }

  // ==========================================================================
  // ACCOUNT OVERVIEW
  // ==========================================================================

  private generateAccountOverview(resources: HubSpotResource[]): HubSpotExtractedData {
    const accessible = resources.filter(r => r.available);
    const denied = resources.filter(r => !r.available);

    const lines = [
      '# HubSpot Account Overview', '',
      `**Portal ID:** ${this.portalId}`,
      `**Account Type:** ${this.accountType}`,
      `**Timezone:** ${this.timeZone}`,
      `**Currency:** ${this.currency}`,
      `**Extracted At:** ${new Date().toISOString()}`,
      '',
      `## Accessible Resources (${accessible.length}/${resources.length})`, '',
    ];

    for (const r of accessible) {
      const count = r.itemCount !== undefined ? ` — ${r.itemCount} items` : '';
      lines.push(`- ✅ **${r.name}**${count}`);
    }

    if (denied.length > 0) {
      lines.push('', `## Denied Resources (${denied.length})`, '');
      for (const r of denied) {
        lines.push(`- ❌ **${r.name}** (scope: ${r.scope})`);
      }
    }

    // CRM summary
    const contactCount = resources.find(r => r.key === 'contacts')?.itemCount || 0;
    const dealCount = resources.find(r => r.key === 'deals')?.itemCount || 0;
    const companyCount = resources.find(r => r.key === 'companies')?.itemCount || 0;
    const ticketCount = resources.find(r => r.key === 'tickets')?.itemCount || 0;

    lines.push('', '## CRM Summary');
    lines.push(`- **Contacts:** ${contactCount}`);
    lines.push(`- **Companies:** ${companyCount}`);
    lines.push(`- **Deals:** ${dealCount}`);
    lines.push(`- **Tickets:** ${ticketCount}`);

    return {
      resourceKey: 'account_overview',
      title: 'Account Overview',
      markdown: lines.join('\n'),
      itemCount: resources.length,
      metadata: {
        portalId: this.portalId, accountType: this.accountType,
        accessible_count: accessible.length, denied_count: denied.length,
      },
    };
  }
}

export default HubSpotAdapter;