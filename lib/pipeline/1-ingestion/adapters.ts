/**
 * L1: Source Adapters
 * 
 * Each adapter knows how to transform raw data from a specific service
 * into a RawIngestionPayload that the normalizer understands.
 * 
 * Adapters are registered by source prefix (e.g. 'oracle_', 'gmail_').
 * When a polling worker fetches data, it calls the appropriate adapter.
 * 
 * @module lib/pipeline/1-ingestion/adapters
 */

import type { RawIngestionPayload } from './normalizer';

// ============================================================================
// ADAPTER INTERFACE
// ============================================================================

export interface SourceAdapter {
  /** Source prefixes this adapter handles (e.g. ['oracle_', 'mysql_']) */
  prefixes: string[];
  /** Transform raw source data into a normalized payload */
  adapt(sourceTable: string, sourceId: string, rawData: any, userId: string): RawIngestionPayload;
}

// ============================================================================
// DATABASE ADAPTER (Oracle, MySQL, PostgreSQL, SQL Server, DynamoDB, Supabase)
// ============================================================================

export const databaseAdapter: SourceAdapter = {
  prefixes: ['oracle_', 'mysql_', 'postgresql_', 'supabase_', 'sqlserver_', 'dynamodb_', 'mongodb_'],

  adapt(sourceTable, sourceId, rawData, userId) {
    // DB polling workers typically return profile data with structure:
    // { columns: [...], row_count: N, sample_rows: [...], stats: {...} }
    let content = '';
    const entities: Record<string, any> = { products: [], references: [] };
    const metadata: Record<string, any> = {};

    if (typeof rawData === 'string') {
      content = rawData;
    } else if (rawData && typeof rawData === 'object') {
      // Build human-readable profile from structured data
      const parts: string[] = [];

      if (rawData.table_name) parts.push(`Table: ${rawData.table_name}`);
      if (rawData.row_count != null) {
        parts.push(`Total rows: ${rawData.row_count}`);
        metadata.row_count = rawData.row_count;
      }

      if (rawData.columns && Array.isArray(rawData.columns)) {
        parts.push(`\nColumns: ${rawData.columns.map((c: any) => `${c.name} (${c.type})`).join(', ')}`);
      }

      if (rawData.stats) {
        parts.push(`\nStatistics:`);
        for (const [col, stat] of Object.entries(rawData.stats as Record<string, any>)) {
          if (stat.min != null) parts.push(`  ${col}: min=${stat.min}, max=${stat.max}, avg=${stat.avg}`);
          if (stat.top_values) parts.push(`  ${col} top: ${JSON.stringify(stat.top_values)}`);
        }
      }

      if (rawData.sample_rows && Array.isArray(rawData.sample_rows)) {
        parts.push(`\nRecent/sample rows:`);
        for (const row of rawData.sample_rows.slice(0, 5)) {
          parts.push(`  ${JSON.stringify(row)}`);
        }
      }

      // Extract product names from data if present
      if (rawData.sample_rows) {
        for (const row of rawData.sample_rows) {
          if (row.name || row.product_name || row.title) {
            entities.products.push(row.name || row.product_name || row.title);
          }
          if (row.email) {
            if (!entities.people) entities.people = [];
            entities.people.push(row.email.split('@')[0]);
          }
        }
      }

      content = parts.join('\n') || JSON.stringify(rawData);
      metadata.original_structure = Object.keys(rawData);
    }

    return {
      source_table: sourceTable,
      source_id: sourceId,
      user_id: userId,
      content,
      entities,
      metadata,
      category: 'DATABASE',
      richness_score: content.length > 500 ? 9 : content.length > 100 ? 7 : 5,
    };
  },
};

// ============================================================================
// EMAIL ADAPTER (Gmail, Outlook)
// ============================================================================

export const emailAdapter: SourceAdapter = {
  prefixes: ['gmail_', 'outlook_', 'email_'],

  adapt(sourceTable, sourceId, rawData, userId) {
    let content = '';
    const entities: Record<string, any> = { people: [], organizations: [] };
    const metadata: Record<string, any> = {};

    if (typeof rawData === 'string') {
      content = rawData;
    } else if (rawData && typeof rawData === 'object') {
      const parts: string[] = [];

      if (rawData.subject) {
        parts.push(`Subject: ${rawData.subject}`);
        metadata.subject = rawData.subject;
      }
      if (rawData.from) {
        parts.push(`From: ${rawData.from}`);
        entities.people.push(extractNameFromEmail(rawData.from));
        metadata.from = rawData.from;
      }
      if (rawData.to) {
        const recipients = Array.isArray(rawData.to) ? rawData.to : [rawData.to];
        parts.push(`To: ${recipients.join(', ')}`);
        recipients.forEach((r: string) => entities.people.push(extractNameFromEmail(r)));
        metadata.to = recipients;
      }
      if (rawData.date) {
        parts.push(`Date: ${rawData.date}`);
        metadata.date = rawData.date;
      }
      if (rawData.body || rawData.text || rawData.content) {
        parts.push(`\n${rawData.body || rawData.text || rawData.content}`);
      }

      content = parts.join('\n');
    }

    // Extract org from email domains
    const domainMatch = content.match(/@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g);
    if (domainMatch) {
      for (const domain of domainMatch) {
        const org = domain.replace('@', '').split('.')[0];
        if (!['gmail', 'yahoo', 'hotmail', 'outlook', 'icloud'].includes(org)) {
          entities.organizations.push(org);
        }
      }
    }

    return {
      source_table: sourceTable,
      source_id: sourceId,
      user_id: userId,
      content,
      entities,
      metadata,
      category: 'EMAIL',
      source_created_at: metadata.date,
    };
  },
};

// ============================================================================
// COMMUNICATION ADAPTER (Slack, Teams)
// ============================================================================

export const communicationAdapter: SourceAdapter = {
  prefixes: ['slack_', 'teams_', 'discord_'],

  adapt(sourceTable, sourceId, rawData, userId) {
    let content = '';
    const entities: Record<string, any> = { people: [] };
    const metadata: Record<string, any> = {};

    if (typeof rawData === 'string') {
      content = rawData;
    } else if (rawData && typeof rawData === 'object') {
      if (rawData.user || rawData.author) {
        const author = rawData.user || rawData.author;
        entities.people.push(typeof author === 'string' ? author : author.name || author.real_name || 'Unknown');
        metadata.author = author;
      }
      if (rawData.channel) metadata.channel = rawData.channel;
      if (rawData.thread_ts) metadata.thread = rawData.thread_ts;

      content = rawData.text || rawData.message || rawData.content || JSON.stringify(rawData);
    }

    // Extract @mentions
    const mentions = content.match(/@[\w.]+/g) || [];
    entities.people.push(...mentions.map((m: string) => m.replace('@', '')));

    return {
      source_table: sourceTable,
      source_id: sourceId,
      user_id: userId,
      content,
      entities,
      metadata,
      category: 'COMMUNICATION',
    };
  },
};

// ============================================================================
// DOCUMENT ADAPTER (Notion, Drive, Box, Figma)
// ============================================================================

export const documentAdapter: SourceAdapter = {
  prefixes: ['notion_', 'drive_', 'box_', 'figma_', 'dropbox_', 'confluence_'],

  adapt(sourceTable, sourceId, rawData, userId) {
    let content = '';
    const entities: Record<string, any> = { people: [], references: [] };
    const metadata: Record<string, any> = {};

    if (typeof rawData === 'string') {
      content = rawData;
    } else if (rawData && typeof rawData === 'object') {
      if (rawData.title || rawData.name) {
        metadata.title = rawData.title || rawData.name;
        content = `Title: ${metadata.title}\n\n`;
      }
      if (rawData.created_by || rawData.author) {
        const author = rawData.created_by || rawData.author;
        entities.people.push(typeof author === 'string' ? author : author.name || 'Unknown');
      }
      if (rawData.last_edited_by) {
        entities.people.push(typeof rawData.last_edited_by === 'string' ? rawData.last_edited_by : rawData.last_edited_by.name || '');
      }

      content += rawData.content || rawData.body || rawData.text || JSON.stringify(rawData);

      if (rawData.url || rawData.link) {
        metadata.url = rawData.url || rawData.link;
        entities.references.push(metadata.url);
      }
    }

    return {
      source_table: sourceTable,
      source_id: sourceId,
      user_id: userId,
      content,
      entities,
      metadata,
      category: 'DOCUMENT',
    };
  },
};

// ============================================================================
// ECOMMERCE ADAPTER (Shopify, WooCommerce, Stripe)
// ============================================================================

export const ecommerceAdapter: SourceAdapter = {
  prefixes: ['shopify_', 'woocommerce_', 'stripe_', 'square_'],

  adapt(sourceTable, sourceId, rawData, userId) {
    let content = '';
    const entities: Record<string, any> = { people: [], products: [], amounts: [] };
    const metadata: Record<string, any> = {};

    if (typeof rawData === 'string') {
      content = rawData;
    } else if (rawData && typeof rawData === 'object') {
      const parts: string[] = [];

      if (rawData.customer || rawData.customer_name) {
        const customer = rawData.customer_name || rawData.customer?.name || rawData.customer;
        entities.people.push(typeof customer === 'string' ? customer : 'Unknown Customer');
      }
      if (rawData.product || rawData.product_name || rawData.line_items) {
        const items = rawData.line_items || [{ name: rawData.product || rawData.product_name }];
        for (const item of items) {
          if (item.name) entities.products.push(item.name);
        }
      }
      if (rawData.total || rawData.amount) {
        const amount = rawData.total || rawData.amount;
        const currency = rawData.currency || 'USD';
        entities.amounts.push({ value: parseFloat(amount), currency });
      }
      if (rawData.status) metadata.status = rawData.status;

      content = JSON.stringify(rawData, null, 2);
    }

    return {
      source_table: sourceTable,
      source_id: sourceId,
      user_id: userId,
      content,
      entities,
      metadata,
      category: 'ECOMMERCE',
    };
  },
};

// ============================================================================
// WEB ADAPTER (Cloudflare, Analytics)
// ============================================================================

export const webAdapter: SourceAdapter = {
  prefixes: ['cloudflare_', 'analytics_', 'web_'],

  adapt(sourceTable, sourceId, rawData, userId) {
    const content = typeof rawData === 'string' ? rawData : JSON.stringify(rawData, null, 2);
    return {
      source_table: sourceTable,
      source_id: sourceId,
      user_id: userId,
      content,
      entities: {},
      metadata: typeof rawData === 'object' ? rawData : {},
      category: 'WEB',
    };
  },
};

// ============================================================================
// CRM ADAPTER (HubSpot, Salesforce)
// ============================================================================

export const crmAdapter: SourceAdapter = {
  prefixes: ['hubspot_', 'salesforce_', 'crm_'],

  adapt(sourceTable, sourceId, rawData, userId) {
    let content = '';
    const entities: Record<string, any> = { people: [], organizations: [], amounts: [] };
    const metadata: Record<string, any> = {};

    if (typeof rawData === 'string') {
      content = rawData;
    } else if (rawData && typeof rawData === 'object') {
      // CRM records typically have contact/deal/company fields
      if (rawData.contact_name || rawData.name) entities.people.push(rawData.contact_name || rawData.name);
      if (rawData.company || rawData.company_name) entities.organizations.push(rawData.company || rawData.company_name);
      if (rawData.email) metadata.email = rawData.email;
      if (rawData.deal_amount || rawData.amount) {
        entities.amounts.push({ value: parseFloat(rawData.deal_amount || rawData.amount), currency: rawData.currency || 'USD' });
      }
      if (rawData.stage || rawData.status) metadata.stage = rawData.stage || rawData.status;

      content = JSON.stringify(rawData, null, 2);
    }

    return {
      source_table: sourceTable,
      source_id: sourceId,
      user_id: userId,
      content,
      entities,
      metadata,
      category: 'CRM',
    };
  },
};

// ============================================================================
// FALLBACK ADAPTER
// ============================================================================

export const fallbackAdapter: SourceAdapter = {
  prefixes: [],

  adapt(sourceTable, sourceId, rawData, userId) {
    return {
      source_table: sourceTable,
      source_id: sourceId,
      user_id: userId,
      content: typeof rawData === 'string' ? rawData : JSON.stringify(rawData, null, 2),
      entities: {},
      metadata: {},
      category: 'UNCATEGORIZED',
    };
  },
};

// ============================================================================
// ADAPTER REGISTRY
// ============================================================================

const ALL_ADAPTERS: SourceAdapter[] = [
  databaseAdapter,
  emailAdapter,
  communicationAdapter,
  documentAdapter,
  ecommerceAdapter,
  webAdapter,
  crmAdapter,
];

/**
 * Get the appropriate adapter for a source table.
 * Falls back to generic adapter if no specific one matches.
 */
export function getAdapter(sourceTable: string): SourceAdapter {
  const lower = sourceTable.toLowerCase();
  for (const adapter of ALL_ADAPTERS) {
    if (adapter.prefixes.some(prefix => lower.startsWith(prefix))) {
      return adapter;
    }
  }
  return fallbackAdapter;
}

// ============================================================================
// HELPERS
// ============================================================================

function extractNameFromEmail(email: string): string {
  // "John Doe <john@example.com>" → "John Doe"
  const nameMatch = email.match(/^"?([^"<]+)"?\s*</);
  if (nameMatch) return nameMatch[1].trim();

  // "john.doe@example.com" → "John Doe"
  const localPart = email.split('@')[0] || email;
  return localPart
    .replace(/[._-]/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim();
}