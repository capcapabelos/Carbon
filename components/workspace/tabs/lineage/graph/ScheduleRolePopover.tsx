// ═══════════════════════════════════════════════════════════════════
// ScheduleRolePopover.tsx — the "Mark N resource(s) as Target/Trigger/Clear"
// toolbar that floats under the selected buildable node while a schedule is
// being configured. Anchored to the node's screen position by GraphEditor.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import { SCHEDULE_ROLE_COLORS, type ScheduleRole } from '@/lib/schedules/types';

interface Props {
  x: number;
  y: number;
  count: number;
  currentRole?: ScheduleRole | null;
  /** Capability gates — a chip only renders for a role the selection supports.
   *  canInput is set only in a connecting build (the source boundary); canExclude
   *  only when "Exclude some resources" is on (exclude is meaningless otherwise). */
  canTarget: boolean;
  canTrigger: boolean;
  canInput: boolean;
  canExclude: boolean;
  onAssign: (role: ScheduleRole) => void;
  onClear: () => void;
}

function RoleChip({ label, color, active, onClick }: { label: string; color: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 9px', borderRadius: 5,
        border: `1px solid ${active ? color : 'var(--ws-border, #e5e7eb)'}`,
        background: active ? `${color}1f` : 'var(--ws-bg-elevated, #fff)',
        color: 'var(--ws-text, #1d1d1f)', fontSize: 12, fontWeight: 600, cursor: 'pointer',
      }}
    >
      <span style={{ width: 11, height: 11, borderRadius: 3, background: color, flexShrink: 0 }} />
      {label}
    </button>
  );
}

export default function ScheduleRolePopover({ x, y, count, currentRole, canTarget, canTrigger, canInput, canExclude, onAssign, onClear }: Props) {
  return (
    <div
      style={{
        position: 'absolute', left: x, top: y, transform: 'translateX(-50%)', zIndex: 20,
        display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap',
        background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)',
        borderRadius: 8, boxShadow: '0 4px 16px rgba(15,23,42,0.16)', padding: '7px 10px',
      }}
      onMouseDown={e => e.stopPropagation()}
    >
      <span style={{ fontSize: 12, color: 'var(--ws-text-secondary, #5c7080)' }}>
        Mark {count} resource{count === 1 ? '' : 's'} as
      </span>
      {canTarget && <RoleChip label="Target" color={SCHEDULE_ROLE_COLORS.target!} active={currentRole === 'target'} onClick={() => onAssign('target')} />}
      {canInput && <RoleChip label="Input" color={SCHEDULE_ROLE_COLORS.input!} active={currentRole === 'input'} onClick={() => onAssign('input')} />}
      {canTrigger && <RoleChip label="Trigger" color={SCHEDULE_ROLE_COLORS.trigger!} active={currentRole === 'trigger'} onClick={() => onAssign('trigger')} />}
      {canExclude && <RoleChip label="Exclude" color={SCHEDULE_ROLE_COLORS.excluded!} active={currentRole === 'excluded'} onClick={() => onAssign('excluded')} />}
      <button
        onClick={onClear}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 9px', borderRadius: 5,
          border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-elevated, #fff)',
          color: 'var(--ws-text-secondary, #5c7080)', fontSize: 12, fontWeight: 600, cursor: 'pointer',
        }}
      >
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="6.5" /><path d="M3.5 3.5l9 9" /></svg>
        Clear
      </button>
    </div>
  );
}
