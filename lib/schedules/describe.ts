// lib/schedules/describe.ts
// ═══════════════════════════════════════════════════════════════════
// Natural-language description of a schedule — the SSOT phrasing used by the
// list item, the overview, run logs and (later) notifications. React-free so
// it's unit-testable and reusable by the worker.
//
// Covers EVERY buildable artifact type and EVERY config combination: build_type
// (full | connecting + inputs + excluded), all three triggers (update / time /
// manual), multi-target/-trigger multiplicity, waitForAll, and scope. Keeping
// this exhaustive is also a forcing function for the worker's per-type build
// semantics — the vocabulary here and the dispatch in the worker must agree.
// ═══════════════════════════════════════════════════════════════════

export interface ResourceLike { id?: string; type?: string; name?: string }

export interface SchedulePartial {
  targets?: ResourceLike[];
  triggers?: ResourceLike[];
  excluded?: ResourceLike[];
  build_type?: string;     // 'selected' (Full) | 'connecting'
  trigger_type?: string;   // 'update' | 'time' | 'manual'
  scope?: string;          // 'user' | 'project'
  config?: any;            // { time, waitForAll, excludeSome, inputs, projectScope }
}

// ── Per-type vocabulary ──────────────────────────────────────────────
// Count noun for a buildable target type (icon conveys the type; the noun
// only colours the multi-target count, mirroring Foundry's umbrella "Build").
const TYPE_NOUN: Record<string, { one: string; many: string }> = {
  dataset: { one: 'dataset', many: 'datasets' },
  unstructured_dataset: { one: 'dataset', many: 'datasets' },
  media_set: { one: 'media set', many: 'media sets' },
  table_export: { one: 'export', many: 'exports' },
  sync: { one: 'sync', many: 'syncs' },
  trained_model: { one: 'model', many: 'models' },
  training_run: { one: 'model', many: 'models' },
};

// How an update from a trigger type reads (trigger side; covers object_type,
// which is trigger-only, plus the BOTH types). Singular vs plural so the verb
// agrees with the subject count ("X is updated" vs "2 media sets are updated").
const TRIGGER_VERB: Record<string, { one: string; many: string }> = {
  dataset: { one: 'updates', many: 'update' },
  unstructured_dataset: { one: 'updates', many: 'update' },
  media_set: { one: 'is updated', many: 'are updated' },
  sync: { one: 'finishes syncing', many: 'finish syncing' },
  object_type: { one: 'changes', many: 'change' },
};
const GENERIC_VERB = { one: 'updates', many: 'update' };

const UNIT_LABEL: Record<string, { one: string; many: string }> = {
  Hour: { one: 'hour', many: 'hours' },
  Day: { one: 'day', many: 'days' },
  Week: { one: 'week', many: 'weeks' },
  Month: { one: 'month', many: 'months' },
};

function nounFor(types: string[], n: number): string {
  const known = types.filter(Boolean);
  const nouns = known.map(t => TYPE_NOUN[t]).filter(Boolean);
  // All types must be known AND share the same noun (trained_model + training_run
  // → "models"; dataset + unstructured_dataset → "datasets"); else "resources".
  if (nouns.length === known.length && nouns.length > 0) {
    const uniqMany = Array.from(new Set(nouns.map(x => x.many)));
    if (uniqMany.length === 1) return n === 1 ? nouns[0].one : nouns[0].many;
  }
  return n === 1 ? 'resource' : 'resources';
}

function triggerVerb(types: string[], n: number): string {
  const uniq = Array.from(new Set(types.filter(Boolean)));
  const v = uniq.length === 1 && TRIGGER_VERB[uniq[0]] ? TRIGGER_VERB[uniq[0]] : GENERIC_VERB;
  return n === 1 ? v.one : v.many;
}

/** "A", "A and B", "A, B and 2 more". Falls back to a count when unnamed. */
function listNames(items: ResourceLike[], max = 2): string {
  const names = items.map(i => (i?.name || '').trim()).filter(Boolean);
  if (names.length === 0) return `${items.length} ${nounFor(items.map(i => i?.type || ''), items.length)}`;
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length <= max + 1) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

const lowerFirst = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);

// ── Public ───────────────────────────────────────────────────────────

/** "Every day at 10:15 PM", "Every 2 hours", "Every week at 9:00 AM". */
export function describeTime(t: any, opts?: { withTz?: boolean }): string {
  if (!t || typeof t !== 'object') return 'On a schedule';
  const every = Math.max(1, Math.trunc(Number(t.every) || 1));
  const u = UNIT_LABEL[t.unit] || UNIT_LABEL.Day;
  const unit = every === 1 ? u.one : `${every} ${u.many}`;
  if (t.unit === 'Hour') return `Every ${unit}`; // hour cadence ignores HH:MM
  const hh = t.hour ?? 12;
  const mm = String(t.minute ?? 0).padStart(2, '0');
  const mer = t.meridiem || 'PM';
  const tz = opts?.withTz && t.timezone?.trim() ? ` ${t.timezone.trim()}` : '';
  return `Every ${unit} at ${hh}:${mm} ${mer}${tz}`;
}

/** The "what to build" phrase. Umbrella verb "Build" (matches Foundry); the
 *  type lives in the count noun / the icon. Honours connecting + excluded. */
export function describeBuild(s: SchedulePartial): string {
  const targets = s.targets || [];
  const n = targets.length;
  if (n === 0) return 'Build a resource'; // nothing to exclude from an empty build
  const types = targets.map(t => t?.type || '');
  const exclN = s.config?.excludeSome ? (s.excluded?.length || 0) : 0;
  const exclSuffix = exclN > 0 ? `, excluding ${exclN}` : '';

  const inputs = (s.config?.inputs || []) as ResourceLike[];
  // Connecting with inputs reads as a path. Connecting WITHOUT inputs can't occur
  // for a saved schedule (Save requires ≥1 input), so it falls through to Full phrasing.
  if (s.build_type === 'connecting' && inputs.length > 0) {
    return `Build from ${listNames(inputs)} to ${listNames(targets)}${exclSuffix}`;
  }
  if (n === 1) {
    const name = (targets[0]?.name || '').trim() || nounFor([types[0]], 1);
    return `Build ${name}${exclSuffix}`;
  }
  return `Build ${n} ${nounFor(types, n)}${exclSuffix}`;
}

/** The "when to build" phrase, covering update / time / manual. */
export function describeWhen(s: SchedulePartial): string {
  if (s.trigger_type === 'time') return describeTime(s.config?.time);
  if (s.trigger_type === 'manual') return 'Triggered manually';
  const triggers = s.triggers || [];
  const n = triggers.length;
  if (n === 0) return 'When a resource updates';
  if (n === 1) {
    const t = triggers[0];
    const name = (t?.name || '').trim() || nounFor([t?.type || ''], 1);
    return `When ${name} ${triggerVerb([t?.type || ''], 1)}`;
  }
  // Multi-trigger: keep the type-specific noun + verb when homogeneous, fall back
  // to "resources … update" when mixed. Plural verb for both all and any.
  const quant = s.config?.waitForAll === false ? 'any' : 'all';
  const types = triggers.map(t => t?.type || '');
  return `When ${quant} of ${n} ${nounFor(types, n)} ${triggerVerb(types, n)}`;
}

/** Scope phrase. Project names aren't on the row, so we count. */
export function describeScope(s: SchedulePartial): string {
  if (s.scope === 'project') {
    const inc = s.config?.projectScope?.included || [];
    if (inc.length === 1) return 'in 1 project';
    if (inc.length > 1) return `in ${inc.length} projects`;
    return 'in selected projects';
  }
  return 'across all permitted resources';
}

export interface ScheduleDescription {
  build: string;
  when: string;
  scope: string;
  /** One-line sentence for tooltips / aria / logs. */
  full: string;
}

export function describeSchedule(s: SchedulePartial): ScheduleDescription {
  const build = describeBuild(s);
  const when = describeWhen(s);
  const scope = describeScope(s);
  return { build, when, scope, full: `${build} ${lowerFirst(when)}` };
}
