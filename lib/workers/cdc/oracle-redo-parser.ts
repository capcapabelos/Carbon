// lib/workers/cdc/oracle-redo-parser.ts
// LogMiner does not expose change values as columns — it gives a reconstructed
// SQL_REDO statement per change. This parses those statements back into a row
// image (the same job Debezium's Oracle connector does), for the three DML
// operations LogMiner emits for a captured table:
//
//   INSERT INTO "OWNER"."TABLE"("C1","C2") values ('v1', 123);
//   UPDATE "OWNER"."TABLE" set "C1" = 'v2' where "C2" = 123 and "C1" = 'v1';
//   DELETE FROM "OWNER"."TABLE" where "C1" = 'v1' and "C2" = 123;
//
// With supplemental logging (ALL) COLUMNS, the WHERE of an UPDATE/DELETE carries
// the full prior row image; an UPDATE's after-image = WHERE ⊕ SET. We return the
// after-image for inserts/updates and the prior image for deletes.
//
// MVP scope: handles string / number / NULL / TO_DATE / TO_TIMESTAMP[_TZ] /
// HEXTORAW / EMPTY_(B|C)LOB literals. Unparseable statements (LOB chunks, exotic
// types) return null and the caller skips them with a warning rather than
// corrupting the stream.

export interface ParsedRedo {
  op: 'insert' | 'update' | 'delete';
  /** The row image (after-image for insert/update, prior image for delete). */
  row: Record<string, unknown>;
}

type Tok = { t: 'ident' | 'str' | 'num' | 'kw' | 'punc' | 'null'; v: string };

const KEYWORDS = new Set(['insert', 'into', 'values', 'update', 'set', 'where', 'delete', 'from', 'and', 'or', 'is', 'null']);

function tokenize(sql: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
    if (ch === '"') {
      let j = i + 1, out = '';
      while (j < n) { if (sql[j] === '"') { if (sql[j + 1] === '"') { out += '"'; j += 2; continue; } break; } out += sql[j++]; }
      toks.push({ t: 'ident', v: out }); i = j + 1; continue;
    }
    if (ch === "'") {
      let j = i + 1, out = '';
      while (j < n) { if (sql[j] === "'") { if (sql[j + 1] === "'") { out += "'"; j += 2; continue; } break; } out += sql[j++]; }
      toks.push({ t: 'str', v: out }); i = j + 1; continue;
    }
    if (/[0-9]/.test(ch) || (ch === '-' && /[0-9]/.test(sql[i + 1] || ''))) {
      let j = i + 1;
      while (j < n && /[0-9.eE+\-]/.test(sql[j])) j++;
      toks.push({ t: 'num', v: sql.slice(i, j) }); i = j; continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$#]/.test(sql[j])) j++;
      const word = sql.slice(i, j);
      const low = word.toLowerCase();
      if (low === 'null') toks.push({ t: 'null', v: 'null' });
      else if (KEYWORDS.has(low)) toks.push({ t: 'kw', v: low });
      else toks.push({ t: 'ident', v: word }); // unquoted ident or function name
      i = j; continue;
    }
    if ('(),=;.'.includes(ch)) { toks.push({ t: 'punc', v: ch }); i++; continue; }
    i++; // skip anything else (operators we don't expect in CDC redo)
  }
  return toks;
}

// Read one value starting at idx → { value, next }. Handles literals + the common
// Oracle conversion functions LogMiner emits.
function readValue(toks: Tok[], idx: number): { value: unknown; next: number } {
  const t = toks[idx];
  if (!t) return { value: null, next: idx };
  if (t.t === 'null') return { value: null, next: idx + 1 };
  if (t.t === 'str') return { value: t.v, next: idx + 1 };
  if (t.t === 'num') {
    const num = Number(t.v);
    return { value: Number.isFinite(num) ? num : t.v, next: idx + 1 };
  }
  if (t.t === 'ident') {
    // Function call: FUNC( arg, arg, ... )
    if (toks[idx + 1]?.v === '(') {
      const fn = t.v.toUpperCase();
      const { args, next } = readArgs(toks, idx + 1);
      if (fn.startsWith('TO_DATE') || fn.startsWith('TO_TIMESTAMP')) return { value: args[0] ?? null, next };
      if (fn === 'HEXTORAW') return { value: args[0] ?? null, next };
      if (fn === 'EMPTY_BLOB' || fn === 'EMPTY_CLOB') return { value: null, next };
      return { value: args.length ? args[0] : null, next }; // unknown fn → first arg, best-effort
    }
    return { value: t.v, next: idx + 1 }; // bare ident as a value (rare)
  }
  return { value: null, next: idx + 1 };
}

// Read a parenthesised, comma-separated argument list starting at the '(' idx.
function readArgs(toks: Tok[], openParen: number): { args: unknown[]; next: number } {
  const args: unknown[] = [];
  let i = openParen + 1;
  while (i < toks.length && toks[i].v !== ')') {
    const { value, next } = readValue(toks, i);
    args.push(value);
    i = next;
    if (toks[i]?.v === ',') i++;
  }
  return { args, next: i + 1 }; // skip ')'
}

// Read a parenthesised list of quoted column identifiers: ("C1","C2",...)
function readIdentList(toks: Tok[], openParen: number): { names: string[]; next: number } {
  const names: string[] = [];
  let i = openParen + 1;
  while (i < toks.length && toks[i].v !== ')') {
    if (toks[i].t === 'ident') names.push(toks[i].v);
    i++;
    if (toks[i]?.v === ',') i++;
  }
  return { names, next: i + 1 };
}

// Parse "col = value [and col = value ...]" or "col = value [, col = value ...]"
// (also "col IS NULL"). sep = 'and' (where) or ',' (set). Stops at a keyword.
function readAssignments(toks: Tok[], start: number, sep: 'and' | ','): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let i = start;
  while (i < toks.length) {
    if (toks[i].v === ';') break;
    if (toks[i].t === 'kw' && toks[i].v !== 'and' && toks[i].v !== 'null' && toks[i].v !== 'is') break;
    if (toks[i].t !== 'ident') { i++; continue; }
    const col = toks[i].v;
    i++;
    if (toks[i]?.v === '=') {
      const { value, next } = readValue(toks, i + 1);
      out[col] = value; i = next;
    } else if (toks[i]?.t === 'kw' && toks[i].v === 'is' && toks[i + 1]?.t === 'null') {
      out[col] = null; i += 2;
    }
    // advance past the separator
    if (sep === ',' && toks[i]?.v === ',') i++;
    else if (sep === 'and' && toks[i]?.t === 'kw' && toks[i].v === 'and') i++;
  }
  return out;
}

function indexOfKw(toks: Tok[], kw: string, from = 0): number {
  for (let i = from; i < toks.length; i++) if (toks[i].t === 'kw' && toks[i].v === kw) return i;
  return -1;
}

/** Parse a LogMiner SQL_REDO statement into an op + row image, or null. */
export function parseRedo(sqlRedo: string): ParsedRedo | null {
  if (!sqlRedo) return null;
  const toks = tokenize(sqlRedo);
  if (toks.length === 0) return null;
  const head = toks[0].t === 'kw' ? toks[0].v : '';

  try {
    if (head === 'insert') {
      const lp = toks.findIndex((t) => t.v === '(');
      if (lp < 0) return null;
      const { names, next } = readIdentList(toks, lp);
      const valuesKw = indexOfKw(toks, 'values', next);
      if (valuesKw < 0) return null;
      const vlp = toks.findIndex((t, k) => k > valuesKw && t.v === '(');
      if (vlp < 0) return null;
      const { args } = readArgs(toks, vlp);
      const row: Record<string, unknown> = {};
      names.forEach((name, k) => { row[name] = k < args.length ? args[k] : null; });
      return { op: 'insert', row };
    }

    if (head === 'update') {
      const setKw = indexOfKw(toks, 'set');
      const whereKw = indexOfKw(toks, 'where');
      if (setKw < 0) return null;
      const setImg = readAssignments(toks, setKw + 1, ',');
      const whereImg = whereKw >= 0 ? readAssignments(toks, whereKw + 1, 'and') : {};
      // After-image = full prior image (WHERE, with supplemental ALL) overlaid by SET.
      return { op: 'update', row: { ...whereImg, ...setImg } };
    }

    if (head === 'delete') {
      const whereKw = indexOfKw(toks, 'where');
      const whereImg = whereKw >= 0 ? readAssignments(toks, whereKw + 1, 'and') : {};
      return { op: 'delete', row: whereImg };
    }
  } catch {
    return null;
  }
  return null;
}
