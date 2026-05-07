// lib/executors/services/html.executor.ts
// ============================================================================
// HTML Executor — extracts data from HTML using CSS selectors
// Uses 'cheerio' which is already in project dependencies (^1.2.0)
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

// Lazy-load cheerio to avoid import issues in non-Node environments
async function loadCheerio() {
  // cheerio is confirmed in package.json ^1.2.0
  const { load } = await import('cheerio');
  return load;
}

export const htmlExecutor: ServiceExecutor = {
  name: 'HTML',

  supportedOperations: [
    'html:extractHtmlContent',
    'html:generateHtmlTemplate',
    'html:convertToTable',
  ],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const operation: string = parameters.operation || 'extractHtmlContent';

      // ── Generate HTML Template ──────────────────────────────────────────
      if (operation === 'generateHtmlTemplate') {
        const template: string = parameters.html || '';
        const workflowData = parameters.workflowData || parameters.inputData || {};

        // Simple mustache-style {{variable}} substitution
        const rendered = template.replace(/\{\{([^}]+)\}\}/g, (_, key) => {
          const trimmed = key.trim();
          const value = trimmed.split('.').reduce((obj: any, part: string) => {
            return obj?.[part];
          }, workflowData);
          return value !== undefined ? String(value) : `{{${trimmed}}}`;
        });

        return {
          success: true,
          data: { html: rendered },
          meta: { operation, templateLength: template.length },
        };
      }

      // ── Convert Table to Array ──────────────────────────────────────────
      if (operation === 'convertToTable') {
        const htmlInput: string = typeof parameters.inputData === 'string'
          ? parameters.inputData
          : (parameters.html || '');

        const load = await loadCheerio();
        const $ = load(htmlInput);
        const rows: Record<string, string>[] = [];

        const headers: string[] = [];
        $('table tr:first-child th, table thead th').each((_, el) => {
          headers.push($(el).text().trim());
        });

        $('table tr').each((i, row) => {
          if (i === 0 && headers.length > 0) return; // skip header row
          const cells: string[] = [];
          $(row).find('td, th').each((_, cell) => {
            cells.push($(cell).text().trim());
          });
          if (cells.length > 0) {
            const rowObj: Record<string, string> = {};
            cells.forEach((cell, j) => {
              const key = headers[j] || `column_${j + 1}`;
              rowObj[key] = cell;
            });
            rows.push(rowObj);
          }
        });

        return {
          success: true,
          data: rows,
          meta: { operation, rowCount: rows.length, columnCount: headers.length },
        };
      }

      // ── Extract HTML Content (default) ─────────────────────────────────
      const htmlInput: string = typeof parameters.inputData === 'string'
        ? parameters.inputData
        : (parameters.html || parameters.sourceData || '');

      if (!htmlInput.trim()) {
        return { success: false, error: 'No HTML input provided.' };
      }

      const extractionValues: Array<{
        key: string;
        cssSelector: string;
        returnValue: 'html' | 'text' | 'attribute' | 'value';
        returnAttribute?: string;
        returnArray?: boolean;
      }> = parameters.extractionValues?.values || [];

      if (extractionValues.length === 0) {
        return { success: false, error: 'No extraction values configured.' };
      }

      const load = await loadCheerio();
      const $ = load(htmlInput);
      const result: Record<string, any> = {};

      for (const extraction of extractionValues) {
        const {
          key,
          cssSelector,
          returnValue = 'text',
          returnAttribute = 'href',
          returnArray = false,
        } = extraction;

        if (!key || !cssSelector) continue;

        const elements = $(cssSelector);

        const extractValue = (el: any): string => {
          switch (returnValue) {
            case 'html':      return $(el).html() || '';
            case 'attribute': return $(el).attr(returnAttribute) || '';
            case 'value':     return $(el).val() as string || '';
            case 'text':
            default:          return $(el).text().trim();
          }
        };

        if (returnArray) {
          result[key] = elements.map((_, el) => extractValue(el)).toArray();
        } else {
          result[key] = extractValue(elements.first());
        }
      }

      return {
        success: true,
        data: result,
        meta: {
          operation,
          extractedFields: Object.keys(result).length,
          htmlLength: htmlInput.length,
        },
      };
    } catch (err: any) {
      return { success: false, error: `HTML node error: ${err.message}` };
    }
  },
};
