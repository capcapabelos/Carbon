import { describe, it, expect } from 'vitest';
import { describeBuild, describeWhen, describeTime, describeScope, describeSchedule } from './describe';

const ds = (name: string) => ({ id: name, type: 'dataset', name });
const exp = (name: string) => ({ id: name, type: 'table_export', name });

describe('describeBuild — every type + multiplicity', () => {
  it('single dataset uses its name', () => {
    expect(describeBuild({ targets: [ds('next')] })).toBe('Build next');
  });
  it('single export still says Build (umbrella verb)', () => {
    expect(describeBuild({ targets: [exp('shipments')] })).toBe('Build shipments');
  });
  it('N same-type targets → typed count noun', () => {
    expect(describeBuild({ targets: [ds('a'), ds('b'), ds('c')] })).toBe('Build 3 datasets');
    expect(describeBuild({ targets: [exp('a'), exp('b')] })).toBe('Build 2 exports');
  });
  it('media set / sync / model nouns', () => {
    expect(describeBuild({ targets: [{ type: 'media_set' }, { type: 'media_set' }] })).toBe('Build 2 media sets');
    expect(describeBuild({ targets: [{ type: 'sync' }, { type: 'sync' }] })).toBe('Build 2 syncs');
    expect(describeBuild({ targets: [{ type: 'trained_model' }, { type: 'training_run' }] })).toBe('Build 2 models');
  });
  it('mixed types fall back to "resources"', () => {
    expect(describeBuild({ targets: [ds('a'), exp('b')] })).toBe('Build 2 resources');
  });
  it('unnamed single target uses the type noun', () => {
    expect(describeBuild({ targets: [{ type: 'media_set' }] })).toBe('Build media set');
  });
  it('connecting build reads as a path between inputs and targets', () => {
    expect(describeBuild({
      build_type: 'connecting',
      targets: [ds('next')],
      config: { inputs: [ds('raw')] },
    })).toBe('Build from raw to next');
  });
  it('excluded resources append a suffix', () => {
    expect(describeBuild({
      targets: [ds('next')],
      excluded: [ds('x'), ds('y')],
      config: { excludeSome: true },
    })).toBe('Build next, excluding 2');
  });
  it('empty targets is graceful — and never shows an exclusion suffix', () => {
    expect(describeBuild({ targets: [] })).toBe('Build a resource');
    expect(describeBuild({ targets: [], excluded: [ds('x'), ds('y')], config: { excludeSome: true } })).toBe('Build a resource');
  });
});

describe('describeWhen — every trigger + waitForAll', () => {
  it('single dataset trigger', () => {
    expect(describeWhen({ trigger_type: 'update', triggers: [ds('orders')] })).toBe('When orders updates');
  });
  it('type-aware update verbs', () => {
    expect(describeWhen({ trigger_type: 'update', triggers: [{ type: 'media_set', name: 'Media set - X' }] })).toBe('When Media set - X is updated');
    expect(describeWhen({ trigger_type: 'update', triggers: [{ type: 'sync', name: 'Oracle' }] })).toBe('When Oracle finishes syncing');
    expect(describeWhen({ trigger_type: 'update', triggers: [{ type: 'object_type', name: 'Customer' }] })).toBe('When Customer changes');
  });
  it('multi-trigger all vs any — typed noun + plural verb agreement', () => {
    expect(describeWhen({ trigger_type: 'update', triggers: [ds('a'), ds('b')], config: {} })).toBe('When all of 2 datasets update');
    expect(describeWhen({ trigger_type: 'update', triggers: [ds('a'), ds('b')], config: { waitForAll: false } })).toBe('When any of 2 datasets update');
    expect(describeWhen({ trigger_type: 'update', triggers: [{ type: 'media_set' }, { type: 'media_set' }], config: {} })).toBe('When all of 2 media sets are updated');
    // Mixed types fall back to the generic noun + verb.
    expect(describeWhen({ trigger_type: 'update', triggers: [ds('a'), { type: 'media_set' }], config: {} })).toBe('When all of 2 resources update');
  });
  it('time cadence', () => {
    expect(describeWhen({ trigger_type: 'time', config: { time: { every: 1, unit: 'Day', hour: 10, minute: 15, meridiem: 'PM' } } })).toBe('Every day at 10:15 PM');
    expect(describeWhen({ trigger_type: 'time', config: { time: { every: 2, unit: 'Hour' } } })).toBe('Every 2 hours');
    expect(describeWhen({ trigger_type: 'time', config: { time: { every: 1, unit: 'Week', hour: 9, minute: 0, meridiem: 'AM' } } })).toBe('Every week at 9:00 AM');
  });
  it('manual', () => {
    expect(describeWhen({ trigger_type: 'manual' })).toBe('Triggered manually');
  });
  it('update with no triggers is graceful', () => {
    expect(describeWhen({ trigger_type: 'update', triggers: [] })).toBe('When a resource updates');
  });
});

describe('describeTime edge cases', () => {
  it('12 AM / 12 PM render literally (no 24h conversion in the label)', () => {
    expect(describeTime({ every: 1, unit: 'Day', hour: 12, minute: 0, meridiem: 'AM' })).toBe('Every day at 12:00 AM');
    expect(describeTime({ every: 1, unit: 'Day', hour: 12, minute: 30, meridiem: 'PM' })).toBe('Every day at 12:30 PM');
  });
  it('optional timezone', () => {
    expect(describeTime({ every: 1, unit: 'Day', hour: 6, minute: 5, meridiem: 'AM', timezone: 'Europe/Madrid' }, { withTz: true })).toBe('Every day at 6:05 AM Europe/Madrid');
  });
  it('garbage input is graceful', () => {
    expect(describeTime(null)).toBe('On a schedule');
  });
  it('whitespace-only timezone does not pad', () => {
    expect(describeTime({ every: 1, unit: 'Day', hour: 6, minute: 5, meridiem: 'AM', timezone: '   ' }, { withTz: true })).toBe('Every day at 6:05 AM');
  });
});

describe('describeScope + describeSchedule', () => {
  it('scope phrasing', () => {
    expect(describeScope({ scope: 'user' })).toBe('across all permitted resources');
    expect(describeScope({ scope: 'project', config: { projectScope: { included: ['p1', 'p2'] } } })).toBe('in 2 projects');
  });
  it('full sentence combines build + when', () => {
    const d = describeSchedule({
      trigger_type: 'update',
      targets: [exp('next')],
      triggers: [{ type: 'media_set', name: 'Media set - 2026' }],
    });
    expect(d.build).toBe('Build next');
    expect(d.when).toBe('When Media set - 2026 is updated');
    expect(d.full).toBe('Build next when Media set - 2026 is updated');
  });
});
