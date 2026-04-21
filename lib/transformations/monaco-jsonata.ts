// ═══════════════════════════════════════════════════════════════════
// lib/transformations/monaco-jsonata.ts
//
// Fase 5.7 — Registra el lenguaje JSONata en Monaco (tokenizer +
// completion provider) y define los 2 temas storely que extienden
// los ya existentes (SqlEditorTab.tsx) para que el editor de
// expressions encaje visualmente con el resto del IDE.
//
// Diseño
// ──────
// · Registración idempotente — se puede llamar múltiples veces sin
//   duplicar providers.
// · Completion provider acepta un `schemaProvider` callback que
//   devuelve namespaces+fields del schema actual. El editor lo
//   inyecta per-mount.
// · Tokenizer cubre: operators ($, ~>, :=, etc.), paths (a.b.c),
//   function calls ($sum), strings, numbers, booleans, comments.
// ═══════════════════════════════════════════════════════════════════

import type { Monaco } from '@monaco-editor/react';

export const JSONATA_LANGUAGE_ID = 'jsonata';

let registered = false;

// ── Inventario de built-ins JSONata (para autocomplete + signatures) ──

export interface JsonataFunctionDef {
  name:        string;           // con $ prefix
  returnType:  'number' | 'string' | 'boolean' | 'array' | 'object' | 'unknown';
  signature:   string;           // e.g. "$sum(array)"
  description: string;
}

export const JSONATA_FUNCTIONS: JsonataFunctionDef[] = [
  // Numeric
  { name: '$sum',     returnType: 'number', signature: '$sum(array)',               description: 'Sum of numeric array.' },
  { name: '$average', returnType: 'number', signature: '$average(array)',           description: 'Average of numeric array.' },
  { name: '$max',     returnType: 'number', signature: '$max(array)',               description: 'Max of numeric array.' },
  { name: '$min',     returnType: 'number', signature: '$min(array)',               description: 'Min of numeric array.' },
  { name: '$count',   returnType: 'number', signature: '$count(array)',             description: 'Length of array.' },
  { name: '$abs',     returnType: 'number', signature: '$abs(number)',              description: 'Absolute value.' },
  { name: '$round',   returnType: 'number', signature: '$round(number, precision?)',description: 'Round to precision.' },
  { name: '$floor',   returnType: 'number', signature: '$floor(number)',            description: 'Round down.' },
  { name: '$ceil',    returnType: 'number', signature: '$ceil(number)',             description: 'Round up.' },
  { name: '$number',  returnType: 'number', signature: '$number(value)',            description: 'Cast to number.' },
  // String
  { name: '$string',          returnType: 'string', signature: '$string(value)',              description: 'Cast to string.' },
  { name: '$uppercase',       returnType: 'string', signature: '$uppercase(str)',             description: 'ALL CAPS.' },
  { name: '$lowercase',       returnType: 'string', signature: '$lowercase(str)',             description: 'all lowercase.' },
  { name: '$trim',            returnType: 'string', signature: '$trim(str)',                  description: 'Strip whitespace.' },
  { name: '$substring',       returnType: 'string', signature: '$substring(str, start, len?)',description: 'Extract substring.' },
  { name: '$replace',         returnType: 'string', signature: '$replace(str, pattern, sub)', description: 'Replace matches.' },
  { name: '$join',            returnType: 'string', signature: '$join(array, separator?)',    description: 'Join array into string.' },
  { name: '$split',           returnType: 'array',  signature: '$split(str, separator)',      description: 'Split string into array.' },
  { name: '$base64encode',    returnType: 'string', signature: '$base64encode(str)',          description: 'Base64 encode.' },
  { name: '$base64decode',    returnType: 'string', signature: '$base64decode(str)',          description: 'Base64 decode.' },
  { name: '$encodeUrlComponent', returnType: 'string', signature: '$encodeUrlComponent(str)', description: 'URL-encode.' },
  { name: '$decodeUrlComponent', returnType: 'string', signature: '$decodeUrlComponent(str)', description: 'URL-decode.' },
  { name: '$length',          returnType: 'number', signature: '$length(str)',                description: 'Length of string.' },
  { name: '$contains',        returnType: 'boolean',signature: '$contains(str, substr)',      description: 'Does str include substr?' },
  { name: '$match',           returnType: 'array',  signature: '$match(str, regex)',          description: 'Regex matches.' },
  // Date/time
  { name: '$now',       returnType: 'string', signature: '$now()',           description: 'Current ISO-8601 timestamp.' },
  { name: '$millis',    returnType: 'number', signature: '$millis()',        description: 'Unix millis now.' },
  { name: '$toMillis',  returnType: 'number', signature: '$toMillis(iso)',   description: 'ISO → epoch ms.' },
  { name: '$fromMillis',returnType: 'string', signature: '$fromMillis(ms)',  description: 'Epoch ms → ISO.' },
  // Logic
  { name: '$boolean', returnType: 'boolean', signature: '$boolean(value)',   description: 'Cast to boolean.' },
  { name: '$not',     returnType: 'boolean', signature: '$not(expr)',        description: 'Logical NOT.' },
  { name: '$exists',  returnType: 'boolean', signature: '$exists(expr)',     description: 'Does path exist?' },
  // Array/object
  { name: '$keys',     returnType: 'array',   signature: '$keys(object)',         description: 'Keys of object.' },
  { name: '$values',   returnType: 'array',   signature: '$values(object)',       description: 'Values of object.' },
  { name: '$type',     returnType: 'string',  signature: '$type(value)',          description: 'JSON type name.' },
  { name: '$append',   returnType: 'array',   signature: '$append(arr1, arr2)',   description: 'Concatenate arrays.' },
  { name: '$reverse',  returnType: 'array',   signature: '$reverse(array)',       description: 'Reverse array.' },
  { name: '$distinct', returnType: 'array',   signature: '$distinct(array)',      description: 'Remove duplicates.' },
  { name: '$sort',     returnType: 'array',   signature: '$sort(array, fn?)',     description: 'Sort array.' },
  { name: '$map',      returnType: 'array',   signature: '$map(array, fn)',       description: 'Transform each item.' },
  { name: '$filter',   returnType: 'array',   signature: '$filter(array, fn)',    description: 'Keep items matching fn.' },
  { name: '$reduce',   returnType: 'unknown', signature: '$reduce(array, fn, init?)', description: 'Fold array.' },
  { name: '$merge',    returnType: 'object',  signature: '$merge(array_of_obj)',  description: 'Merge objects.' },
];

// ── Schema provider contract ───────────────────────────────────────

export interface JsonataSchemaProvider {
  /** Devuelve namespaces disponibles (e.g. ['upstream','user','workspace','params','now']). */
  listNamespaces(): string[];
  /** Devuelve campos de un namespace (e.g. upstream → ['price','name','items']). */
  listFields(namespace: string): Array<{ name: string; type?: string }>;
}

// ── Registration ───────────────────────────────────────────────────

export function registerJsonataLanguage(monaco: Monaco): void {
  if (registered) return;
  registered = true;

  // ── Language declaration ─────────────────────────────────────────
  monaco.languages.register({ id: JSONATA_LANGUAGE_ID });

  // ── Tokenizer (Monarch) ──────────────────────────────────────────
  monaco.languages.setMonarchTokensProvider(JSONATA_LANGUAGE_ID, {
    defaultToken: '',
    tokenPostfix: '.jsonata',

    keywords: ['and', 'or', 'in', 'not', 'null', 'true', 'false'],
    operators: [
      '=', '!=', '<', '>', '<=', '>=',
      '+', '-', '*', '/', '%',
      '&', '..', ':=', '~>', '#',
    ],

    symbols: /[=><!~?:&|+\-*\/\^%]+/,
    escapes: /\\(?:[abfnrtv\\"']|x[0-9A-Fa-f]{1,4}|u[0-9A-Fa-f]{4})/,

    tokenizer: {
      root: [
        // Functions: $word
        [/\$[a-zA-Z_][\w]*/, 'predefined.jsonata'],
        // Variables (user-defined): $$name
        [/\$\$[a-zA-Z_][\w]*/, 'variable.jsonata'],
        // Namespaces and paths (identifier)
        [/[a-zA-Z_][\w]*/, {
          cases: {
            '@keywords': 'keyword.jsonata',
            '@default':  'identifier.jsonata',
          },
        }],
        // Numbers
        [/\d+\.\d+([eE][+-]?\d+)?/, 'number.float.jsonata'],
        [/\d+/, 'number.jsonata'],
        // Strings
        [/"([^"\\]|\\.)*$/, 'string.invalid.jsonata'],
        [/'([^'\\]|\\.)*$/, 'string.invalid.jsonata'],
        [/"/, 'string.jsonata', '@string_double'],
        [/'/, 'string.jsonata', '@string_single'],
        // Comments
        [/\/\*/, 'comment.jsonata', '@comment'],
        // Delimiters & operators
        [/[{}()\[\]]/, '@brackets'],
        [/[;,.]/, 'delimiter.jsonata'],
        [/@symbols/, {
          cases: {
            '@operators': 'operator.jsonata',
            '@default':   '',
          },
        }],
      ],

      string_double: [
        [/[^\\"]+/,  'string.jsonata'],
        [/@escapes/, 'string.escape.jsonata'],
        [/\\./,      'string.escape.invalid.jsonata'],
        [/"/,        'string.jsonata', '@pop'],
      ],
      string_single: [
        [/[^\\']+/,  'string.jsonata'],
        [/@escapes/, 'string.escape.jsonata'],
        [/\\./,      'string.escape.invalid.jsonata'],
        [/'/,        'string.jsonata', '@pop'],
      ],
      comment: [
        [/[^\/*]+/,  'comment.jsonata'],
        [/\*\//,     'comment.jsonata', '@pop'],
        [/[\/*]/,    'comment.jsonata'],
      ],
    },
  });

  // ── Bracket pairs for editor indent/match ────────────────────────
  monaco.languages.setLanguageConfiguration(JSONATA_LANGUAGE_ID, {
    comments: { blockComment: ['/*', '*/'] },
    brackets: [['{', '}'], ['[', ']'], ['(', ')']],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"', notIn: ['string'] },
      { open: "'", close: "'", notIn: ['string'] },
    ],
    surroundingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
      { open: "'", close: "'" },
    ],
  });

  // ── Token colors (extend storely-dark / storely-light) ───────────
  extendStorelyThemes(monaco);
}

// ── Per-editor completion registration ─────────────────────────────

/**
 * Registra un completion provider para JSONata. El provider consulta
 * el `schemaProvider` cada vez que el user teclea, así el schema puede
 * cambiar dinámicamente. Retorna un `dispose` callback para cleanup en
 * unmount.
 */
export function registerJsonataCompletionProvider(
  monaco: Monaco,
  schemaProvider: JsonataSchemaProvider,
): { dispose: () => void } {
  return monaco.languages.registerCompletionItemProvider(JSONATA_LANGUAGE_ID, {
    triggerCharacters: ['$', '.'],

    provideCompletionItems: (model: any, position: any) => {
      const word = model.getWordUntilPosition(position);
      const lineText = model.getLineContent(position.lineNumber);
      const textBeforeCursor = lineText.substring(0, position.column - 1);

      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber:   position.lineNumber,
        startColumn:     word.startColumn,
        endColumn:       word.endColumn,
      };

      const suggestions: any[] = [];

      // ── Case 1: trigger '$' → built-in functions ──
      if (textBeforeCursor.endsWith('$') || word.word.startsWith('$')) {
        for (const fn of JSONATA_FUNCTIONS) {
          suggestions.push({
            label:            fn.name,
            kind:             monaco.languages.CompletionItemKind.Function,
            detail:           fn.signature,
            documentation:    {
              value: `**${fn.signature}** → \`${fn.returnType}\`\n\n${fn.description}`,
            },
            insertText:       fn.name.slice(1) + '($0)',   // el $ ya está tecleado
            insertTextRules:  monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            range,
            sortText:         '1_' + fn.name,
          });
        }
      }

      // ── Case 2: trigger '.' after namespace → fields ──
      const dotMatch = textBeforeCursor.match(/([a-zA-Z_][\w]*)\.$/);
      if (dotMatch) {
        const ns = dotMatch[1];
        const fields = schemaProvider.listFields(ns);
        for (const f of fields) {
          suggestions.push({
            label:  f.name,
            kind:   monaco.languages.CompletionItemKind.Field,
            detail: f.type ?? 'unknown',
            insertText: f.name,
            range: {
              ...range,
              startColumn: position.column,
              endColumn:   position.column,
            },
            sortText: '2_' + f.name,
          });
        }
      }

      // ── Case 3: fresh token → namespaces ──
      if (!textBeforeCursor.endsWith('.') && !textBeforeCursor.endsWith('$')) {
        for (const ns of schemaProvider.listNamespaces()) {
          suggestions.push({
            label:  ns,
            kind:   monaco.languages.CompletionItemKind.Module,
            detail: 'namespace',
            insertText: ns,
            range,
            sortText: '0_' + ns,
          });
        }
      }

      return { suggestions };
    },
  });
}

// ── Theme extension ────────────────────────────────────────────────

let themesExtended = false;

function extendStorelyThemes(monaco: Monaco): void {
  if (themesExtended) return;
  themesExtended = true;

  // Añadimos reglas JSONata sin romper los temas existentes:
  // definimos temas dedicados que HEREDAN de storely-dark/light.
  monaco.editor.defineTheme('storely-jsonata-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: '',                          foreground: 'cdd6f4' },
      { token: 'comment.jsonata',           foreground: '6c7086', fontStyle: 'italic' },
      { token: 'keyword.jsonata',           foreground: 'cba6f7', fontStyle: 'bold' },
      { token: 'predefined.jsonata',        foreground: '89b4fa', fontStyle: 'bold' },
      { token: 'operator.jsonata',          foreground: '89dceb' },
      { token: 'string.jsonata',            foreground: 'a6e3a1' },
      { token: 'number.jsonata',            foreground: 'fab387' },
      { token: 'number.float.jsonata',      foreground: 'fab387' },
      { token: 'variable.jsonata',          foreground: 'f38ba8' },
      { token: 'identifier.jsonata',        foreground: 'cdd6f4' },
      { token: 'delimiter.jsonata',         foreground: '9399b2' },
    ],
    colors: {
      'editor.background':                  '#1e1e2e',
      'editor.foreground':                  '#cdd6f4',
      'editorLineNumber.foreground':        '#45475a',
      'editor.selectionBackground':         '#45475a80',
      'editor.lineHighlightBackground':     '#31324420',
      'editorCursor.foreground':            '#f5e0dc',
      'editorSuggestWidget.background':     '#181825',
      'editorSuggestWidget.border':         '#313244',
      'editorSuggestWidget.selectedBackground': '#31324480',
      'editorSuggestWidget.highlightForeground': '#89b4fa',
      'scrollbarSlider.background':         '#31324480',
    },
  });

  monaco.editor.defineTheme('storely-jsonata-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: '',                          foreground: '1c2127' },
      { token: 'comment.jsonata',           foreground: '8a9ba8', fontStyle: 'italic' },
      { token: 'keyword.jsonata',           foreground: '7c3aed', fontStyle: 'bold' },
      { token: 'predefined.jsonata',        foreground: '2d72d2', fontStyle: 'bold' },
      { token: 'operator.jsonata',          foreground: '0891b2' },
      { token: 'string.jsonata',            foreground: '166a2d' },
      { token: 'number.jsonata',            foreground: 'a3282b' },
      { token: 'number.float.jsonata',      foreground: 'a3282b' },
      { token: 'variable.jsonata',          foreground: 'c026a3' },
      { token: 'identifier.jsonata',        foreground: '1c2127' },
      { token: 'delimiter.jsonata',         foreground: '738694' },
    ],
    colors: {
      'editor.background':                  '#fafbfc',
      'editor.foreground':                  '#1c2127',
      'editorLineNumber.foreground':        '#b0b8c4',
      'editor.selectionBackground':         'rgba(45,114,210,0.12)',
      'editor.lineHighlightBackground':     'rgba(0,0,0,0.02)',
    },
  });
}
