// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/telegramMarkupGuard.test.ts — Fase 23.1
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  containsUnescapedMarkupChars,
  escapeForParseMode,
  escapeHTML,
  escapeMarkdownLegacy,
  escapeMarkdownV2,
  HTML_RESERVED,
  MARKDOWN_LEGACY_RESERVED,
  MARKDOWN_V2_RESERVED,
  validateInlineKeyboard,
} from './telegramMarkupGuard';

// ════════════════════════════════════════════════════════════════════
// Reserved char sets
// ════════════════════════════════════════════════════════════════════

describe('reserved char sets', () => {
  it('MarkdownV2 has 18 chars per Telegram official spec', () => {
    expect(MARKDOWN_V2_RESERVED).toHaveLength(18);
    for (const ch of ['_', '*', '[', ']', '(', ')', '~', '`', '>', '#', '+', '-', '=', '|', '{', '}', '.', '!']) {
      expect(MARKDOWN_V2_RESERVED).toContain(ch);
    }
  });
  it('Markdown legacy has 4 chars', () => {
    expect(MARKDOWN_LEGACY_RESERVED).toEqual(['_', '*', '`', '[']);
  });
  it('HTML has 3 chars (<>&)', () => {
    expect(HTML_RESERVED).toEqual(['<', '>', '&']);
  });
});

// ════════════════════════════════════════════════════════════════════
// escapeMarkdownV2
// ════════════════════════════════════════════════════════════════════

describe('escapeMarkdownV2', () => {
  it('escapes single reserved char', () => {
    expect(escapeMarkdownV2('hello.world')).toBe('hello\\.world');
  });
  it('escapes all 18 reserved chars in single text', () => {
    const all = '_*[]()~`>#+-=|{}.!';
    const expected = '\\_\\*\\[\\]\\(\\)\\~\\`\\>\\#\\+\\-\\=\\|\\{\\}\\.\\!';
    expect(escapeMarkdownV2(all)).toBe(expected);
  });
  it('preserves unreserved chars (letters, digits, spaces)', () => {
    expect(escapeMarkdownV2('Hello World 123')).toBe('Hello World 123');
  });
  it('preserves emojis (multibyte chars)', () => {
    expect(escapeMarkdownV2('Hello 🎉')).toBe('Hello 🎉');
  });
  it('handles empty string', () => {
    expect(escapeMarkdownV2('')).toBe('');
  });
  it('handles null/undefined gracefully', () => {
    expect(escapeMarkdownV2(null as any)).toBe('');
    expect(escapeMarkdownV2(undefined as any)).toBe('');
  });
  it('handles non-string input gracefully', () => {
    expect(escapeMarkdownV2(123 as any)).toBe(123);
  });
  it('NOT idempotent — calling twice double-escapes', () => {
    const once = escapeMarkdownV2('a.b');         // a\.b
    const twice = escapeMarkdownV2(once);          // a\\\.b (escapes the backslash too? no — `\` not reserved)
    // Actually `\` is NOT in MD_V2 reserved set, so it's preserved.
    // The `.` was already escaped, so escapeMarkdownV2 sees the `.` again and adds `\` before it.
    expect(twice).toBe('a\\\\.b');                 // result: `a\\.b` literal (2 backslashes + . escaped)
  });
});

// ════════════════════════════════════════════════════════════════════
// escapeHTML
// ════════════════════════════════════════════════════════════════════

describe('escapeHTML', () => {
  it('escapes < > &', () => {
    expect(escapeHTML('<b>bold</b>')).toBe('&lt;b&gt;bold&lt;/b&gt;');
  });
  it('escapes ampersand BEFORE angle brackets (avoid double-escape)', () => {
    expect(escapeHTML('A & B < C')).toBe('A &amp; B &lt; C');
    expect(escapeHTML('a&b')).toBe('a&amp;b');
  });
  it('preserves non-reserved chars', () => {
    expect(escapeHTML("hello \"quoted\" world")).toBe("hello \"quoted\" world");
  });
  it('handles empty / null', () => {
    expect(escapeHTML('')).toBe('');
    expect(escapeHTML(null as any)).toBe('');
  });
});

// ════════════════════════════════════════════════════════════════════
// escapeMarkdownLegacy
// ════════════════════════════════════════════════════════════════════

describe('escapeMarkdownLegacy', () => {
  it('escapes _ * ` [', () => {
    expect(escapeMarkdownLegacy('_*`[')).toBe('\\_\\*\\`\\[');
  });
  it('does NOT escape MarkdownV2-only chars', () => {
    expect(escapeMarkdownLegacy('hello.world!')).toBe('hello.world!');
    expect(escapeMarkdownLegacy('a-b+c=d')).toBe('a-b+c=d');
  });
});

// ════════════════════════════════════════════════════════════════════
// escapeForParseMode dispatcher
// ════════════════════════════════════════════════════════════════════

describe('escapeForParseMode', () => {
  it('dispatches to MarkdownV2 escaper', () => {
    expect(escapeForParseMode('a.b', 'MarkdownV2')).toBe('a\\.b');
  });
  it('dispatches to HTML escaper', () => {
    expect(escapeForParseMode('<a>', 'HTML')).toBe('&lt;a&gt;');
  });
  it('dispatches to Markdown legacy escaper', () => {
    expect(escapeForParseMode('a_b', 'Markdown')).toBe('a\\_b');
  });
  it('returns text unchanged when parseMode unknown/undefined', () => {
    expect(escapeForParseMode('a.b!', undefined)).toBe('a.b!');
    expect(escapeForParseMode('a.b!', 'unknownMode')).toBe('a.b!');
  });
});

// ════════════════════════════════════════════════════════════════════
// containsUnescapedMarkupChars detection
// ════════════════════════════════════════════════════════════════════

describe('containsUnescapedMarkupChars', () => {
  describe('MarkdownV2', () => {
    it('detects unescaped reserved char', () => {
      expect(containsUnescapedMarkupChars('hello.world', 'MarkdownV2')).toBe(true);
      expect(containsUnescapedMarkupChars('*bold*', 'MarkdownV2')).toBe(true);
    });
    it('does NOT detect when char escaped with backslash', () => {
      expect(containsUnescapedMarkupChars('hello\\.world', 'MarkdownV2')).toBe(false);
      expect(containsUnescapedMarkupChars('\\*not bold\\*', 'MarkdownV2')).toBe(false);
    });
    it('returns false for plain text', () => {
      expect(containsUnescapedMarkupChars('Hello World', 'MarkdownV2')).toBe(false);
    });
    it('returns false for empty', () => {
      expect(containsUnescapedMarkupChars('', 'MarkdownV2')).toBe(false);
    });
  });

  describe('HTML', () => {
    it('detects unescaped < or >', () => {
      expect(containsUnescapedMarkupChars('<b>', 'HTML')).toBe(true);
      expect(containsUnescapedMarkupChars('hello > world', 'HTML')).toBe(true);
    });
    it('does NOT detect when escaped as entity', () => {
      expect(containsUnescapedMarkupChars('&lt;b&gt;', 'HTML')).toBe(false);
    });
    it('returns false for plain text', () => {
      expect(containsUnescapedMarkupChars('Hello world', 'HTML')).toBe(false);
    });
  });

  describe('Markdown legacy', () => {
    it('detects unescaped _ * ` [', () => {
      expect(containsUnescapedMarkupChars('a_b', 'Markdown')).toBe(true);
    });
    it('does NOT trigger for MarkdownV2-only chars', () => {
      expect(containsUnescapedMarkupChars('a.b!', 'Markdown')).toBe(false);
      expect(containsUnescapedMarkupChars('a-b=c', 'Markdown')).toBe(false);
    });
  });

  describe('unknown / no parse mode', () => {
    it('returns false', () => {
      expect(containsUnescapedMarkupChars('a.b!*[]', undefined)).toBe(false);
      expect(containsUnescapedMarkupChars('a.b!*[]', 'unknown' as any)).toBe(false);
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// validateInlineKeyboard
// ════════════════════════════════════════════════════════════════════

describe('validateInlineKeyboard', () => {
  it('accepts valid 1-button keyboard', () => {
    const r = validateInlineKeyboard({
      inline_keyboard: [[{ text: 'Hi', url: 'https://example.com' }]],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.rows).toBe(1);
      expect(r.buttons).toBe(1);
    }
  });

  it('accepts multi-row multi-button', () => {
    const r = validateInlineKeyboard({
      inline_keyboard: [
        [{ text: 'A', callback_data: 'a' }, { text: 'B', callback_data: 'b' }],
        [{ text: 'C', callback_data: 'c' }],
      ],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.rows).toBe(2);
      expect(r.buttons).toBe(3);
    }
  });

  it('accepts all action types', () => {
    const actions: any[] = [
      { text: 'URL',                 url:                              'https://x.com' },
      { text: 'Callback',            callback_data:                    'cb' },
      { text: 'Switch',              switch_inline_query:              'q' },
      { text: 'SwitchCurr',          switch_inline_query_current_chat: 'q' },
      { text: 'Pay',                 pay:                              true },
    ];
    for (const btn of actions) {
      const r = validateInlineKeyboard({ inline_keyboard: [[btn]] });
      expect(r.ok).toBe(true);
    }
  });

  it('rejects non-object input', () => {
    expect(validateInlineKeyboard(null).ok).toBe(false);
    expect(validateInlineKeyboard('string').ok).toBe(false);
    expect(validateInlineKeyboard(123).ok).toBe(false);
  });

  it('rejects missing inline_keyboard array', () => {
    const r = validateInlineKeyboard({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/missing or invalid 'inline_keyboard'/);
  });

  it('rejects empty rows', () => {
    const r = validateInlineKeyboard({ inline_keyboard: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/≥1 row/);
  });

  it('rejects too many rows (>100)', () => {
    const rows = Array.from({ length: 101 }, () => [{ text: 'x', callback_data: 'x' }]);
    const r = validateInlineKeyboard({ inline_keyboard: rows });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/too many rows/);
  });

  it('rejects empty row', () => {
    const r = validateInlineKeyboard({ inline_keyboard: [[]] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/row 0 is empty/);
  });

  it('rejects row with >8 buttons', () => {
    const row = Array.from({ length: 9 }, (_, i) => ({ text: `b${i}`, callback_data: String(i) }));
    const r = validateInlineKeyboard({ inline_keyboard: [row] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/limit: 8 per row/);
  });

  it('rejects button missing text', () => {
    const r = validateInlineKeyboard({ inline_keyboard: [[{ url: 'https://x.com' }]] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/missing 'text'/);
  });

  it('rejects button with no action type', () => {
    const r = validateInlineKeyboard({ inline_keyboard: [[{ text: 'X' }]] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/requires one of/);
  });

  it('rejects button with multiple action types', () => {
    const r = validateInlineKeyboard({
      inline_keyboard: [[{ text: 'X', url: 'https://x.com', callback_data: 'cb' }]],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/multiple action types/);
  });

  it('rejects non-array row', () => {
    const r = validateInlineKeyboard({ inline_keyboard: ['not array' as any] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/row 0 is not an array/);
  });

  it('rejects non-object button', () => {
    const r = validateInlineKeyboard({ inline_keyboard: [['not object' as any]] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/button 0 is not an object/);
  });
});
