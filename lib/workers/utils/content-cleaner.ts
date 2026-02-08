// lib/workers/utils/content-cleaner.ts
/**
 * Content Cleaner for Data Signals
 *
 * Problem: Adapters generate markdown (headers, bullets, bold, emoji)
 * which serialized to JSON becomes noisy escape sequences (\n, \n\n, **, #).
 * An LLM reading data_signals sees gibberish instead of concepts.
 *
 * Solution: Convert structured markdown into dense, clean prose
 * that reads naturally — like a briefing document, not a README.
 *
 * BEFORE (stored in DB):
 *   "# Cloudflare Account Overview\n\n**Account:** Acme Corp\n**ID:** abc123\n\n
 *    ## Accessible Resources (3/5)\n\n- ✅ **DNS Records** — 42 items\n
 *    - ✅ **Page Rules** — 3 items\n- ❌ **Workers** (no permission)"
 *
 * AFTER:
 *   "Cloudflare Account Overview. Account: Acme Corp (ID: abc123).
 *    3 of 5 resource types accessible. DNS Records: 42 items.
 *    Page Rules: 3 items. Workers: denied (no permission)."
 */

// ============================================================================
// CONTENT CLEANING
// ============================================================================

/**
 * Convert markdown content to clean, dense LLM-readable prose.
 * Single pass through the content — no regex soup.
 */
export function cleanContentForLLM(markdown: string): string {
  if (!markdown || typeof markdown !== 'string') return '';

  let text = markdown;

  // 1. Remove emoji clutter (✅ ❌ 🔍 📊 💡 📦 🧹 ☁️ etc.)
  text = text.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE00}-\u{FE0F}\u{1FA00}-\u{1FAFF}]/gu, '');
  // Also remove common text emoji like ✅ ❌ which are in different unicode blocks
  text = text.replace(/[✅❌⚠️💡📊📦🧹🔍🔄⏰💓⚡🧠🎯📥⚙️☁️🟣🟡]/g, '');

  // 2. Convert markdown headers to sentence starts
  //    "# Title\n" → "Title. "
  //    "## Section\n" → "Section: "
  text = text.replace(/^#{1,2}\s+(.+)$/gm, '$1.');
  text = text.replace(/^#{3,6}\s+(.+)$/gm, '$1:');

  // 3. Remove bold/italic markers
  text = text.replace(/\*\*\*(.+?)\*\*\*/g, '$1');
  text = text.replace(/\*\*(.+?)\*\*/g, '$1');
  text = text.replace(/\*(.+?)\*/g, '$1');
  text = text.replace(/__(.+?)__/g, '$1');
  text = text.replace(/_(.+?)_/g, '$1');

  // 4. Convert bullet lists to inline comma-separated items
  //    "- Item one\n- Item two\n- Item three" → "Item one; Item two; Item three."
  text = convertBulletListsToInline(text);

  // 5. Remove markdown link syntax [text](url) → text
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

  // 6. Remove code fences and inline code
  text = text.replace(/```[\s\S]*?```/g, '');
  text = text.replace(/`([^`]+)`/g, '$1');

  // 7. Remove horizontal rules
  text = text.replace(/^[-*_]{3,}$/gm, '');

  // 8. Remove italic/parenthetical hints like _(... and 5 more)_
  text = text.replace(/_\(\.{3}\s+and\s+\d+\s+more\)_/g, '');
  text = text.replace(/\(\.{3}\s+and\s+\d+\s+more\)/g, '');

  // 9. Collapse whitespace: multiple newlines → single space
  text = text.replace(/\n{2,}/g, ' ');
  text = text.replace(/\n/g, ' ');

  // 10. Collapse multiple spaces
  text = text.replace(/\s{2,}/g, ' ');

  // 11. Fix punctuation spacing (". ." → ".")
  text = text.replace(/\.\s*\./g, '.');
  text = text.replace(/:\s*\./g, '.');
  text = text.replace(/;\s*\./g, '.');

  // 12. Clean up leading/trailing dots or colons at boundaries
  text = text.replace(/^\s*[.:;]\s*/g, '');

  return text.trim();
}

/**
 * Convert consecutive bullet lines into inline semicolon-separated text.
 * Handles both "- item" and "  - sub-item" patterns.
 */
function convertBulletListsToInline(text: string): string {
  const lines = text.split('\n');
  const result: string[] = [];
  let bulletBuffer: string[] = [];

  function flushBullets() {
    if (bulletBuffer.length > 0) {
      // Join bullets with semicolons, end with period
      const joined = bulletBuffer.join('; ') + '.';
      result.push(joined);
      bulletBuffer = [];
    }
  }

  for (const line of lines) {
    const bulletMatch = line.match(/^\s*[-*+]\s+(.+)/);
    if (bulletMatch) {
      // Clean the bullet content
      let content = bulletMatch[1].trim();
      // Remove trailing em-dash patterns like " — " at end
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

/**
 * Operational fields that add zero value for LLM context.
 * These are internal bookkeeping — strip them.
 */
const NOISE_METADATA_KEYS = new Set([
  'ingestion_source',
  'ingestion_source_type',
  'direct_persist',
  'job_type',
  'ingested_at',
  // Keep: resource_key, item_count, and any domain-specific fields
]);

/**
 * Clean metadata to only keep semantically meaningful fields.
 * An LLM doesn't need to know "ingestion_source: cloudflare_worker".
 */
export function cleanMetadataForLLM(metadata: Record<string, any>): Record<string, any> {
  if (!metadata || typeof metadata !== 'object') return {};

  const cleaned: Record<string, any> = {};

  for (const [key, value] of Object.entries(metadata)) {
    // Skip operational noise
    if (NOISE_METADATA_KEYS.has(key)) continue;

    // Skip empty/null/undefined values
    if (value === null || value === undefined || value === '') continue;

    // Skip false booleans (they don't add info)
    if (value === false) continue;

    // Skip zero counts (no signal)
    if (typeof value === 'number' && value === 0 && key.includes('count')) continue;

    cleaned[key] = value;
  }

  return cleaned;
}

// ============================================================================
// SUMMARY GENERATION
// ============================================================================

/**
 * Generate a concise, informative summary instead of
 * generic "Figma file_details: 5 items" strings.
 */
export function generateCleanSummary(
  service: string,
  resourceKey: string,
  itemCount: number,
  extraContext?: Record<string, any>
): string {
  const resource = resourceKey.replace(/_/g, ' ');

  // Build context-aware summary
  const parts: string[] = [];

  switch (resourceKey) {
    // Cloudflare
    case 'account_overview':
      parts.push(`${service} account`);
      if (extraContext?.accountName) parts.push(`"${extraContext.accountName}"`);
      if (extraContext?.accessible_count !== undefined) {
        parts.push(`with ${extraContext.accessible_count} accessible resource types`);
      }
      break;

    case 'dns_records':
      parts.push(`${itemCount} DNS records`);
      break;

    case 'ssl_certificates':
      parts.push(`${itemCount} SSL certificates`);
      break;

    // HubSpot
    case 'contacts':
      parts.push(`${itemCount} CRM contacts`);
      if (extraContext?.lifecycle_stages) parts.push(`across lifecycle stages`);
      break;

    case 'deals':
      parts.push(`${itemCount} deals`);
      if (extraContext?.total_pipeline_value) parts.push(`totaling ${extraContext.total_pipeline_value}`);
      break;

    case 'companies':
      parts.push(`${itemCount} companies`);
      break;

    case 'tickets':
      parts.push(`${itemCount} support tickets`);
      break;

    // Figma
    case 'file_details':
      parts.push(`${itemCount} Figma design files analyzed`);
      if (extraContext?.total_components) parts.push(`with ${extraContext.total_components} components`);
      break;

    case 'file_comments':
      parts.push(`${itemCount} design comments`);
      break;

    case 'projects':
      parts.push(`${itemCount} Figma projects`);
      break;

    case 'team_components':
      parts.push(`${itemCount} published design system components`);
      break;

    case 'team_styles':
      parts.push(`${itemCount} published design styles`);
      break;

    // Generic fallback
    default:
      parts.push(`${service} ${resource}: ${itemCount} items`);
  }

  return parts.join(' ');
}

// ============================================================================
// COMBINED CLEANER (use in persistToDataSignals)
// ============================================================================

/**
 * Single function to clean everything before persist.
 * Drop this into each worker's persistToDataSignals function.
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