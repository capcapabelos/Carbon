// ═══════════════════════════════════════════════════════════════════
// DenialBadge.tsx
//
// Fase 4.7 — Pill reusable que anuncia un `PERMISSION_DENIED` en
// History rows + banners. Diseño consistente con VersionBadge /
// IdempotencyBadge / ResilienceBadge (paleta roja suave).
//
// El `reason` (ROLE_MISMATCH, USER_NOT_LISTED, ...) se muestra en el
// tooltip — la pill misma mantiene label compacta ("denied") para no
// romper la densidad de las filas.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { renderIconByName } from '../../objecttype/IconColorPicker';

interface Props {
  /** Razón canónica del deny (ROLE_MISMATCH, USER_NOT_LISTED, ...). */
  reason?: string | null;
  /** Contexto adicional del denial para el tooltip (role, requiredRoles…). */
  details?: Record<string, any> | null;
  size?: 'sm' | 'md';
  title?: string;
}

const BG     = 'rgba(205,66,70,0.10)';
const COLOR  = '#a3282b';
const BORDER = 'rgba(205,66,70,0.24)';

const REASON_LABELS: Record<string, string> = {
  NO_SUBMISSION_CONFIG:  'No policy configured — admin-only',
  ROLE_MISMATCH:         'Role not in submission list',
  USER_NOT_LISTED:       'User not in submission list',
  NOT_WORKSPACE_MEMBER:  'Not a workspace member',
  UNKNOWN_MODE:          'Submission mode unrecognized',
  USER_NOT_A_MEMBER:     'User not a workspace member',
  ACTION_TYPE_NOT_FOUND: 'Action type not found',
  GUARD_INTERNAL_ERROR:  'Internal guard error',
};

export default function DenialBadge({ reason, details, size = 'sm', title }: Props) {
  const label    = REASON_LABELS[reason ?? ''] ?? 'Permission denied';
  const tooltip  = title ?? (reason ? `${label} (${reason})` : label);

  const fontSize = size === 'sm' ? 10 : 11;
  const paddingY = size === 'sm' ? 1  : 2;
  const paddingX = size === 'sm' ? 6  : 8;
  const iconSize = size === 'sm' ? 9  : 10;

  return (
    <span
      title={tooltip}
      style={{
        display:       'inline-flex',
        alignItems:    'center',
        gap:           4,
        padding:       `${paddingY}px ${paddingX}px`,
        borderRadius:  10,
        fontSize,
        fontWeight:    600,
        letterSpacing: '0.02em',
        background:    BG,
        color:         COLOR,
        border:        `1px solid ${BORDER}`,
        fontFamily:    "'SF Mono','Cascadia Code','Menlo',monospace",
        whiteSpace:    'nowrap',
        lineHeight:    1.2,
      }}
    >
      {renderIconByName('disable', iconSize, COLOR)}
      <span>denied</span>
    </span>
  );
}
