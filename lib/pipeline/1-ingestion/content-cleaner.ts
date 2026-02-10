/**
 * L1: Content Cleaner
 * 
 * Strips noise from raw content before it enters the pipeline.
 * HTML tags, base64 images, excessive whitespace, boilerplate footers,
 * email signatures, etc.
 * 
 * Runs BEFORE extraction. The cleaner the input, the better the entities.
 * 
 * @module lib/pipeline/1-ingestion/content-cleaner
 */

// ============================================================================
// MAIN
// ============================================================================

/**
 * Clean raw content for pipeline processing.
 * Returns cleaned text ready for entity extraction.
 */
export function cleanContent(raw: string, sourceType?: string): string {
  if (!raw || typeof raw !== 'string') return '';

  let text = raw;

  // 1. Remove HTML tags but preserve text content
  text = stripHtml(text);

  // 2. Remove base64 encoded data (images, attachments)
  text = removeBase64(text);

  // 3. Remove URLs (keep domain for entity extraction)
  text = simplifyUrls(text);

  // 4. Source-specific cleaning
  if (sourceType) {
    text = applySourceCleaning(text, sourceType);
  }

  // 5. Remove email signatures and boilerplate
  text = removeEmailSignatures(text);

  // 6. Normalize whitespace
  text = normalizeWhitespace(text);

  // 7. Remove empty lines and trim
  text = text
    .split('\n')
    .filter(line => line.trim().length > 0)
    .join('\n')
    .trim();

  return text;
}

/**
 * Light cleaning — preserves structure but removes obvious noise.
 * Use for DB profiles where structure matters.
 */
export function cleanStructuredContent(raw: string): string {
  if (!raw) return '';

  let text = raw;
  text = removeBase64(text);
  text = normalizeWhitespace(text);
  text = text.trim();

  return text;
}

// ============================================================================
// HTML STRIPPING
// ============================================================================

function stripHtml(text: string): string {
  // Remove script and style blocks entirely
  text = text.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
  text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');

  // Convert common HTML elements to readable text
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/p>/gi, '\n\n');
  text = text.replace(/<\/div>/gi, '\n');
  text = text.replace(/<\/li>/gi, '\n');
  text = text.replace(/<\/tr>/gi, '\n');
  text = text.replace(/<\/h[1-6]>/gi, '\n\n');
  text = text.replace(/<td[^>]*>/gi, ' | ');
  text = text.replace(/<li[^>]*>/gi, '• ');

  // Strip remaining tags
  text = text.replace(/<[^>]+>/g, '');

  // Decode HTML entities
  text = decodeHtmlEntities(text);

  return text;
}

function decodeHtmlEntities(text: string): string {
  const entities: Record<string, string> = {
    '&amp;': '&', '&lt;': '<', '&gt;': '>',
    '&quot;': '"', '&#39;': "'", '&apos;': "'",
    '&nbsp;': ' ', '&mdash;': '—', '&ndash;': '–',
    '&laquo;': '«', '&raquo;': '»',
    '&euro;': '€', '&pound;': '£', '&yen;': '¥',
    '&copy;': '©', '&reg;': '®', '&trade;': '™',
  };

  let result = text;
  for (const [entity, char] of Object.entries(entities)) {
    result = result.replaceAll(entity, char);
  }

  // Numeric entities
  result = result.replace(/&#(\d+);/g, (_, code) => {
    const num = parseInt(code, 10);
    return num > 0 && num < 65536 ? String.fromCharCode(num) : '';
  });

  return result;
}

// ============================================================================
// BASE64 / BINARY REMOVAL
// ============================================================================

function removeBase64(text: string): string {
  // Remove data URLs
  text = text.replace(/data:[a-zA-Z]+\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]{50,}/g, '[binary_data]');

  // Remove standalone base64 blocks (>100 chars of base64 alphabet)
  text = text.replace(/[A-Za-z0-9+/=]{100,}/g, '[encoded_data]');

  return text;
}

// ============================================================================
// URL SIMPLIFICATION
// ============================================================================

function simplifyUrls(text: string): string {
  // Keep domain but strip long query params and paths
  text = text.replace(
    /https?:\/\/([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})(\/[^\s]{80,})/g,
    'https://$1/...'
  );

  return text;
}

// ============================================================================
// SOURCE-SPECIFIC CLEANING
// ============================================================================

function applySourceCleaning(text: string, sourceType: string): string {
  const lower = sourceType.toLowerCase();

  if (lower.includes('gmail') || lower.includes('outlook') || lower.includes('email')) {
    return cleanEmail(text);
  }

  if (lower.includes('slack') || lower.includes('teams')) {
    return cleanChat(text);
  }

  if (lower.includes('notion')) {
    return cleanNotion(text);
  }

  if (lower.includes('drive') || lower.includes('docs')) {
    return cleanDocs(text);
  }

  return text;
}

function cleanEmail(text: string): string {
  // Remove forwarded/reply headers
  text = text.replace(/^-{2,}\s*Forwarded message\s*-{2,}[\s\S]*?(?=\n\n)/gm, '');
  text = text.replace(/^On .+wrote:$/gm, '');
  text = text.replace(/^>{1,}\s?.*$/gm, ''); // Quoted replies

  // Remove common email footers
  text = text.replace(/^--\s*\n[\s\S]*$/m, ''); // Sig separator
  text = text.replace(/^Sent from my (?:iPhone|iPad|Android|Samsung|Galaxy).*$/gim, '');
  text = text.replace(/^Get Outlook for (?:iOS|Android).*$/gim, '');
  text = text.replace(/^This email and any attachments.*$/gim, '');
  text = text.replace(/^CONFIDENTIALITY NOTICE.*$/gim, '');
  text = text.replace(/^This message contains confidential.*$/gim, '');

  // Remove tracking pixels / 1x1 images remnants
  text = text.replace(/\[image:.*?\]/g, '');
  text = text.replace(/\[cid:.*?\]/g, '');

  return text;
}

function cleanChat(text: string): string {
  // Remove Slack/Teams formatting artifacts
  text = text.replace(/<@[A-Z0-9]+>/g, '@user'); // Slack user mentions
  text = text.replace(/<#[A-Z0-9]+\|([^>]+)>/g, '#$1'); // Slack channel refs
  text = text.replace(/<!(here|channel|everyone)>/g, '@$1'); // Slack broadcast

  // Remove reaction emojis formatting
  text = text.replace(/:[a-z_]+:/g, '');

  // Remove "edited" markers
  text = text.replace(/\(edited\)/g, '');

  return text;
}

function cleanNotion(text: string): string {
  // Remove Notion-specific formatting
  text = text.replace(/\[\[.*?\]\]/g, ''); // Notion internal links
  text = text.replace(/\/\/.+?(?=\n|$)/g, ''); // Notion comments

  // Remove toggle/callout markers
  text = text.replace(/^[▸▾►▼]\s*/gm, '');

  return text;
}

function cleanDocs(text: string): string {
  // Remove Google Docs artifacts
  text = text.replace(/\[a\]|\[b\]|\[\d+\]/g, ''); // Annotation markers
  text = text.replace(/Suggested edit.*?(?=\n)/g, ''); // Suggestion notes

  return text;
}

// ============================================================================
// EMAIL SIGNATURES
// ============================================================================

function removeEmailSignatures(text: string): string {
  // Common signature patterns
  const sigPatterns = [
    /^Best(?:\s+regards?)?,?\s*$/im,
    /^Kind(?:\s+regards?)?,?\s*$/im,
    /^Regards,?\s*$/im,
    /^Sincerely,?\s*$/im,
    /^Thanks?,?\s*$/im,
    /^Cheers,?\s*$/im,
    /^Saludos,?\s*$/im,
    /^Un saludo,?\s*$/im,
    /^Atentamente,?\s*$/im,
  ];

  const lines = text.split('\n');
  let cutIndex = lines.length;

  // Find signature start (near the end of the text)
  const searchStart = Math.max(0, lines.length - 15);
  for (let i = searchStart; i < lines.length; i++) {
    const line = lines[i].trim();
    if (sigPatterns.some(p => p.test(line))) {
      cutIndex = i;
      break;
    }
  }

  // Only cut if it's near the end (don't accidentally cut mid-content)
  if (cutIndex > lines.length * 0.6) {
    return lines.slice(0, cutIndex).join('\n');
  }

  return text;
}

// ============================================================================
// WHITESPACE
// ============================================================================

function normalizeWhitespace(text: string): string {
  // Collapse multiple spaces to one
  text = text.replace(/[ \t]+/g, ' ');

  // Collapse 3+ newlines to 2
  text = text.replace(/\n{3,}/g, '\n\n');

  // Remove trailing spaces on each line
  text = text.replace(/ +$/gm, '');

  return text;
}