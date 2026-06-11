// lib/pipelines/compilers/identity.ts
// ═══════════════════════════════════════════════════════════════════
// Phase F — Identity transforms (Email / URL / Phone / UUID).
// ═══════════════════════════════════════════════════════════════════

import {
  addColumnStep,
  buildLenientGuard,
  CompiledStep,
  CompileFn,
  quoteIdent,
  quoteLiteral,
  requireColumn,
  requireString,
  type SchemaColumn,
} from './_helpers';

// Phase 4 — URL decode lenient mode pre-validation. Accepts any
// sequence of non-% chars OR complete `%XX` percent-escapes. Catches
// the common bug of malformed escapes (`%ZZ`, trailing `%`, single-
// digit `%A`) that would otherwise abort the run with a PG decode
// error.
const URL_DECODE_SAFE_REGEX = '^([^%]|%[0-9a-fA-F][0-9a-fA-F])*$';

const EMAIL_REGEX = '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$';

// Looser than RFC4122 strict — accepts any 8-4-4-4-12 hex string with
// the canonical hyphenation. Catches the v1-v5 family without forcing
// callers to know variant/version bytes; data-quality use case.
const UUID_REGEX = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

// Q.Identity Phase A — predicate validators.
// URL_REGEX: requires http/https/ftp scheme + at least one
// non-control char host. Conservative; rejects mailto:/tel:/file:.
const URL_REGEX = '^(https?|ftp)://[^\\s/$.?#][^\\s]*$';

// PHONE_REGEX: optional leading +, then 7-20 chars from digits and
// common separators. Permissive on purpose — locale-specific length
// validation is out-of-scope. Catches "(555) 123-4567", "+1 555-1234",
// "555.123.4567" but rejects clearly-not-phone strings.
const PHONE_REGEX = '^\\+?[0-9\\-\\s().]{7,20}$';

const compileValidateEmail: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Validate email: column');
  const output = String(state.params.output ?? '{col}_is_valid').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Validate email');
  return addColumnStep(
    inputRef, inputSchema,
    `(${quoteIdent(column)} ~ ${quoteLiteral(EMAIL_REGEX)})`,
    output, 'Boolean',
  );
};

const compileExtractDomain: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Extract domain: column');
  const output = String(state.params.output ?? '{col}_domain').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Extract domain');
  // SUBSTRING with regex returns the first capture group. Falls back
  // to NULL when the URL doesn't match (preferred over throwing).
  return addColumnStep(
    inputRef, inputSchema,
    `SUBSTRING(${quoteIdent(column)} FROM ${quoteLiteral('^https?://([^/?#]+)')})`,
    output, 'String',
  );
};

const compileFormatPhone: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Format phone: column');
  const output = String(state.params.output ?? '{col}_formatted').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Format phone');
  // Strip non-digits as a v1 normalisation. Locale-aware formatting
  // (E.164 / National / International) is a pg_libphonenumber
  // extension territory — defer to Phase H.
  return addColumnStep(
    inputRef, inputSchema,
    `REGEXP_REPLACE(${quoteIdent(column)}, '[^0-9+]', '', 'g')`,
    output, 'String',
  );
};

const compileGenerateUuidV4: CompileFn = (state, inputRef, inputSchema) => {
  const output = requireString(state.params.output, 'Generate UUID v4: output');
  // Postgres provides `gen_random_uuid()` via pgcrypto/uuid-ossp —
  // both extensions are enabled on Supabase by default.
  return addColumnStep(inputRef, inputSchema, 'gen_random_uuid()', output, 'UUID');
};

// URL-decode percent-escapes back to their original characters. Postgres
// has no built-in `url_decode`; the standard idiom is to map `+ → space`,
// then turn `%XX` into `\xXX` so `decode(..., 'escape')` produces the
// raw bytes, then read those bytes back as UTF-8 text.
//
// Limits: doesn't validate the % sequence — `%ZZ` survives the regex
// untouched and `decode()` raises an error. Safe behaviour for our
// scope: Postgres errors get surfaced via /preview's error path.
const compileUrlDecode: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column = requireString(state.params.column, 'URL decode: column');
  const output = String(state.params.output ?? '{col}_decoded').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'URL decode');
  const col = quoteIdent(column);
  const strictExpr =
    `convert_from(\n` +
    `      decode(\n` +
    `        replace(replace(${col}, '+', ' '), '%', '\\x'),\n` +
    `        'escape'\n` +
    `      ),\n` +
    `      'UTF8'\n` +
    `    )`;
  // Phase 4 — `on_error: 'Set to NULL'` rejects malformed
  // percent-escapes up front instead of failing at the decode call.
  const onError = String(state.params.on_error ?? 'Abort');
  if (onError !== 'Set to NULL') {
    return addColumnStep(inputRef, inputSchema, strictExpr, output, 'String');
  }
  const { expr, fallback } = buildLenientGuard({
    column,
    safeGuard: `${col}::text ~ ${quoteLiteral(URL_DECODE_SAFE_REGEX)}`,
    strictExpr,
    fallbackExpr: 'NULL',
  });
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'String');
  return { ...step, runtimeFallbacks: [fallback] };
};

const compileIsValidUuid: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Is valid uuid: column');
  const output = String(state.params.output ?? '{col}_is_valid_uuid').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Is valid uuid');
  // Cast to text first so the predicate works on UUID-typed columns
  // (those would otherwise reject the regex operator).
  return addColumnStep(
    inputRef, inputSchema,
    `(${quoteIdent(column)}::text ~ ${quoteLiteral(UUID_REGEX)})`,
    output, 'Boolean',
  );
};

// ── Q.Identity Phase A — Is valid URL / Is valid phone ──────────────

const compileIsValidUrl: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Is valid URL: column');
  const output = String(state.params.output ?? '{col}_is_valid_url').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Is valid URL');
  return addColumnStep(
    inputRef, inputSchema,
    `(${quoteIdent(column)}::text ~ ${quoteLiteral(URL_REGEX)})`,
    output, 'Boolean',
  );
};

const compileIsValidPhone: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Is valid phone: column');
  const output = String(state.params.output ?? '{col}_is_valid_phone').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Is valid phone');
  return addColumnStep(
    inputRef, inputSchema,
    `(${quoteIdent(column)}::text ~ ${quoteLiteral(PHONE_REGEX)})`,
    output, 'Boolean',
  );
};

// ── Q.Identity Phase B — multi-part extracts ────────────────────────
// Each URL part has its own regex. SUBSTRING(col FROM regex) returns
// the first capture group (or NULL on no match). Output schema delta
// is +N (sibling columns, source column stays).

const URL_PART_REGEX: Record<string, string> = {
  protocol: '^([a-zA-Z][a-zA-Z0-9+.-]*):',
  host:     '^[a-zA-Z][a-zA-Z0-9+.-]*://([^/?#:]+)',
  port:     '^[a-zA-Z][a-zA-Z0-9+.-]*://[^/?#:]+:([0-9]+)',
  path:     '^[a-zA-Z][a-zA-Z0-9+.-]*://[^/?#]+(/[^?#]*)',
  query:    '\\?([^#]*)',
  fragment: '#(.*)$',
};

const compileExtractUrlParts: CompileFn = (state, inputRef, inputSchema) => {
  const column   = requireString(state.params.column, 'Extract URL parts: column');
  const partsRaw = requireString(state.params.parts,  'Extract URL parts: parts');
  const prefix   = String(state.params.prefix ?? '');
  requireColumn(inputSchema, column, 'Extract URL parts');

  let parts: unknown[];
  try {
    parts = JSON.parse(partsRaw);
  } catch (e: any) {
    throw new Error(`Extract URL parts: invalid JSON — ${e?.message ?? 'parse error'}`);
  }
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new Error('Extract URL parts: parts must be a non-empty JSON array');
  }

  const projections: string[] = [];
  const newSchemaCols: SchemaColumn[] = [];
  const seenNames = new Set(inputSchema.map((c) => c.name));
  for (const p of parts) {
    if (typeof p !== 'string' || p.trim() === '') {
      throw new Error('Extract URL parts: every part must be a non-empty string');
    }
    const part = p.trim().toLowerCase();
    const regex = URL_PART_REGEX[part];
    if (!regex) {
      throw new Error(
        `Extract URL parts: unsupported part "${part}". Allowed: ${Object.keys(URL_PART_REGEX).join(', ')}`,
      );
    }
    const colName = `${prefix}${part}`;
    if (seenNames.has(colName)) {
      throw new Error(`Extract URL parts: output name "${colName}" collides with an existing column — set a prefix`);
    }
    seenNames.add(colName);
    projections.push(`SUBSTRING(${quoteIdent(column)} FROM ${quoteLiteral(regex)}) AS ${quoteIdent(colName)}`);
    newSchemaCols.push({ name: colName, type: 'String', nullable: true });
  }

  const sql = `  SELECT *,\n         ${projections.join(',\n         ')}\n  FROM ${inputRef}`;
  return { sql, outputSchema: [...inputSchema, ...newSchemaCols] };
};

// Email — only 2 parts; emit both unconditionally. split_part is
// cleaner than regex and returns '' (not NULL) on missing separator,
// matching how data scientists usually want it.
const compileExtractEmailParts: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Extract email parts: column');
  const prefix = String(state.params.prefix ?? '');
  requireColumn(inputSchema, column, 'Extract email parts');

  const localName  = `${prefix}local`;
  const domainName = `${prefix}domain`;
  const seenNames = new Set(inputSchema.map((c) => c.name));
  if (seenNames.has(localName) || seenNames.has(domainName)) {
    throw new Error(
      `Extract email parts: output names "${localName}"/"${domainName}" collide with existing columns — set a prefix`,
    );
  }

  const localExpr  = `split_part(${quoteIdent(column)}::text, '@', 1)`;
  const domainExpr = `split_part(${quoteIdent(column)}::text, '@', 2)`;
  const sql =
    `  SELECT *,\n` +
    `         ${localExpr} AS ${quoteIdent(localName)},\n` +
    `         ${domainExpr} AS ${quoteIdent(domainName)}\n` +
    `  FROM ${inputRef}`;
  return {
    sql,
    outputSchema: [
      ...inputSchema,
      { name: localName,  type: 'String', nullable: true },
      { name: domainName, type: 'String', nullable: true },
    ],
  };
};

// ── Q.Cyber (folded into Identity) — IP validators + canonical ──────
// `pg_input_is_valid(text, regtype)` (PG14+) returns boolean without
// throwing on bad input. Postgres short-circuits AND, so the second
// `family((col::inet))` only runs on already-validated values.

const compileIsValidIpv4: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Is valid IPv4: column');
  const output = String(state.params.output ?? '{col}_is_valid_ipv4').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Is valid IPv4');
  const col = quoteIdent(column);
  return addColumnStep(
    inputRef, inputSchema,
    `(pg_input_is_valid(${col}::text, 'inet') AND family(${col}::inet) = 4)`,
    output, 'Boolean',
  );
};

const compileIsValidIpv6: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Is valid IPv6: column');
  const output = String(state.params.output ?? '{col}_is_valid_ipv6').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Is valid IPv6');
  const col = quoteIdent(column);
  return addColumnStep(
    inputRef, inputSchema,
    `(pg_input_is_valid(${col}::text, 'inet') AND family(${col}::inet) = 6)`,
    output, 'Boolean',
  );
};

// Canonicalisation: text → inet → text triggers Postgres's RFC 5952
// formatting. Wrap in CASE so invalid inputs return NULL instead of
// aborting the whole query.
const compileIpv6ToCanonical: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'IPv6 to canonical format: column');
  const output = String(state.params.output ?? '{col}_canonical').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'IPv6 to canonical format');
  const col = quoteIdent(column);
  // Phase F4 — gate on family = 6. Without it, an IPv4 string ('1.2.3.4')
  // is a valid `inet` and passes straight through unchanged, so a card
  // named "IPv6 to canonical format" silently emitted IPv4 values
  // instead of NULLing them. The family() check is safe inside the THEN
  // branch (the input is already validated by pg_input_is_valid).
  const expr =
    `CASE WHEN pg_input_is_valid(${col}::text, 'inet') AND family(${col}::inet) = 6 ` +
    `THEN (${col}::inet)::text ELSE NULL END`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'String');
};

export const IDENTITY_COMPILERS = {
  'Validate email format':   compileValidateEmail,
  'Extract domain from URL': compileExtractDomain,
  'Format phone number':     compileFormatPhone,
  'Generate UUID v4':        compileGenerateUuidV4,
  'Is valid uuid':           compileIsValidUuid,
  'URL decode':              compileUrlDecode,
  // Q.Identity — Phase A
  'Is valid URL':            compileIsValidUrl,
  'Is valid phone':          compileIsValidPhone,
  // Q.Identity — Phase B
  'Extract URL parts':       compileExtractUrlParts,
  'Extract email parts':     compileExtractEmailParts,
  // Q.Cyber (folded into Identity)
  'Is valid IPv4':                compileIsValidIpv4,
  'Is valid IPv6':                compileIsValidIpv6,
  'IPv6 to canonical format':     compileIpv6ToCanonical,
} as const;
