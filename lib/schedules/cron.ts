// lib/schedules/cron.ts
// ═══════════════════════════════════════════════════════════════════
// config.time → BullMQ repeat spec (5-field cron + IANA timezone).
//
// React-free (mirrors roles.ts) so it's unit-testable and reusable by the
// schedule worker. This is a NEW converter — it does NOT reuse the canvas
// workflow converter (triggerParamsToBullMQRepeat): config.time has a
// different shape (12h hour + meridiem, capitalised singular units, IANA tz).
//
// config.time = { every, unit:'Hour'|'Day'|'Week'|'Month', hour:1-12,
//                 minute:0-59, meridiem:'AM'|'PM', timezone } (TimeSchedulePicker).
//
// Cron note: 'Hour' ignores hour/meridiem ("every N hours at :minute"). Week
// has no clean "every N weeks" in cron, so Week fires WEEKLY on the anchor's
// weekday (every>1 not expressible — documented limitation). Month honours
// every via */N on the month field. Week/Month day-of-* is derived from the
// schedule's created_at anchor (open product decision: fixed vs UI field).
// ═══════════════════════════════════════════════════════════════════

export interface ScheduleTimeConfig {
  every?: number;
  unit?: 'Hour' | 'Day' | 'Week' | 'Month';
  hour?: number;      // 1–12
  minute?: number;    // 0–59
  meridiem?: 'AM' | 'PM';
  timezone?: string;  // IANA
}

export interface CronSpec {
  /** 5-field cron pattern (min hour dom month dow). */
  pattern: string;
  /** IANA timezone for BullMQ RepeatOptions.tz. */
  tz: string;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.trunc(n)));

/** 12h hour + meridiem → 24h (0–23). 12 AM → 0, 12 PM → 12. */
function to24h(hour12: number, meridiem: 'AM' | 'PM'): number {
  const h = clamp(hour12, 1, 12) % 12;
  return meridiem === 'PM' ? h + 12 : h;
}

/**
 * Convert a persisted `config.time` into a BullMQ repeat spec. `anchor` (the
 * schedule's created_at) supplies the day-of-week / day-of-month for Week/Month
 * units; defaults to Monday / day-1 when absent.
 */
export function timeConfigToCron(time: ScheduleTimeConfig, anchor?: Date): CronSpec {
  const every = Math.max(1, clamp(time.every ?? 1, 1, 1000));
  const minute = clamp(time.minute ?? 0, 0, 59);
  const hour24 = to24h(time.hour ?? 12, time.meridiem === 'PM' ? 'PM' : 'AM');
  const tz = time.timezone || 'UTC';

  switch (time.unit) {
    case 'Hour':
      return { pattern: `${minute} */${every} * * *`, tz };
    case 'Week': {
      const dow = anchor ? anchor.getDay() : 1; // 0=Sun … 6=Sat; default Monday
      return { pattern: `${minute} ${hour24} * * ${dow}`, tz };
    }
    case 'Month': {
      const dom = anchor ? anchor.getDate() : 1; // 1–31; default day 1
      return { pattern: `${minute} ${hour24} ${dom} */${every} *`, tz };
    }
    case 'Day':
    default:
      return { pattern: `${minute} ${hour24} */${every} * *`, tz };
  }
}
