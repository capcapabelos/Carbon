// components/workspace/shared/AppTopBar.tsx
// ═══════════════════════════════════════════════════════════════════
// Normalized application top bar — the single source of truth for the
// slim app header used across every workspace application.
// Exact spec (mirrors the Ontology Manager reference):
//   bar 50px · padding 0 20px · icon 26px · gap 11px · title 16px/600.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './AppTopBar.module.css';

interface AppTopBarProps {
  /** Blueprint icon name (e.g. 'cube', 'flow-branch'). Ignored if `iconNode` is set. */
  icon?: string;
  /** Custom icon node (e.g. a brand <img>) — overrides the Blueprint icon. */
  iconNode?: React.ReactNode;
  /** Icon hex color (icon fill + band tint). */
  iconColor: string;
  /** Override the band background (default: iconColor at ~14% alpha). */
  iconBg?: string;
  /** App title — shown when `content` is not provided. */
  title?: string;
  /** Replaces the title with arbitrary content (breadcrumb, nav, actions). */
  content?: React.ReactNode;
  /** 3-tone isometric shading — only meaningful for the 'cube' icon. */
  shadedIcon?: boolean;
  /** Makes the icon block a button (e.g. navigate home from a sub-view). */
  onIconClick?: () => void;
  /** Drop the bottom border — for when a sub-row sits directly below in the same chrome. */
  flush?: boolean;
  /** Use the crisp `--ws-text-tertiary` hairline (the Pipeline Builder look)
   *  instead of the soft default bottom border. */
  strongBorder?: boolean;
  /** Stack `content` as rows; the icon block spans the full (multi-row) height. */
  multiRow?: boolean;
  /** Right-aligned actions (buttons, badges, etc.). */
  right?: React.ReactNode;
}

export default function AppTopBar({ icon, iconNode, iconColor, iconBg, title, content, shadedIcon = false, onIconClick, flush = false, strongBorder = false, multiRow = false, right }: AppTopBarProps) {
  const iconInner = iconNode ?? (icon ? renderIconByName(icon, 24, iconColor, shadedIcon) : null);
  const bg = iconBg ?? `${iconColor}24`;
  const barClass = `${styles.bar}${flush ? ` ${styles.barFlush}` : ''}${strongBorder ? ` ${styles.barStrong}` : ''}${multiRow ? ` ${styles.barMultiRow}` : ''}`;
  return (
    <div className={barClass}>
      <div className={styles.left}>
        {onIconClick ? (
          <button
            type="button"
            className={`${styles.iconBlock} ${styles.iconBlockBtn}`}
            style={{ background: bg }}
            onClick={onIconClick}
            aria-label="Back"
          >
            {iconInner}
          </button>
        ) : (
          <span className={styles.iconBlock} style={{ background: bg }}>
            {iconInner}
          </span>
        )}
        {content != null
          ? <div className={multiRow ? styles.contentColumn : styles.content}>{content}</div>
          : <span className={styles.title}>{title}</span>}
      </div>
      {right != null && <div className={styles.right}>{right}</div>}
    </div>
  );
}

export function TopBarButton({
  onClick,
  children,
  ariaLabel,
  variant = 'default',
  disabled = false,
}: {
  onClick?: () => void;
  children: React.ReactNode;
  ariaLabel?: string;
  variant?: 'default' | 'primary';
  disabled?: boolean;
}) {
  const cls = `${styles.actionBtn}${variant === 'primary' ? ` ${styles.actionBtnPrimary}` : ''}`;
  return (
    // Disabled: dim + ignore pointer events so a wrapping tooltip (e.g.
    // DarkTooltip) receives the hover and the cursor reads from the wrapper.
    <button
      type="button"
      className={cls}
      onClick={onClick}
      aria-label={ariaLabel}
      disabled={disabled}
      style={disabled ? { opacity: 0.45, pointerEvents: 'none' } : undefined}
    >
      {children}
    </button>
  );
}
