// lib/executors/services/markdown.executor.ts
// ============================================================================
// Markdown Executor — converts between Markdown and HTML
// Uses lightweight built-in regex parser (no 'marked' dep — not in project)
// react-markdown IS in project but it's React-only (client-side)
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

// ────────────────────────────────────────────────────────────────────────────
// Lightweight Markdown → HTML (covers GFM subset)
// ────────────────────────────────────────────────────────────────────────────
function markdownToHtml(md: string): string {
  let html = md;

  // Escape HTML special chars first (then we'll add back our own tags)
  html = html.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // Fenced code blocks (``` ... ```)
  html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) =>
    `<pre><code${lang ? ` class="language-${lang}"` : ''}>${code.trimEnd()}</code></pre>`
  );

  // Headings
  html = html.replace(/^###### (.+)$/gm, '<h6>$1</h6>');
  html = html.replace(/^##### (.+)$/gm, '<h5>$1</h5>');
  html = html.replace(/^#### (.+)$/gm, '<h4>$1</h4>');
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');

  // Horizontal rule
  html = html.replace(/^(---|\*\*\*|___)\s*$/gm, '<hr>');

  // Blockquote
  html = html.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');

  // Unordered list items
  html = html.replace(/^[\-\*\+] (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>\n?)+/g, match => `<ul>\n${match}</ul>\n`);

  // Ordered list items
  html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');

  // Bold + Italic
  html = html.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  html = html.replace(/___(.+?)___/g, '<strong><em>$1</em></strong>');

  // Bold
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/__(.+?)__/g, '<strong>$1</strong>');

  // Italic
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
  html = html.replace(/_(.+?)_/g, '<em>$1</em>');

  // Strikethrough
  html = html.replace(/~~(.+?)~~/g, '<del>$1</del>');

  // Inline code
  html = html.replace(/`(.+?)`/g, '<code>$1</code>');

  // Links
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');

  // Images
  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1">');

  // Paragraphs (double newline = new paragraph)
  html = html.replace(/\n\n+/g, '</p>\n<p>');
  html = `<p>${html}</p>`;

  // Clean up empty paragraphs and wrapped block elements
  html = html.replace(/<p>\s*(<(?:h[1-6]|ul|ol|li|pre|blockquote|hr)[^>]*>)/g, '$1');
  html = html.replace(/(<\/(?:h[1-6]|ul|ol|pre|blockquote|hr)>)\s*<\/p>/g, '$1');
  html = html.replace(/<p>\s*<\/p>/g, '');

  return html.trim();
}

// ────────────────────────────────────────────────────────────────────────────
// Simple HTML → Markdown (basic reverse conversion)
// ────────────────────────────────────────────────────────────────────────────
function htmlToMarkdown(html: string): string {
  let md = html;

  // Remove style/script blocks
  md = md.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
  md = md.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');

  // Pre/code blocks (before inline replacements)
  md = md.replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi,
    (_, code) => `\`\`\`\n${unescapeHtml(code)}\n\`\`\``);

  // Headings
  for (let i = 6; i >= 1; i--) {
    const hashes = '#'.repeat(i);
    md = md.replace(new RegExp(`<h${i}[^>]*>(.*?)<\/h${i}>`, 'gi'),
      (_, content) => `\n${hashes} ${stripTags(content).trim()}\n`);
  }

  // Bold + Italic
  md = md.replace(/<strong><em>(.*?)<\/em><\/strong>/gi, '***$1***');
  md = md.replace(/<b><i>(.*?)<\/i><\/b>/gi, '***$1***');
  md = md.replace(/<strong>(.*?)<\/strong>/gi, '**$1**');
  md = md.replace(/<b>(.*?)<\/b>/gi, '**$1**');
  md = md.replace(/<em>(.*?)<\/em>/gi, '*$1*');
  md = md.replace(/<i>(.*?)<\/i>/gi, '*$1*');
  md = md.replace(/<del>(.*?)<\/del>/gi, '~~$1~~');

  // Inline code
  md = md.replace(/<code>(.*?)<\/code>/gi, '`$1`');

  // Links and images
  md = md.replace(/<img[^>]+src="([^"]*)"[^>]*alt="([^"]*)"[^>]*\/?>/gi, '![$2]($1)');
  md = md.replace(/<a[^>]+href="([^"]*)"[^>]*>(.*?)<\/a>/gi, '[$2]($1)');

  // Lists
  md = md.replace(/<li[^>]*>(.*?)<\/li>/gi, (_, content) => `- ${stripTags(content).trim()}\n`);
  md = md.replace(/<\/?[uo]l[^>]*>/gi, '\n');

  // Blockquote
  md = md.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi,
    (_, content) => content.trim().split('\n').map((l: string) => `> ${l}`).join('\n'));

  // HR
  md = md.replace(/<hr[^>]*\/?>/gi, '\n---\n');

  // Paragraphs and line breaks
  md = md.replace(/<br[^>]*\/?>/gi, '\n');
  md = md.replace(/<\/p>/gi, '\n\n');
  md = md.replace(/<p[^>]*>/gi, '');

  // Strip remaining tags
  md = stripTags(md);

  // Unescape HTML entities
  md = unescapeHtml(md);

  // Clean up excessive newlines
  md = md.replace(/\n{3,}/g, '\n\n').trim();

  return md;
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, '');
}

function unescapeHtml(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export const markdownExecutor: ServiceExecutor = {
  name: 'Markdown',

  supportedOperations: ['markdown:markdownToHtml', 'markdown:htmlToMarkdown'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const mode: 'markdownToHtml' | 'htmlToMarkdown' = parameters.mode || 'markdownToHtml';
      const propertyName: string = parameters.destinationKey || 'html';

      if (mode === 'markdownToHtml') {
        const markdown: string = typeof parameters.inputData === 'string'
          ? parameters.inputData
          : (parameters.markdown || parameters.md || '');

        if (!markdown.trim()) {
          return { success: false, error: 'No markdown input provided.' };
        }

        const html = markdownToHtml(markdown);
        return {
          success: true,
          data: { [propertyName]: html, markdown },
          meta: { mode: 'markdownToHtml', inputLength: markdown.length, outputLength: html.length },
        };
      }

      // htmlToMarkdown
      const html: string = typeof parameters.inputData === 'string'
        ? parameters.inputData
        : (parameters.html || '');

      if (!html.trim()) {
        return { success: false, error: 'No HTML input provided.' };
      }

      const markdownOutput = htmlToMarkdown(html);
      return {
        success: true,
        data: { markdown: markdownOutput, html },
        meta: { mode: 'htmlToMarkdown', inputLength: html.length, outputLength: markdownOutput.length },
      };
    } catch (err: any) {
      return { success: false, error: `Markdown node error: ${err.message}` };
    }
  },
};
