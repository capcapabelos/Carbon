'use client';

import React from 'react';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// AliasChip — pill rendering `@production` / `@staging` / custom.
// Color tokens are intentionally distinct from the status badge palette
// so a user can tell at a glance whether a row is "ready" (status) vs
// "serving production" (alias).
//
//   @production  → green (matches "production-ready" connotation)
//   @staging     → amber
//   anything else→ slate gray (custom)
// ─────────────────────────────────────────────────────────────────────

interface Props {
  alias: string;
  /** Visual size variant. `sm` is what VersionsList uses inline. */
  size?: 'sm' | 'md';
  /** Optional click handler — used in LiveDeploymentTab where the chip
   *  is the anchor for the "Remove" action. */
  onClick?: () => void;
  title?: string;
}

function variantClass(alias: string): string {
  const lower = alias.replace(/^@/, '').toLowerCase();
  if (lower === 'production') return 'aliasChip_production';
  if (lower === 'staging')    return 'aliasChip_staging';
  return 'aliasChip_custom';
}

export default function AliasChip({ alias, size = 'sm', onClick, title }: Props) {
  const cls = [
    s.aliasChip,
    s[variantClass(alias)],
    size === 'md' ? s.aliasChip_md : s.aliasChip_sm,
    onClick ? s.aliasChipClickable : '',
  ].filter(Boolean).join(' ');

  const display = alias.startsWith('@') ? alias : `@${alias}`;

  if (onClick) {
    return (
      <button type="button" className={cls} onClick={onClick} title={title}>
        {display}
      </button>
    );
  }
  return <span className={cls} title={title}>{display}</span>;
}
