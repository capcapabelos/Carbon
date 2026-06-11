// lib/pipelines/compilers/date-time.ts
// ═══════════════════════════════════════════════════════════════════
// Phase F — Date & Time transforms.
// ═══════════════════════════════════════════════════════════════════

import {
  addColumnStep,
  CompileFn,
  quoteIdent,
  quoteLiteral,
  requireColumn,
  requireNumber,
  requireString,
} from './_helpers';
import { toCanonicalName } from '@/lib/types/base-types';

const UNIT_DIVISOR_SECONDS: Record<string, number> = {
  Seconds: 1,
  Minutes: 60,
  Hours:   3600,
  Days:    86400,
  Weeks:   604800,
  Months:  2629800,    // approx — 30.44 days
  Years:   31557600,   // approx — 365.25 days
};

const UNIT_INTERVAL_SQL: Record<string, string> = {
  Seconds: 'second',
  Minutes: 'minute',
  Hours:   'hour',
  Days:    'day',
  Weeks:   'week',
  Months:  'month',
  Years:   'year',
};

const TRUNCATE_UNIT_SQL: Record<string, string> = {
  Second: 'second',
  Minute: 'minute',
  Hour:   'hour',
  Day:    'day',
  Week:   'week',
  Month:  'month',
  Year:   'year',
};

const compileDateDifference: CompileFn = (state, inputRef, inputSchema) => {
  const left   = requireString(state.params.left,   'Date difference: left');
  const right  = requireString(state.params.right,  'Date difference: right');
  const unit   = String(state.params.unit ?? 'Days');
  const output = requireString(state.params.output, 'Date difference: output');
  const divisor = UNIT_DIVISOR_SECONDS[unit];
  if (!divisor) throw new Error(`Date difference: unsupported unit "${unit}"`);
  requireColumn(inputSchema, left,  'Date difference left');
  requireColumn(inputSchema, right, 'Date difference right');
  const expr = `(EXTRACT(EPOCH FROM (${quoteIdent(left)}::timestamp - ${quoteIdent(right)}::timestamp)) / ${divisor})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Decimal');
};

const compileDateFormat: CompileFn = (state, inputRef, inputSchema) => {
  const column  = requireString(state.params.column,  'Date format: column');
  const pattern = String(state.params.pattern ?? 'YYYY-MM-DD');
  const output  = String(state.params.output ?? '{col}_formatted').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Date format');
  // Pattern is passed verbatim to TO_CHAR; Postgres tokens (YYYY, MM,
  // DD, HH24, MI, SS) are documented in the field's helperText.
  const expr = `TO_CHAR(${quoteIdent(column)}, ${quoteLiteral(pattern)})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'String');
};

const compileAddValueToDate: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Add value to date: column');
  const amount = requireNumber(state.params.amount, 'Add value to date: amount');
  const unit   = String(state.params.unit ?? 'Days');
  const output = String(state.params.output ?? '{col}_shifted').replace(/\{col\}/g, column);
  const intervalUnit = UNIT_INTERVAL_SQL[unit];
  if (!intervalUnit) throw new Error(`Add value to date: unsupported unit "${unit}"`);
  const inputCol = requireColumn(inputSchema, column, 'Add value to date');
  const expr = `(${quoteIdent(column)} + INTERVAL '${amount} ${intervalUnit}')`;
  return addColumnStep(inputRef, inputSchema, expr, output, inputCol.type);
};

const compileTruncateDate: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Truncate date: column');
  const unit   = String(state.params.unit ?? 'Day');
  const output = String(state.params.output ?? '{col}_truncated').replace(/\{col\}/g, column);
  const truncUnit = TRUNCATE_UNIT_SQL[unit];
  if (!truncUnit) throw new Error(`Truncate date: unsupported unit "${unit}"`);
  const inputCol = requireColumn(inputSchema, column, 'Truncate date');
  const expr = `DATE_TRUNC(${quoteLiteral(truncUnit)}, ${quoteIdent(column)})`;
  return addColumnStep(inputRef, inputSchema, expr, output, inputCol.type);
};

const compileExtractYear: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Extract year: column');
  const output = String(state.params.output ?? '{col}_year').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Extract year');
  return addColumnStep(
    inputRef, inputSchema,
    `EXTRACT(YEAR FROM ${quoteIdent(column)})::int`,
    output, 'Integer',
  );
};

const compileExtractMonth: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Extract month: column');
  const output = String(state.params.output ?? '{col}_month').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Extract month');
  return addColumnStep(
    inputRef, inputSchema,
    `EXTRACT(MONTH FROM ${quoteIdent(column)})::int`,
    output, 'Integer',
  );
};

// ── Q.Date Phase A — period boundaries ──────────────────────────────
// "Last day of period" snaps to the end of the containing Week (Mon-
// based), Month, Quarter, or Year. The DATE_TRUNC + interval idiom is
// canonical Postgres.

const PERIOD_INTERVAL: Record<string, { trunc: string; offset: string }> = {
  Week:    { trunc: 'week',    offset: '6 days'           },
  Month:   { trunc: 'month',   offset: '1 month - 1 day'  },
  Quarter: { trunc: 'quarter', offset: '3 months - 1 day' },
  Year:    { trunc: 'year',    offset: '1 year - 1 day'   },
};

const compileLastDayOfPeriod: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Last day of period: column');
  const period = String(state.params.period ?? 'Month');
  const meta   = PERIOD_INTERVAL[period];
  if (!meta) throw new Error(`Last day of period: unsupported period "${period}"`);
  const output = String(state.params.output ?? '{col}_last_day').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Last day of period');
  // The cast back to ::date strips any time component the input may
  // carry (timestamp inputs collapse to the last calendar day).
  const expr = `(DATE_TRUNC('${meta.trunc}', ${quoteIdent(column)}) + INTERVAL '${meta.offset}')::date`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Date');
};

// "Next day (weekday)" — find the next occurrence of weekday W after
// the column value, STRICTLY (so if col is already on W, we jump 7
// days). Postgres dow: Sun=0..Sat=6.
const WEEKDAY_DOW: Record<string, number> = {
  Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3,
  Thursday: 4, Friday: 5, Saturday: 6,
};

const compileNextDay: CompileFn = (state, inputRef, inputSchema) => {
  const column  = requireString(state.params.column,  'Next day: column');
  const weekday = requireString(state.params.weekday, 'Next day: weekday');
  const dow = WEEKDAY_DOW[weekday];
  if (dow === undefined) throw new Error(`Next day: unsupported weekday "${weekday}"`);
  const output = String(state.params.output ?? '{col}_next').replace(/\{col\}/g, column);
  const inputCol = requireColumn(inputSchema, column, 'Next day');
  // Strict-next formula: ((target - curr - 1 + 7) % 7) + 1 ∈ [1..7].
  const expr =
    `(${quoteIdent(column)} + ` +
    `(((${dow} - EXTRACT(DOW FROM ${quoteIdent(column)})::int - 1 + 7) % 7) + 1) ` +
    `* INTERVAL '1 day')`;
  return addColumnStep(inputRef, inputSchema, expr, output, inputCol.type);
};

// ── Q.Date Phase B — now / current ──────────────────────────────────

const compileCurrentDate: CompileFn = (state, inputRef, inputSchema) => {
  const output = requireString(state.params.output, 'Current date: output');
  return addColumnStep(inputRef, inputSchema, 'CURRENT_DATE', output, 'Date');
};

const compileCurrentTimestamp: CompileFn = (state, inputRef, inputSchema) => {
  const output = requireString(state.params.output, 'Current timestamp: output');
  return addColumnStep(inputRef, inputSchema, 'NOW()', output, 'Timestamp');
};

// ── Q.Date Phase C — mirror + generic part extract ──────────────────

const compileSubtractValueFromDate: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Subtract value from date: column');
  const amount = requireNumber(state.params.amount, 'Subtract value from date: amount');
  const unit   = String(state.params.unit ?? 'Days');
  const output = String(state.params.output ?? '{col}_shifted').replace(/\{col\}/g, column);
  const intervalUnit = UNIT_INTERVAL_SQL[unit];
  if (!intervalUnit) throw new Error(`Subtract value from date: unsupported unit "${unit}"`);
  const inputCol = requireColumn(inputSchema, column, 'Subtract value from date');
  const expr = `(${quoteIdent(column)} - INTERVAL '${amount} ${intervalUnit}')`;
  return addColumnStep(inputRef, inputSchema, expr, output, inputCol.type);
};

// `EXTRACT(field FROM ...)` — Postgres tokens. We map the user-visible
// labels (which include spaces) onto Postgres keywords. ISO day-of-
// week / ISO year use the ISO 8601 calendar (Mon=1..Sun=7).
const PART_TO_SQL: Record<string, string> = {
  'Year':            'YEAR',
  'Month':           'MONTH',
  'Day':             'DAY',
  'Hour':            'HOUR',
  'Minute':          'MINUTE',
  'Second':          'SECOND',
  'Day of week':     'DOW',
  'Day of year':     'DOY',
  'Quarter':         'QUARTER',
  'Week':            'WEEK',
  'ISO day of week': 'ISODOW',
  'ISO year':        'ISOYEAR',
};

// `Second` returns a fractional value (e.g. `12.345`) — keep as
// Decimal for that one. Everything else collapses to integers.
function partOutputType(part: string): string {
  return part === 'Second' ? 'Decimal' : 'Integer';
}

const compileExtractDatePart: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Extract date part: column');
  const part   = requireString(state.params.part,   'Extract date part: part');
  const sqlPart = PART_TO_SQL[part];
  if (!sqlPart) throw new Error(`Extract date part: unsupported part "${part}"`);
  // Output naming swaps {part} for a snake-cased version of the label.
  const partSlug = part.toLowerCase().replace(/\s+/g, '_');
  const output = String(state.params.output ?? '{col}_{part}')
    .replace(/\{col\}/g, column)
    .replace(/\{part\}/g, partSlug);
  requireColumn(inputSchema, column, 'Extract date part');
  const outType = partOutputType(part);
  // Cast Integer outputs explicitly so downstream type inference is
  // predictable; let Decimal/Second stay as numeric (no cast).
  const cast = outType === 'Integer' ? '::int' : '';
  const expr = `EXTRACT(${sqlPart} FROM ${quoteIdent(column)})${cast}`;
  return addColumnStep(inputRef, inputSchema, expr, output, outType);
};

// ── Q.Date Phase D — timezone ───────────────────────────────────────
// Phase F4 — the operation depends on whether the input already carries
// a zone:
//   • timestamptz (our canonical `Timestamp` — "Date + time with
//     timezone"): the instant is absolute, so expressing it in another
//     zone is a SINGLE `AT TIME ZONE to`. The old double form
//     `(col AT TIME ZONE from) AT TIME ZONE to` re-anchored the wall
//     time and SHIFTED THE ACTUAL INSTANT (12:00Z with from=NY became
//     07:00Z) — a silent corruption of the product's main timestamp type.
//   • naive timestamp (no zone): keep the double form — interpret the
//     wall time AS `from`, then express it in `to`.

const compileChangeTimeZone: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Change timestamp time zone: column');
  const from   = requireString(state.params.from,   'Change timestamp time zone: from');
  const to     = requireString(state.params.to,     'Change timestamp time zone: to');
  const output = String(state.params.output ?? '{col}_tz').replace(/\{col\}/g, column);
  const inputCol = requireColumn(inputSchema, column, 'Change timestamp time zone');
  // We DON'T validate the IANA zone strings — Postgres errors are
  // surfaced via the preview path with a clear message.
  const colRef = quoteIdent(column);
  const isZoneAware = toCanonicalName(inputCol.type) === 'Timestamp';
  const expr = isZoneAware
    ? `(${colRef} AT TIME ZONE ${quoteLiteral(to)})`
    : `((${colRef} AT TIME ZONE ${quoteLiteral(from)}) AT TIME ZONE ${quoteLiteral(to)})`;
  return addColumnStep(inputRef, inputSchema, expr, output, inputCol.type);
};

// ── Q.Date Phase E — time unit conversion ───────────────────────────
// Same shape as Q.Numeric distance/weight: factor table normalised to
// seconds, conversion = col * (factors[from] / factors[to]).

const TIME_UNIT_TO_SECONDS: Record<string, number> = {
  Milliseconds: 0.001,
  Seconds:      1,
  Minutes:      60,
  Hours:        3600,
  Days:         86400,
  Weeks:        604800,
};

const compileConvertTimeUnits: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Convert between time units: column');
  const from   = requireString(state.params.from,   'Convert between time units: from');
  const to     = requireString(state.params.to,     'Convert between time units: to');
  const output = String(state.params.output ?? '{col}_converted').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Convert between time units');
  const fromFactor = TIME_UNIT_TO_SECONDS[from];
  const toFactor   = TIME_UNIT_TO_SECONDS[to];
  if (fromFactor === undefined) throw new Error(`Convert between time units: unknown source unit "${from}"`);
  if (toFactor   === undefined) throw new Error(`Convert between time units: unknown target unit "${to}"`);
  if (from === to) {
    const inputCol = requireColumn(inputSchema, column);
    return addColumnStep(inputRef, inputSchema, quoteIdent(column), output, inputCol.type);
  }
  const ratio = fromFactor / toFactor;
  return addColumnStep(
    inputRef, inputSchema,
    `(${quoteIdent(column)} * ${ratio})`,
    output, 'Decimal',
  );
};

export const DATE_TIME_COMPILERS = {
  'Date difference':   compileDateDifference,
  'Date format':       compileDateFormat,
  'Add value to date': compileAddValueToDate,
  'Truncate date':     compileTruncateDate,
  'Extract year':      compileExtractYear,
  'Extract month':     compileExtractMonth,
  // Q.Date — Phase A
  'Last day of period':           compileLastDayOfPeriod,
  'Next day':                     compileNextDay,
  // Q.Date — Phase B
  'Current date':                 compileCurrentDate,
  'Current timestamp':            compileCurrentTimestamp,
  // Q.Date — Phase C
  'Subtract value from date':     compileSubtractValueFromDate,
  'Extract date part':            compileExtractDatePart,
  // Q.Date — Phase D
  'Change timestamp time zone':   compileChangeTimeZone,
  // Q.Date — Phase E
  'Convert between time units':   compileConvertTimeUnits,
} as const;
