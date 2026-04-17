// lib/workers/utils/content-cleaner.ts
/**
 * Content Cleaner for Data Signals — v2
 *
 * GOAL: What gets stored in data_signals.raw_content should be
 * something an LLM can read and extract actual business knowledge from.
 * 
 * This means: NO markdown formatting, NO empty fields, NO operational
 * boilerplate, NO "Unknown" values, NO redundant labels.
 *
 * BEFORE (what adapters generate — markdown for humans):
 *   "# Cloudflare Account Overview\n\n**Account:** Unknown\n
 *    **Account ID:** Unknown\n**Email:** Unknown\n
 *    **Extracted At:** 2026-02-08T18:36:56.346Z\n\n
 *    ## Accessible Resources (0/1)\n\n
 *    ## Denied Resources (1)\n\n
 *    - ❌ **Zones & Domains** — No permission\n\n
 *    ## Infrastructure Summary\n\n
 *    - **Domains/Zones:** 0\n- **Active Zones:** 0"
 *
 * AFTER (what we store — dense facts only):
 *   "Cloudflare account: no accessible resources. Zones & Domains
 *    denied (no permission). No domains or zones configured."
 *
 * PRINCIPLE: If a field has no value, don't mention it at all.
 * If a section has nothing useful, skip it entirely.
 */

// ============================================================================
// CONTENT CLEANING
// ============================================================================

/**
 * Convert adapter markdown to clean LLM-readable text.
 * Aggressively strips anything that doesn't carry semantic value.
 */
export function cleanContentForLLM(markdown: string): string {
  if (!markdown || typeof markdown !== 'string') return '';

  let text = markdown;

  // ── PHASE 1: Remove visual noise ──

  // Remove all emoji
  text = text.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE00}-\u{FE0F}\u{1FA00}-\u{1FAFF}\u{200D}\u{FE0E}\u{FE0F}]/gu, '');
  text = text.replace(/[✅❌⚠️💡📊📦🧹🔍🔄⏰💓⚡🧠🎯📥⚙️☁️🟣🟡🔒🌐⭐🏷️📁📄🗂️📋🔗💬🕐]/g, '');

  // Remove code fences and inline code
  text = text.replace(/```[\s\S]*?```/g, '');
  text = text.replace(/`([^`]+)`/g, '$1');

  // Remove markdown links [text](url) → text
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

  // Remove horizontal rules
  text = text.replace(/^[-*_]{3,}$/gm, '');

  // Remove "_(... and N more)_" truncation hints
  text = text.replace(/_?\(?\.\.\.\s*and\s+\d+\s+more\)?_?/gi, '');

  // ── PHASE 2: Remove empty/unknown values ──
  // These are the biggest source of noise — fields the adapter wrote
  // even though there was no actual data.

  // Remove lines where value is "Unknown", empty, "N/A", "?", "none", or just whitespace
  // Patterns: "**Field:** Unknown", "- **Field:** ?", "Field: N/A"
  text = text.replace(/^.*?:\s*(?:Unknown|N\/A|n\/a|none|\?|—|-|)\s*$/gm, '');

  // Remove lines that are just "**Field:**" with nothing after (empty value)
  text = text.replace(/^.*?\*\*[^*]+\*\*:?\s*$/gm, '');

  // Remove timestamp lines (Extracted At, ingested_at, etc.) — operational, not semantic
  text = text.replace(/^.*?(?:Extracted At|Ingested At|Synced At|Last Sync|Last Updated):?\s*\d{4}-\d{2}-\d{2}.*$/gim, '');

  // Remove "0 items" resource lines — if there's nothing, don't mention it
  text = text.replace(/^.*?:\s*0\s*(?:items?|records?|entries|files?|zones?|rules?)?\s*$/gim, '');

  // ── PHASE 3: Convert markdown structure to prose ──

  // Remove bold/italic markers
  text = text.replace(/\*\*\*(.+?)\*\*\*/g, '$1');
  text = text.replace(/\*\*(.+?)\*\*/g, '$1');
  text = text.replace(/\*(.+?)\*/g, '$1');
  text = text.replace(/__(.+?)__/g, '$1');
  text = text.replace(/_([^_]+)_/g, '$1');

  // Convert headers: "# Title" → "Title."  "## Section" → "Section:"
  text = text.replace(/^#{1,2}\s+(.+)$/gm, '$1.');
  text = text.replace(/^#{3,6}\s+(.+)$/gm, '$1:');

  // Convert bullet lists to semicolon-separated inline text
  text = collapseBullets(text);

  // ── PHASE 4: Collapse structure ──

  // Remove empty lines
  text = text.split('\n').filter(line => line.trim().length > 0).join(' ');

  // Collapse multiple spaces
  text = text.replace(/\s{2,}/g, ' ');

  // Fix double punctuation
  text = text.replace(/([.;:,])\s*\1/g, '$1');
  text = text.replace(/\.\s*:/g, ':');
  text = text.replace(/:\s*\./g, '.');
  text = text.replace(/;\s*\./g, '.');
  text = text.replace(/\.\s*;/g, '.');

  // Remove orphan punctuation at start
  text = text.replace(/^\s*[.;:,]\s*/, '');

  // ── PHASE 5: Final quality pass ──

  // Remove redundant section headers that carry no information
  text = text.replace(/\bInfrastructure Summary\b[.:;]?\s*/gi, '');
  text = text.replace(/\bAccessible Resources?\s*\(\d+\/\d+\)\b[.:;]?\s*/gi, (match) => {
    const nums = match.match(/(\d+)\/(\d+)/);
    if (nums) return `${nums[1]} of ${nums[2]} resource types accessible. `;
    return '';
  });
  text = text.replace(/\bDenied\s*(?:\/\s*Unavailable)?\s*(?:Resources?)?\s*\(\d+\)\b[.:;]?\s*/gi, '');

  // If after all cleaning the content is basically empty, say so
  const trimmed = text.trim();
  if (trimmed.length < 20) {
    return 'No meaningful data extracted from this service.';
  }

  return trimmed;
}

/**
 * Collapse bullet lists into inline semicolon-separated text.
 * Skip bullets that are just noise.
 */
function collapseBullets(text: string): string {
  const lines = text.split('\n');
  const result: string[] = [];
  let bulletBuffer: string[] = [];

  function flushBullets() {
    if (bulletBuffer.length === 0) return;
    const valid = bulletBuffer.filter(b => b.trim().length > 2);
    if (valid.length > 0) {
      result.push(valid.join('; ') + '.');
    }
    bulletBuffer = [];
  }

  for (const line of lines) {
    const bulletMatch = line.match(/^\s*[-*+]\s+(.+)/);
    if (bulletMatch) {
      let content = bulletMatch[1].trim();
      if (content === '—' || content === '-' || content.length < 2) continue;
      content = content.replace(/\s*—\s*$/, '');
      bulletBuffer.push(content);
    } else {
      flushBullets();
      result.push(line);
    }
  }
  flushBullets();

  return result.join('\n');
}

// ============================================================================
// METADATA CLEANING
// ============================================================================

const NOISE_METADATA_KEYS = new Set([
  'ingestion_source',
  'ingestion_source_type',
  'direct_persist',
  'job_type',
  'ingested_at',
  'strategy',
  'resource_key',
]);

/**
 * Clean metadata: keep only fields with actual semantic value.
 */
export function cleanMetadataForLLM(metadata: Record<string, any>): Record<string, any> {
  if (!metadata || typeof metadata !== 'object') return {};

  const cleaned: Record<string, any> = {};

  for (const [key, value] of Object.entries(metadata)) {
    if (NOISE_METADATA_KEYS.has(key)) continue;
    if (value === null || value === undefined || value === '') continue;
    if (value === false) continue;
    if (value === 'Unknown' || value === 'unknown' || value === 'N/A') continue;
    if (typeof value === 'number' && value === 0) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue;

    cleaned[key] = value;
  }

  return cleaned;
}

// ============================================================================
// SUMMARY GENERATION
// ============================================================================

/**
 * Generate a concise summary that tells the LLM what this data_signal contains.
 */
export function generateCleanSummary(
  service: string,
  resourceKey: string,
  itemCount: number,
  extraContext?: Record<string, any>
): string {
  if (itemCount === 0 && resourceKey !== 'account_overview') {
    return `${service}: no ${resourceKey.replace(/_/g, ' ')} data available`;
  }

  switch (resourceKey) {
    case 'account_overview': {
      const acc = extraContext?.accessible_count || 0;
      if (acc === 0) return `${service} account connected but no resource access`;
      const name = extraContext?.accountName;
      return name
        ? `${service} account "${name}" with ${acc} resource types`
        : `${service} account with ${acc} resource types`;
    }
    case 'dns_records': return `${itemCount} DNS records`;
    case 'ssl_certificates': return `${itemCount} SSL/TLS certificates`;
    case 'page_rules': return `${itemCount} page rules`;
    case 'firewall_rules': return `${itemCount} firewall rules`;
    case 'workers_routes': return `${itemCount} Workers routes`;
    case 'contacts': return `${itemCount} CRM contacts`;
    case 'companies': return `${itemCount} companies in CRM`;
    case 'deals': {
      const val = extraContext?.total_pipeline_value;
      return val ? `${itemCount} deals (pipeline: ${val})` : `${itemCount} deals`;
    }
    case 'tickets': return `${itemCount} support tickets`;
    case 'deal_pipelines': return `${itemCount} sales pipelines`;
    case 'ticket_pipelines': return `${itemCount} ticket pipelines`;
    case 'owners': return `${itemCount} team members`;
    case 'lists': return `${itemCount} contact/deal lists`;
    case 'email_events': return `${itemCount} email events`;
    case 'file_details': {
      const comps = extraContext?.total_components;
      return comps ? `${itemCount} design files, ${comps} components` : `${itemCount} design files`;
    }
    case 'files_catalog': return `${itemCount} Figma files`;
    case 'file_comments': return `${itemCount} design comments`;
    case 'file_versions': return `${itemCount} version entries`;
    case 'projects': return `${itemCount} Figma projects`;
    case 'team_components': return `${itemCount} design components`;
    case 'team_styles': return `${itemCount} design styles`;
    case 'notes': return `${itemCount} CRM notes`;
    case 'emails': return `${itemCount} logged emails`;
    case 'calls': return `${itemCount} call records`;
    case 'meetings': return `${itemCount} meetings`;
    case 'tasks': return `${itemCount} tasks`;
    default: return `${itemCount} ${resourceKey.replace(/_/g, ' ')} records`;
  }
}

// ============================================================================
// COMBINED ENTRY POINT
// ============================================================================

/**
 * Clean everything before persisting to data_signals.
 * Used by cloudflare-worker, hubspot-worker, figma-worker.
 */
export function prepareForPersist(
  service: string,
  resourceKey: string,
  rawMarkdown: string,
  rawMetadata: Record<string, any>,
  itemCount: number
): {
  content: string;
  summary: string;
  metadata: Record<string, any>;
} {
  return {
    content: cleanContentForLLM(rawMarkdown),
    summary: generateCleanSummary(service, resourceKey, itemCount, rawMetadata),
    metadata: cleanMetadataForLLM(rawMetadata),
  };
}
