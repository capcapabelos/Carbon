// lib/workers/adapters/cloud/hubspot-adapter.ts
/**
 * HubSpot Adapter — Capa 1 + Capa 2 (BasePollingWorker pattern)
 *
 * Migrated from the legacy markdown-summary-per-resource model
 * (data_signals path) to the unified table-per-resource model
 * (dataset_rows path) used by all other SQL/NoSQL sources.
 *
 * ─────────────────────────────────────────────────────────────────
 * Storage model
 * ─────────────────────────────────────────────────────────────────
 *
 * Each HubSpot resource type becomes ONE "table" exposed by
 * `discoverTables()`. The user picks which tables to sync from the
 * UI, and each row in `dataset_rows` is a single HubSpot object
 * (contact, deal, ticket, etc.) flattened to the column set defined
 * in HUBSPOT_RESOURCES.
 *
 * Resources fall into three buckets:
 *
 *   • CRM objects (contacts/companies/deals/tickets/products/line_items
 *     + engagements: notes/emails/calls/meetings/tasks):
 *     Paginated via `after` cursor on /crm/v3/objects/{type}.
 *     Support incremental sync via /crm/v3/objects/{type}/search with
 *     a filter on lastmodifieddate.
 *
 *   • Simple lists (deal_pipelines, ticket_pipelines, owners, lists):
 *     Single fetch, no pagination — these are config-style resources
 *     with O(10s) entries. Yielded as one batch.
 *
 *   • Email events: paginated via offset cursor (different from CRM).
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 1 — hsFetch with 429 + 5xx + network retry
 * ─────────────────────────────────────────────────────────────────
 *
 * All HubSpot API calls go through hsFetch() which:
 *   • Respects 429 `Retry-After` (in SECONDS) with jitter
 *   • Exponential backoff for 5xx + transient network errors
 *   • Hard-fail on 401/403/404 (auth/perm/not-found errors)
 *
 * HubSpot Private App Tokens are long-lived (no refresh needed).
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 2 — Native streaming via after-cursor pagination
 * ─────────────────────────────────────────────────────────────────
 *
 * `streamRows()` is an async generator that:
 *   • For CRM objects: loops POST/GET with `after` cursor token,
 *     yielding batches as they come in. Cross-run resume via the
 *     `lastmodifieddate` cursor in the search endpoint.
 *   • For simple lists: single fetch, single yield.
 *   • For email events: offset-based pagination loop.
 *
 * RAM constant per stream — only 1 batch in flight.
 *
 * ─────────────────────────────────────────────────────────────────
 * Compatibilidad
 * ─────────────────────────────────────────────────────────────────
 *   - HubSpot CRM v3 API
 *   - Auth: Private App Token (recommended) or legacy API key
 *   - All HubSpot tiers (Free / Starter / Pro / Enterprise)
 *
 * ─────────────────────────────────────────────────────────────────
 * Config (env vars)
 * ─────────────────────────────────────────────────────────────────
 *   HUBSPOT_MAX_RETRIES        — max retries for 429/5xx (default 5)
 *   HUBSPOT_TABLE_CONCURRENCY  — heredado del base, default 5
 *
 * ─────────────────────────────────────────────────────────────────
 * Credentials format
 * ─────────────────────────────────────────────────────────────────
 *   { appToken: 'pat-na1-xxxxx' }   // Private App Token (recommended)
 *   { apiKey: '<legacy>' }           // Legacy API key (deprecated by HubSpot)
 */

import {
  BaseDatabaseAdapter,
  ConnectionCredentials,
  TableSchema,
  FetchResult,
  PollingStrategy,
  RowBatch,
  StreamRowsConfig,
} from '@/lib/workers/polling/base-polling-worker';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// CONSTANTS
// ============================================================================

const HS_API_BASE = 'https://api.hubapi.com';
const REQUEST_TIMEOUT_MS = 30_000;
const CRM_PAGE_SIZE = 100;          // HubSpot CRM max per_page (server-side cap)

const RETRY_CONFIG = {
  maxAttempts: parseInt(process.env.HUBSPOT_MAX_RETRIES || '5', 10),
  baseBackoffMs: 500,
  maxBackoffMs: 30_000,
};

// ============================================================================
// TYPES
// ============================================================================

export interface HubSpotCredentials extends ConnectionCredentials {
  appToken?: string;
  apiKey?: string;
}

/**
 * Internal config table — defines every HubSpot resource that can be
 * exposed as a syncable "table" in the dataset_rows model.
 *
 * Each entry maps to one TableSchema in discoverTables() and drives
 * the dispatch in streamRows() / fetchRows().
 */
interface HubSpotResourceConfig {
  /** Internal key — also the table name exposed to the user */
  key: string;
  /** Human-friendly label */
  displayName: string;
  /** REST endpoint base path */
  endpoint: string;
  /** Properties to fetch (CRM objects only). Empty = all default props */
  properties: string[];
  /** Resource shape — drives streamRows dispatch */
  type: 'crm_object' | 'simple_list' | 'email_events';
  /**
   * Cursor column name for incremental sync (CRM objects only).
   * When set, BasePollingWorker.resolveStreamingStrategy picks 'timestamp'
   * strategy and our streamRows uses /search with a filter.
   */
  cursorColumn?: string;
  /** HubSpot scope name — for documentation / discovery probing */
  scope: string;
}

const HUBSPOT_RESOURCES: HubSpotResourceConfig[] = [
  // ── CRM OBJECTS ─────────────────────────────────────────────────────────
  {
    key: 'contacts',
    displayName: 'Contacts',
    endpoint: '/crm/v3/objects/contacts',
    properties: [
      'email', 'firstname', 'lastname', 'phone', 'company',
      'jobtitle', 'lifecyclestage', 'hs_lead_status',
      'lastmodifieddate', 'createdate', 'hubspot_owner_id',
      'num_associated_deals', 'hs_email_open_rate',
    ],
    type: 'crm_object',
    cursorColumn: 'lastmodifieddate',
    scope: 'crm.objects.contacts.read',
  },
  {
    key: 'companies',
    displayName: 'Companies',
    endpoint: '/crm/v3/objects/companies',
    properties: [
      'name', 'domain', 'industry', 'numberofemployees', 'annualrevenue',
      'city', 'state', 'country', 'lifecyclestage',
      'createdate', 'lastmodifieddate', 'num_associated_contacts',
      'num_associated_deals', 'hubspot_owner_id',
    ],
    type: 'crm_object',
    cursorColumn: 'lastmodifieddate',
    scope: 'crm.objects.companies.read',
  },
  {
    key: 'deals',
    displayName: 'Deals',
    endpoint: '/crm/v3/objects/deals',
    properties: [
      'dealname', 'amount', 'dealstage', 'pipeline',
      'closedate', 'createdate', 'lastmodifieddate',
      'hubspot_owner_id', 'hs_deal_stage_probability',
      'num_associated_contacts', 'hs_closed_won_date',
      'hs_is_closed_won', 'hs_is_closed',
    ],
    type: 'crm_object',
    cursorColumn: 'lastmodifieddate',
    scope: 'crm.objects.deals.read',
  },
  {
    key: 'tickets',
    displayName: 'Tickets',
    endpoint: '/crm/v3/objects/tickets',
    properties: [
      'subject', 'content', 'hs_pipeline', 'hs_pipeline_stage',
      'hs_ticket_priority', 'hs_ticket_category', 'createdate',
      'lastmodifieddate', 'closed_date', 'hubspot_owner_id',
    ],
    type: 'crm_object',
    cursorColumn: 'hs_lastmodifieddate',
    scope: 'tickets',
  },
  {
    key: 'products',
    displayName: 'Products',
    endpoint: '/crm/v3/objects/products',
    properties: ['name', 'description', 'price', 'hs_sku', 'hs_cost_of_goods_sold', 'createdate'],
    type: 'crm_object',
    cursorColumn: 'hs_lastmodifieddate',
    scope: 'e-commerce',
  },
  {
    key: 'line_items',
    displayName: 'Line Items',
    endpoint: '/crm/v3/objects/line_items',
    properties: ['name', 'quantity', 'price', 'amount', 'hs_product_id', 'createdate'],
    type: 'crm_object',
    cursorColumn: 'hs_lastmodifieddate',
    scope: 'e-commerce',
  },

  // ── ENGAGEMENTS ─────────────────────────────────────────────────────────
  {
    key: 'notes',
    displayName: 'Notes',
    endpoint: '/crm/v3/objects/notes',
    properties: ['hs_note_body', 'hs_timestamp', 'hubspot_owner_id', 'hs_lastmodifieddate'],
    type: 'crm_object',
    cursorColumn: 'hs_lastmodifieddate',
    scope: 'crm.objects.contacts.read',
  },
  {
    key: 'emails',
    displayName: 'Emails (logged)',
    endpoint: '/crm/v3/objects/emails',
    properties: ['hs_email_subject', 'hs_email_status', 'hs_email_direction', 'hs_timestamp', 'hs_lastmodifieddate'],
    type: 'crm_object',
    cursorColumn: 'hs_lastmodifieddate',
    scope: 'sales-email-read',
  },
  {
    key: 'calls',
    displayName: 'Calls',
    endpoint: '/crm/v3/objects/calls',
    properties: ['hs_call_title', 'hs_call_status', 'hs_call_duration', 'hs_timestamp', 'hs_lastmodifieddate'],
    type: 'crm_object',
    cursorColumn: 'hs_lastmodifieddate',
    scope: 'crm.objects.contacts.read',
  },
  {
    key: 'meetings',
    displayName: 'Meetings',
    endpoint: '/crm/v3/objects/meetings',
    properties: ['hs_meeting_title', 'hs_meeting_start_time', 'hs_meeting_end_time', 'hs_meeting_outcome', 'hs_lastmodifieddate'],
    type: 'crm_object',
    cursorColumn: 'hs_lastmodifieddate',
    scope: 'crm.objects.contacts.read',
  },
  {
    key: 'tasks',
    displayName: 'Tasks',
    endpoint: '/crm/v3/objects/tasks',
    properties: ['hs_task_subject', 'hs_task_status', 'hs_task_priority', 'hs_timestamp', 'hs_lastmodifieddate'],
    type: 'crm_object',
    cursorColumn: 'hs_lastmodifieddate',
    scope: 'crm.objects.contacts.read',
  },

  // ── SIMPLE LISTS (config-style, no pagination) ──────────────────────────
  {
    key: 'deal_pipelines',
    displayName: 'Deal Pipelines',
    endpoint: '/crm/v3/pipelines/deals',
    properties: [],
    type: 'simple_list',
    scope: 'crm.objects.deals.read',
  },
  {
    key: 'ticket_pipelines',
    displayName: 'Ticket Pipelines',
    endpoint: '/crm/v3/pipelines/tickets',
    properties: [],
    type: 'simple_list',
    scope: 'tickets',
  },
  {
    key: 'owners',
    displayName: 'Owners (Sales Reps)',
    endpoint: '/crm/v3/owners',
    properties: [],
    type: 'simple_list',
    scope: 'crm.objects.owners.read',
  },
  {
    key: 'lists',
    displayName: 'Lists (Smart & Static)',
    endpoint: '/crm/v3/lists',
    properties: [],
    type: 'simple_list',
    scope: 'crm.lists.read',
  },

  // ── EMAIL EVENTS (offset pagination) ────────────────────────────────────
  {
    key: 'email_events',
    displayName: 'Email Events (Marketing)',
    endpoint: '/email/public/v1/events',
    properties: [],
    type: 'email_events',
    scope: 'content',
  },
];

// ============================================================================
// SAFE FETCH (Capa 1)
// ============================================================================

/**
 * Resilient HTTP wrapper for HubSpot API.
 *
 *   • 429 → respects Retry-After (seconds), retries with jitter
 *   • 5xx → exponential backoff with jitter, capped at maxBackoffMs
 *   • Network errors → exponential backoff with jitter
 *   • 401/403/404 → propagate immediately (no retry)
 */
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

  let attempt = 0;
  let lastError: any = null;

  while (attempt < RETRY_CONFIG.maxAttempts) {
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

      if (res.status === 401 || res.status === 403) {
        return { ok: false, status: res.status, data: null, error: 'no_permission' };
      }
      if (res.status === 404) {
        return { ok: false, status: res.status, data: null, error: 'not_found' };
      }

      // 429 → respect Retry-After (seconds for HubSpot)
      if (res.status === 429) {
        attempt++;
        const retryAfterSec = parseInt(res.headers.get('Retry-After') || '5', 10);
        const sleepMs = retryAfterSec * 1000 + Math.random() * 200;
        workerLogger.warn(
          { attempt, retryAfterSec, path: path.substring(0, 80) },
          `⚠️ [HubSpot] Throttled (429), backing off ${Math.round(sleepMs)}ms`
        );
        await new Promise<void>(resolve => setTimeout(resolve, sleepMs));
        continue;
      }

      // 5xx → exponential backoff retry
      if (res.status >= 500 && res.status < 600) {
        attempt++;
        const sleepMs = Math.min(
          RETRY_CONFIG.baseBackoffMs * Math.pow(2, attempt - 1) + Math.random() * 200,
          RETRY_CONFIG.maxBackoffMs
        );
        workerLogger.warn(
          { attempt, status: res.status, path: path.substring(0, 80) },
          `⚠️ [HubSpot] Server error (${res.status}), retrying in ${Math.round(sleepMs)}ms`
        );
        await new Promise<void>(resolve => setTimeout(resolve, sleepMs));
        continue;
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return {
          ok: false,
          status: res.status,
          data: null,
          error: `HTTP ${res.status}: ${text.substring(0, 200)}`,
        };
      }

      const json = await res.json();
      return { ok: true, status: res.status, data: json };
    } catch (err: any) {
      clearTimeout(timer);
      lastError = err;

      const isAbort = err.name === 'AbortError';
      const isNetwork =
        ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].some(
          (code) => err.code === code || err.message?.includes(code)
        );

      if (isAbort || isNetwork) {
        attempt++;
        if (attempt < RETRY_CONFIG.maxAttempts) {
          const sleepMs = Math.min(
            RETRY_CONFIG.baseBackoffMs * Math.pow(2, attempt - 1) + Math.random() * 200,
            RETRY_CONFIG.maxBackoffMs
          );
          workerLogger.warn(
            {
              attempt,
              error: isAbort ? 'timeout' : err.message,
              path: path.substring(0, 80),
            },
            `⚠️ [HubSpot] Network error, retrying in ${Math.round(sleepMs)}ms`
          );
          await new Promise<void>(resolve => setTimeout(resolve, sleepMs));
          continue;
        }
      }

      return {
        ok: false,
        status: 0,
        data: null,
        error: isAbort ? 'timeout' : err.message,
      };
    }
  }

  return {
    ok: false,
    status: 0,
    data: null,
    error: lastError?.message || `Max retries (${RETRY_CONFIG.maxAttempts}) exhausted`,
  };
}

// ============================================================================
// HUBSPOT ADAPTER
// ============================================================================

export class HubSpotAdapter extends BaseDatabaseAdapter {
  private token: string = '';
  private portalId: number = 0;

  get serviceName(): string {
    return 'HubSpot';
  }

  // ──────────────────────────────────────────────────────────────────────────
  // LIFECYCLE
  // ──────────────────────────────────────────────────────────────────────────

  async connect(credentials: ConnectionCredentials): Promise<void> {
    if (this.token) return; // idempotent

    const creds = credentials as HubSpotCredentials;
    this.token = creds.appToken || creds.apiKey || '';
    if (!this.token) throw new Error('HubSpot token is required');

    // Verify + capture portal id (used in logs only)
    const res = await hsFetch(this.token, '/account-info/v3/details');
    if (!res.ok) {
      this.token = '';
      throw new Error(`HubSpot verification failed: ${res.error}`);
    }

    this.portalId = res.data.portalId || 0;
    this.credentials = creds;

    workerLogger.info(
      { portalId: this.portalId },
      '✅ [HubSpot] Connected'
    );
  }

  async disconnect(): Promise<void> {
    this.token = '';
    this.portalId = 0;
  }

  async testConnection(): Promise<boolean> {
    if (!this.token) return false;
    try {
      const res = await hsFetch(this.token, '/account-info/v3/details');
      return res.ok;
    } catch {
      return false;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // DISCOVERY
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Probes every HubSpot resource defined in HUBSPOT_RESOURCES, returns
   * one TableSchema per accessible one with REAL `estimatedRows`.
   *
   * For CRM objects we use the /search endpoint with `limit: 0` which
   * returns `total` for free (1 RU per resource). For simple_list and
   * email_events resources we use a probe fetch and read the array length.
   *
   * Per-resource errors (no permission, etc.) are tolerated — the resource
   * just gets skipped and isn't exposed as a syncable table.
   */
  async discoverTables(): Promise<TableSchema[]> {
    this.assertConnected();
    const tables: TableSchema[] = [];

    // Parallelize the probes — independent HTTP calls, each ~100ms.
    const probes = await Promise.allSettled(
      HUBSPOT_RESOURCES.map(async (resource) => {
        const probeResult = await this.probeResource(resource);
        if (!probeResult.available) return null;

        return {
          tableName: resource.key,
          schema: 'hubspot',
          // Each property becomes a "column". Plus id/createdAt/updatedAt
          // which all CRM objects have.
          columns: this.buildColumnsForResource(resource),
          estimatedRows: probeResult.itemCount,
          hasTimestampColumn: !!resource.cursorColumn,
          suggestedTimestampColumn: resource.cursorColumn,
          hasSequenceColumn: false,
        } as TableSchema;
      })
    );

    for (const result of probes) {
      if (result.status === 'fulfilled' && result.value) {
        tables.push(result.value);
      }
    }

    workerLogger.info(
      {
        count: tables.length,
        totalRows: tables.reduce((s, t) => s + t.estimatedRows, 0),
        portalId: this.portalId,
      },
      '📊 [HubSpot] Resources discovered with row counts'
    );

    return tables;
  }

  /**
   * Probes a single resource to check accessibility AND get a real count.
   */
  private async probeResource(
    resource: HubSpotResourceConfig
  ): Promise<{ available: boolean; itemCount: number }> {
    if (resource.type === 'crm_object') {
      // Use /search with limit:0 → returns total without fetching data
      const res = await hsFetch(this.token, `${resource.endpoint}/search`, {
        method: 'POST',
        body: { limit: 1, properties: [], filterGroups: [] },
      });
      if (!res.ok) return { available: false, itemCount: 0 };
      return {
        available: true,
        itemCount: Number(res.data?.total || 0),
      };
    }

    if (resource.type === 'simple_list') {
      // Single fetch, count from array length
      const params: Record<string, string> = {};
      if (resource.endpoint.includes('/lists')) params.count = '500';
      else params.limit = '500';
      const res = await hsFetch(this.token, resource.endpoint, { params });
      if (!res.ok) return { available: false, itemCount: 0 };
      const items =
        res.data?.results ||
        res.data?.lists ||
        (Array.isArray(res.data) ? res.data : []);
      return {
        available: true,
        itemCount: Array.isArray(items) ? items.length : 0,
      };
    }

    // email_events: probe with limit 1, no real count available
    const res = await hsFetch(this.token, resource.endpoint, {
      params: { limit: '1' },
    });
    return {
      available: res.ok,
      itemCount: 0, // unknown — will sync up to MAX_ROWS_PER_TABLE
    };
  }

  /**
   * Builds the column schema for a resource. CRM objects expose the
   * configured properties as columns, plus the standard id/createdAt/
   * updatedAt fields. Simple lists / email events expose a single
   * `data` column because their shape is heterogeneous.
   */
  private buildColumnsForResource(
    resource: HubSpotResourceConfig
  ): TableSchema['columns'] {
    if (resource.type === 'crm_object') {
      const cols: TableSchema['columns'] = [
        { name: 'id', type: 'STRING', nullable: false, isPrimaryKey: true },
        { name: 'createdAt', type: 'TIMESTAMP', nullable: true, isPrimaryKey: false },
        { name: 'updatedAt', type: 'TIMESTAMP', nullable: true, isPrimaryKey: false },
      ];
      for (const prop of resource.properties) {
        cols.push({
          name: prop,
          type: this.inferPropertyType(prop),
          nullable: true,
          isPrimaryKey: false,
        });
      }
      return cols;
    }

    // simple_list / email_events — heterogeneous shape, single jsonb column
    return [
      { name: 'id', type: 'STRING', nullable: true, isPrimaryKey: false },
      { name: 'data', type: 'JSON', nullable: false, isPrimaryKey: false },
    ];
  }

  private inferPropertyType(propName: string): string {
    if (propName.includes('date') || propName.includes('time') || propName.includes('modified') || propName.includes('created')) {
      return 'TIMESTAMP';
    }
    if (propName.includes('amount') || propName.includes('price') || propName.includes('quantity') || propName.includes('count') || propName.includes('num_') || propName.includes('revenue') || propName.includes('rate')) {
      return 'NUMBER';
    }
    if (propName.includes('is_') || propName.includes('has_')) {
      return 'BOOLEAN';
    }
    return 'STRING';
  }

  // ──────────────────────────────────────────────────────────────────────────
  // STATS / METADATA
  // ──────────────────────────────────────────────────────────────────────────

  async getRowCount(tableName: string, _schema?: string): Promise<number> {
    this.assertConnected();
    const resource = this.findResource(tableName);
    if (!resource) return 0;

    const probe = await this.probeResource(resource);
    return probe.itemCount;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // FETCH (single batch — used by getSampleRows fallback, custom queries)
  // ──────────────────────────────────────────────────────────────────────────

  async fetchRows(config: {
    tableName: string;
    schema?: string;
    strategy: PollingStrategy;
    timestampColumn?: string;
    sequenceColumn?: string;
    lastValue?: string | number | null;
    limit?: number;
    customQuery?: string;
  }): Promise<FetchResult> {
    this.assertConnected();
    const resource = this.findResource(config.tableName);
    if (!resource) {
      return { rows: [], lastValue: null, hasMore: false };
    }

    const limit = Math.min(config.limit || 100, CRM_PAGE_SIZE);

    // Reuse the streaming generator for one batch worth of rows
    const stream = this.streamRows({
      ...config,
      maxRows: limit,
      batchSize: limit,
      lastValue: config.lastValue ?? null,
    });

    const collected: Record<string, any>[] = [];
    let lastValue: string | number | null = config.lastValue ?? null;
    for await (const batch of stream) {
      collected.push(...batch.rows);
      lastValue = batch.lastValue;
      if (collected.length >= limit) break;
    }

    return {
      rows: collected,
      lastValue,
      hasMore: collected.length >= limit,
    };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // PREVIEW — single page with explicit `after` cursor (for UI preview only)
  //
  // Uses the same list endpoint as streamCRMObject but exposes the `after`
  // token to the caller so the preview UI can paginate forward without
  // touching the streaming/sync machinery. Only supports CRM objects (the
  // simple_list and email_events resources are small / one-shot anyway).
  // ──────────────────────────────────────────────────────────────────────────

  async previewPage(config: {
    tableName: string;
    limit?: number;
    after?: string | null;
  }): Promise<{ rows: Record<string, any>[]; nextAfter: string | null; total: number | null }> {
    this.assertConnected();
    const resource = this.findResource(config.tableName);
    if (!resource || resource.type !== 'crm_object') {
      // Fallback for non-CRM resources — single batch, no cursor.
      const fr = await this.fetchRows({
        tableName: config.tableName,
        strategy: 'full_scan',
        limit: config.limit || 100,
      });
      return { rows: fr.rows, nextAfter: null, total: null };
    }

    const pageLimit = Math.min(config.limit || 100, CRM_PAGE_SIZE);
    const params: Record<string, string> = { limit: String(pageLimit) };
    if (resource.properties.length > 0) {
      params.properties = resource.properties.join(',');
    }
    if (config.after) params.after = config.after;

    const res = await hsFetch(this.token, resource.endpoint, { params });
    if (!res.ok || !res.data?.results) {
      return { rows: [], nextAfter: null, total: null };
    }

    const rows = (res.data.results as any[]).map(item => this.flattenCRMRow(item));
    const nextAfter = res.data.paging?.next?.after ?? null;
    const total = typeof res.data.total === 'number' ? res.data.total : null;
    return { rows, nextAfter, total };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CAPA 2 — Native streaming via after-cursor pagination
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Native streaming override. Dispatches to the right paginator based
   * on the resource type:
   *
   *   • crm_object → /crm/v3/objects/{type} with `after` cursor
   *     (or /search with filter for incremental)
   *   • simple_list → single fetch, single yield
   *   • email_events → /email/public/v1/events with offset cursor
   */
  async *streamRows(config: StreamRowsConfig): AsyncIterable<RowBatch> {
    this.assertConnected();

    const resource = this.findResource(config.tableName);
    if (!resource) {
      throw new Error(`[HubSpot] Unknown resource: ${config.tableName}`);
    }

    switch (resource.type) {
      case 'crm_object':
        yield* this.streamCRMObject(resource, config);
        break;
      case 'simple_list':
        yield* this.streamSimpleList(resource, config);
        break;
      case 'email_events':
        yield* this.streamEmailEvents(resource, config);
        break;
    }
  }

  /**
   * Paginates a CRM object via `after` cursor. For incremental syncs
   * (strategy='timestamp' + lastValue set), uses the /search endpoint
   * with a filter on the cursor column. Otherwise uses the plain list
   * endpoint.
   */
  private async *streamCRMObject(
    resource: HubSpotResourceConfig,
    config: StreamRowsConfig
  ): AsyncIterable<RowBatch> {
    let after: string | undefined;
    let totalYielded = 0;
    let buffer: Record<string, any>[] = [];
    let lastCursorValue: string | number | null = config.lastValue ?? null;

    const isIncremental =
      config.strategy === 'timestamp' &&
      resource.cursorColumn &&
      config.lastValue != null;

    while (totalYielded < config.maxRows) {
      const pageLimit = Math.min(config.batchSize, CRM_PAGE_SIZE);
      let res: Awaited<ReturnType<typeof hsFetch>>;

      if (isIncremental) {
        // Incremental — search endpoint with filter
        res = await hsFetch(this.token, `${resource.endpoint}/search`, {
          method: 'POST',
          body: {
            filterGroups: [
              {
                filters: [
                  {
                    propertyName: resource.cursorColumn,
                    operator: 'GT',
                    value: String(config.lastValue),
                  },
                ],
              },
            ],
            sorts: [
              {
                propertyName: resource.cursorColumn,
                direction: 'ASCENDING',
              },
            ],
            properties: resource.properties,
            limit: pageLimit,
            after,
          },
        });
      } else {
        // Full scan — list endpoint with after cursor
        const params: Record<string, string> = {
          limit: String(pageLimit),
        };
        if (resource.properties.length > 0) {
          params.properties = resource.properties.join(',');
        }
        if (after) params.after = after;
        res = await hsFetch(this.token, resource.endpoint, { params });
      }

      if (!res.ok || !res.data?.results) break;

      const items: any[] = res.data.results;
      if (items.length === 0) break;

      for (const item of items) {
        const row = this.flattenCRMRow(item);

        // Track cursor for cross-run resume
        if (resource.cursorColumn && row[resource.cursorColumn] != null) {
          lastCursorValue = row[resource.cursorColumn];
        }

        buffer.push(row);

        if (buffer.length >= config.batchSize) {
          yield { rows: buffer, lastValue: lastCursorValue };
          totalYielded += buffer.length;
          buffer = [];
          if (totalYielded >= config.maxRows) return;
        }
      }

      after = res.data.paging?.next?.after;
      if (!after) break;
    }

    if (buffer.length > 0) {
      yield { rows: buffer, lastValue: lastCursorValue };
    }
  }

  /**
   * Single-fetch resources (pipelines, owners, lists). These are
   * config-style data with O(10s) entries — no pagination needed.
   * The whole thing fits in one batch.
   */
  private async *streamSimpleList(
    resource: HubSpotResourceConfig,
    config: StreamRowsConfig
  ): AsyncIterable<RowBatch> {
    const params: Record<string, string> = {};
    // Some endpoints use 'count', others use 'limit' — different HubSpot eras
    if (resource.endpoint.includes('/lists')) {
      params.count = '500';
    } else {
      params.limit = '500';
    }

    const res = await hsFetch(this.token, resource.endpoint, { params });
    if (!res.ok) return;

    const rawItems =
      res.data?.results ||
      res.data?.lists ||
      (Array.isArray(res.data) ? res.data : []);

    if (!Array.isArray(rawItems) || rawItems.length === 0) return;

    const rows = rawItems
      .slice(0, config.maxRows)
      .map((item: any) => this.flattenSimpleRow(item));

    yield { rows, lastValue: null };
  }

  /**
   * Email events use offset-based pagination (different from CRM cursor).
   */
  private async *streamEmailEvents(
    resource: HubSpotResourceConfig,
    config: StreamRowsConfig
  ): AsyncIterable<RowBatch> {
    let offset: string | undefined;
    let totalYielded = 0;
    let buffer: Record<string, any>[] = [];

    while (totalYielded < config.maxRows) {
      const params: Record<string, string> = {
        limit: String(Math.min(config.batchSize, 1000)),
      };
      if (offset) params.offset = offset;

      const res = await hsFetch(this.token, resource.endpoint, { params });
      if (!res.ok || !res.data?.events) break;

      const events: any[] = res.data.events;
      if (events.length === 0) break;

      for (const event of events) {
        buffer.push(this.flattenSimpleRow(event));

        if (buffer.length >= config.batchSize) {
          yield { rows: buffer, lastValue: offset || null };
          totalYielded += buffer.length;
          buffer = [];
          if (totalYielded >= config.maxRows) return;
        }
      }

      offset = res.data.offset;
      if (!res.data.hasMore) break;
    }

    if (buffer.length > 0) {
      yield { rows: buffer, lastValue: offset || null };
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // ROW HELPERS
  // ──────────────────────────────────────────────────────────────────────────

  getRowId(row: Record<string, any>, _tableName: string): string {
    if (row.id !== undefined && row.id !== null) return String(row.id);
    return Object.values(row).slice(0, 3).join('-');
  }

  /**
   * Flattens a HubSpot CRM object into a plain row.
   *
   * HubSpot CRM v3 returns:
   *   { id, properties: { ... }, createdAt, updatedAt, archived }
   *
   * We promote `properties` to top-level fields so the row matches the
   * column schema declared in discoverTables. This makes downstream
   * SQL queries straightforward (no `data->>'email'` JSON paths).
   */
  private flattenCRMRow(item: any): Record<string, any> {
    const row: Record<string, any> = {
      id: item.id,
      createdAt: item.createdAt || null,
      updatedAt: item.updatedAt || null,
    };
    if (item.properties && typeof item.properties === 'object') {
      for (const [k, v] of Object.entries(item.properties)) {
        row[k] = v;
      }
    }
    if (item.archived !== undefined) row.archived = item.archived;
    return row;
  }

  /**
   * For non-CRM resources (pipelines, owners, lists, email events), we
   * keep the entire object as a `data` JSONB column. The shape is too
   * heterogeneous to flatten into a fixed schema.
   */
  private flattenSimpleRow(item: any): Record<string, any> {
    return {
      id: item.id ?? item.listId ?? item.hs_list_id ?? null,
      data: item,
    };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // INTERNAL
  // ──────────────────────────────────────────────────────────────────────────

  private findResource(tableName: string): HubSpotResourceConfig | undefined {
    return HUBSPOT_RESOURCES.find(r => r.key === tableName);
  }

  private assertConnected(): void {
    if (!this.token) {
      throw new Error('[HubSpot] Adapter not initialized — call connect() first');
    }
  }
}
