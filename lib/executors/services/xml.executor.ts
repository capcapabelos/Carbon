// lib/executors/services/xml.executor.ts
// ============================================================================
// XML Executor — converts between XML and JSON
// Uses built-in string parsing (no fast-xml-parser — not in project deps)
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

// ────────────────────────────────────────────────────────────────────────────
// Minimal XML → JSON parser (covers common cases: attributes, text, nesting)
// ────────────────────────────────────────────────────────────────────────────
function parseXml(xml: string): Record<string, any> {
  // Strip XML declaration and comments
  const clean = xml
    .replace(/<\?xml[^>]*\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();

  function parseNode(str: string): any {
    str = str.trim();

    // Text node
    if (!str.startsWith('<')) return str;

    const tagMatch = str.match(/^<([^\s/>]+)([^>]*)>([\s\S]*)<\/\1>$/) ||
                     str.match(/^<([^\s/>]+)([^>]*)\/>$/);

    if (!tagMatch) {
      // Try text content between tags
      const inner = str.replace(/^<[^>]+>/, '').replace(/<\/[^>]+>$/, '');
      return inner.trim();
    }

    const [, tagName, attrsStr, innerContent = ''] = tagMatch;
    const result: Record<string, any> = {};

    // Parse attributes
    const attrRegex = /(\w[\w-]*)="([^"]*)"/g;
    let attrMatch;
    while ((attrMatch = attrRegex.exec(attrsStr)) !== null) {
      result[`@_${attrMatch[1]}`] = attrMatch[2];
    }

    // Parse children
    const childRegex = /<([^\s/>]+)[^>]*>[\s\S]*?<\/\1>|<[^\s/>]+[^>]*\/>/g;
    const children: RegExpExecArray[] = [];
    let childMatch;
    while ((childMatch = childRegex.exec(innerContent)) !== null) {
      children.push(childMatch);
    }

    if (children.length === 0) {
      // Leaf node
      const text = innerContent.trim();
      if (Object.keys(result).length === 0) return text || null;
      if (text) result['#text'] = text;
    } else {
      // Group repeated child tags as arrays
      const seen = new Map<string, any[]>();
      for (const child of children) {
        const childTagMatch = child[0].match(/^<([^\s/>]+)/);
        if (!childTagMatch) continue;
        const childTag = childTagMatch[1];
        if (!seen.has(childTag)) seen.set(childTag, []);
        seen.get(childTag)!.push(parseNode(child[0]));
      }
      for (const [childTag, values] of seen) {
        result[childTag] = values.length === 1 ? values[0] : values;
      }
    }

    return result;
  }

  try {
    const rootMatch = clean.match(/^<([^\s/>]+)/);
    if (!rootMatch) return { value: clean };
    const rootTag = rootMatch[1];
    return { [rootTag]: parseNode(clean) };
  } catch {
    return { value: clean };
  }
}

// ────────────────────────────────────────────────────────────────────────────
// JSON → XML serializer
// ────────────────────────────────────────────────────────────────────────────
function jsonToXml(obj: any, tagName = 'root', indent = 0): string {
  const pad = '  '.repeat(indent);

  if (obj === null || obj === undefined) return `${pad}<${tagName}/>`;

  if (typeof obj !== 'object') {
    const escaped = String(obj)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return `${pad}<${tagName}>${escaped}</${tagName}>`;
  }

  if (Array.isArray(obj)) {
    return obj.map(item => jsonToXml(item, tagName, indent)).join('\n');
  }

  // Extract attributes (keys starting with @_)
  const attrs = Object.entries(obj)
    .filter(([k]) => k.startsWith('@_'))
    .map(([k, v]) => ` ${k.slice(2)}="${v}"`)
    .join('');

  const children = Object.entries(obj).filter(([k]) => !k.startsWith('@_'));

  if (children.length === 0) return `${pad}<${tagName}${attrs}/>`;

  const textEntry = children.find(([k]) => k === '#text');
  if (textEntry && children.length === 1) {
    return `${pad}<${tagName}${attrs}>${textEntry[1]}</${tagName}>`;
  }

  const inner = children
    .filter(([k]) => k !== '#text')
    .map(([k, v]) => {
      if (Array.isArray(v)) return v.map(item => jsonToXml(item, k, indent + 1)).join('\n');
      return jsonToXml(v, k, indent + 1);
    })
    .join('\n');

  return `${pad}<${tagName}${attrs}>\n${inner}\n${pad}</${tagName}>`;
}

export const xmlExecutor: ServiceExecutor = {
  name: 'XML',

  supportedOperations: ['xml:jsonToXml', 'xml:xmlToJson'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const mode: 'xmlToJson' | 'jsonToXml' = parameters.mode || 'xmlToJson';
      const propertyName: string = parameters.propertyName || 'data';

      if (mode === 'xmlToJson') {
        const xmlString: string = typeof parameters.inputData === 'string'
          ? parameters.inputData
          : (parameters[propertyName] || parameters.xml || '');

        if (!xmlString.trim()) {
          return { success: false, error: 'No XML input provided.' };
        }

        const json = parseXml(xmlString);
        return {
          success: true,
          data: json,
          meta: { mode: 'xmlToJson', inputLength: xmlString.length },
        };
      }

      // jsonToXml
      const input = parameters.inputData ?? parameters[propertyName] ?? parameters.json;
      let obj: any;

      if (typeof input === 'string') {
        try { obj = JSON.parse(input); } catch { obj = { value: input }; }
      } else {
        obj = input ?? {};
      }

      const rootTag: string = parameters.rootTag || 'root';
      const xmlDeclaration: boolean = parameters.options?.xmlDeclaration ?? true;

      let xmlOutput = jsonToXml(obj, rootTag);
      if (xmlDeclaration) {
        xmlOutput = `<?xml version="1.0" encoding="UTF-8"?>\n${xmlOutput}`;
      }

      return {
        success: true,
        data: { xml: xmlOutput },
        meta: { mode: 'jsonToXml', outputLength: xmlOutput.length },
      };
    } catch (err: any) {
      return { success: false, error: `XML node error: ${err.message}` };
    }
  },
};
