// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/telegramMarkupGuard.ts — Fase 23.1
//
// Single source of truth para escaping/validación de Telegram message
// content (markup-injection threat). Consumido por:
//   · Schema layer (Fase 23.1) — type catalog
//   · Backend handshake adapter (Fase 23.2) — assembleRequest auto-escape
//   · UI handshake adapter (Fase 23.3) — validateBody warning rules
//   · Tests cross-layer
//
// Threat model
// ────────────
// Telegram Bot API soporta 3 parse modes para mensajes formateados:
//   · `MarkdownV2` — strict (default recommendation, tightest spec)
//   · `HTML`       — limited tag whitelist (b/i/u/s/code/pre/a)
//   · `Markdown`   — legacy (deprecated, less strict)
//
// Cuando un user binding es `static` con literal markup chars (e.g.
// `*bold*` o `<b>bold</b>`), el text DEBE estar escapado correctamente
// por el parse mode correspondiente. Si NO se escapa:
//   · MarkdownV2: caracter reservado sin backslash → server rejects
//     `Bad Request: can't parse entities`
//   · HTML: char reservado sin entity → markup-injection (un `<script>`
//     legítimo no se escapa pero raw `<` rompe parser)
//
// El guard provee:
//   · `escapeMarkdownV2`/`escapeHTML`/`escapeMarkdownLegacy` — escapers
//   · `escapeForParseMode(text, parseMode)` — dispatch helper
//   · `containsUnescapedMarkupChars(text, parseMode)` — detection para
//     UI validateBody warnings (suggest escaping or removing parse_mode)
//   · `validateInlineKeyboard(kb)` — composite type structural check
//
// MarkdownV2 reserved chars (Bot API official list)
// ──────────────────────────────────────────────────
//   _  *  [  ]  (  )  ~  `  >  #  +  -  =  |  {  }  .  !
// Cualquier char en este set NO precedido por `\` es interpretado como
// markup. El escape es `\` + char (single backslash en source code es
// literal `\` cuando wrap en backtick template, pero como JS string
// literal requiere `\\`).
//
// HTML reserved chars
// ───────────────────
//   <  >  &
// Escape: `<` → `&lt;`, `>` → `&gt;`, `&` → `&amp;`. Tag whitelist es
// validation distinta (no parte de este guard — Bot API enforce server-side).
//
// Markdown legacy reserved chars (deprecated parse_mode='Markdown')
// ────────────────────────────────────────────────────────────────
//   _  *  `  [
// Less strict; chars distintos NO requieren escape. Mantenido aquí solo
// para back-compat — recomendar siempre MarkdownV2 a usuarios nuevos.
// ═══════════════════════════════════════════════════════════════════

export type TelegramParseMode = 'MarkdownV2' | 'HTML' | 'Markdown';

/**
 * Reserved chars per parse mode. Used by `containsUnescapedMarkupChars`
 * detection (warning del UI validateBody) — NOT used directly by
 * `escape*` functions which iterate char-by-char.
 */
export const MARKDOWN_V2_RESERVED: ReadonlyArray<string> = [
  '_', '*', '[', ']', '(', ')', '~', '`', '>', '#',
  '+', '-', '=', '|', '{', '}', '.', '!',
];

export const MARKDOWN_LEGACY_RESERVED: ReadonlyArray<string> = [
  '_', '*', '`', '[',
];

export const HTML_RESERVED: ReadonlyArray<string> = ['<', '>', '&'];

const MD_V2_SET = new Set<string>(MARKDOWN_V2_RESERVED);
const MD_LEGACY_SET = new Set<string>(MARKDOWN_LEGACY_RESERVED);

// ────────────────────────────────────────────────────────────────────
// Escapers
// ────────────────────────────────────────────────────────────────────

/**
 * Escape `_*[]()~` etc. preceding each reserved char with `\`. Idempotent
 * NOT — calling twice produces double-escape (preserved chars become
 * `\\_` etc.). Caller responsibility: detect if text already escaped
 * before re-applying (use `containsUnescapedMarkupChars` to gate).
 */
export function escapeMarkdownV2(text: string): string {
  if (typeof text !== 'string' || !text) return text ?? '';
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (MD_V2_SET.has(ch)) out += '\\';
    out += ch;
  }
  return out;
}

/**
 * Escape `&<>` con HTML entities. Order matters: `&` first to avoid
 * double-escaping `&lt;` → `&amp;lt;`.
 */
export function escapeHTML(text: string): string {
  if (typeof text !== 'string' || !text) return text ?? '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Legacy Markdown (parse_mode='Markdown') — escape `_*\`[`. Less strict
 * than MarkdownV2. Deprecated by Telegram — exposed for back-compat only.
 */
export function escapeMarkdownLegacy(text: string): string {
  if (typeof text !== 'string' || !text) return text ?? '';
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (MD_LEGACY_SET.has(ch)) out += '\\';
    out += ch;
  }
  return out;
}

/**
 * Dispatch escaper. Returns text unchanged when parseMode unknown
 * (defensive: don't break unrelated content).
 */
export function escapeForParseMode(text: string, parseMode: string | undefined): string {
  switch (parseMode) {
    case 'MarkdownV2': return escapeMarkdownV2(text);
    case 'HTML':       return escapeHTML(text);
    case 'Markdown':   return escapeMarkdownLegacy(text);
    default:           return text ?? '';
  }
}

// ────────────────────────────────────────────────────────────────────
// Detection — UI warnings
// ────────────────────────────────────────────────────────────────────

/**
 * Detect reserved chars NOT preceded by `\` (MarkdownV2/legacy) o NOT
 * encoded as entity (HTML). Used by validateBody UI rule to warn cuando
 * static-bound text mezcla markup chars con parse_mode set — caller
 * either intends formatting (OK if balanced) o leaked content (suggest
 * escape or remove parse_mode).
 *
 * NOTE: este es heuristic — no full parser (un MarkdownV2 con `*bold*`
 * balanced es válido aunque tenga unescaped `*`s; el Telegram server
 * los interpreta como entidades). El warning es "suspect, review",
 * NO error blocking.
 */
export function containsUnescapedMarkupChars(
  text:      string,
  parseMode: TelegramParseMode | string | undefined,
): boolean {
  if (typeof text !== 'string' || !text) return false;

  if (parseMode === 'MarkdownV2' || parseMode === 'Markdown') {
    const set = parseMode === 'MarkdownV2' ? MD_V2_SET : MD_LEGACY_SET;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (!set.has(ch)) continue;
      // preceded by `\` → escaped
      if (i > 0 && text[i - 1] === '\\') continue;
      return true;
    }
    return false;
  }

  if (parseMode === 'HTML') {
    // unescaped `<` or `>` not part of `&lt;`/`&gt;` entity
    return /(?:^|[^&])[<>]/.test(text);
  }

  return false;
}

// ────────────────────────────────────────────────────────────────────
// Inline keyboard validation (composite type structural check)
// ────────────────────────────────────────────────────────────────────

export interface InlineKeyboardButton {
  text:                string;
  url?:                string;
  callback_data?:      string;
  switch_inline_query?: string;
  switch_inline_query_current_chat?: string;
  pay?:                boolean;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export interface InlineKeyboardValidationResult {
  ok:        true;
  rows:      number;
  buttons:   number;
}
export interface InlineKeyboardValidationError {
  ok:    false;
  error: string;
}

/**
 * Validate `inline_keyboard` shape:
 *   · Top-level: `{inline_keyboard: ButtonRow[][]}` con ≥1 row
 *   · Each row: array of buttons (≥1)
 *   · Each button: `{text: string}` + ≥1 action property (url/callback_data/etc.)
 *   · Caps: rows ≤100, buttons-per-row ≤8 (Telegram-spec)
 *   · Mutual exclusion: NO two action types per button (URL ⊕ callback_data ⊕ ...)
 *
 * Soft-throws via discriminated result instead de throw/return-undefined
 * para keep validateBody integration ergonomic (push HandshakeValidationIssue
 * con `result.error` directly).
 */
export function validateInlineKeyboard(
  kb: unknown,
): InlineKeyboardValidationResult | InlineKeyboardValidationError {
  if (!kb || typeof kb !== 'object') {
    return { ok: false, error: 'inline_keyboard: must be an object' };
  }
  const root = kb as { inline_keyboard?: unknown };
  if (!Array.isArray(root.inline_keyboard)) {
    return { ok: false, error: "inline_keyboard: missing or invalid 'inline_keyboard' array" };
  }
  const rows = root.inline_keyboard;
  if (rows.length === 0) {
    return { ok: false, error: 'inline_keyboard: must contain ≥1 row' };
  }
  if (rows.length > 100) {
    return { ok: false, error: `inline_keyboard: too many rows (${rows.length}). Telegram limit: 100.` };
  }

  let totalButtons = 0;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) {
      return { ok: false, error: `inline_keyboard: row ${r} is not an array` };
    }
    if (row.length === 0) {
      return { ok: false, error: `inline_keyboard: row ${r} is empty` };
    }
    if (row.length > 8) {
      return { ok: false, error: `inline_keyboard: row ${r} has ${row.length} buttons. Telegram limit: 8 per row.` };
    }
    for (let b = 0; b < row.length; b++) {
      const btn = row[b];
      if (!btn || typeof btn !== 'object') {
        return { ok: false, error: `inline_keyboard: row ${r} button ${b} is not an object` };
      }
      const button = btn as Record<string, unknown>;
      if (typeof button.text !== 'string' || button.text.length === 0) {
        return { ok: false, error: `inline_keyboard: row ${r} button ${b} missing 'text'` };
      }
      const actionKeys = ['url', 'callback_data', 'switch_inline_query', 'switch_inline_query_current_chat', 'pay'];
      const presentActions = actionKeys.filter((k) => button[k] !== undefined);
      if (presentActions.length === 0) {
        return { ok: false, error: `inline_keyboard: row ${r} button ${b} requires one of: ${actionKeys.join(', ')}` };
      }
      if (presentActions.length > 1) {
        return { ok: false, error: `inline_keyboard: row ${r} button ${b} has multiple action types (${presentActions.join(', ')}). Pick one.` };
      }
      totalButtons += 1;
    }
  }
  return { ok: true, rows: rows.length, buttons: totalButtons };
}
