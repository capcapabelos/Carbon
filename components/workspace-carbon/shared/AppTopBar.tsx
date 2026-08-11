// components/workspace-carbon/shared/AppTopBar.tsx
// Version Carbon de components/workspace/shared/AppTopBar.tsx — mismo
// contrato de props (drop-in) y misma logica (icon band clickeable,
// flush/strongBorder/multiRow, right actions). Solo cambia la
// presentacion: tokens --cds-* para bar/borde/tipografia y Button nativo
// de Carbon para TopBarButton, en vez de las clases a mano.
'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@carbon/react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './AppTopBar.module.css';

interface AppTopBarProps {
  /** Blueprint icon name (e.g. 'cube', 'flow-branch'). Ignored if `iconNode` is set. */
  icon?: string;
  /** Custom icon node (e.g. a brand <img>) — overrides the Blueprint icon. */
  iconNode?: ReactNode;
  /** Icon hex color (icon fill + band tint). */
  iconColor: string;
  /** Override the band background (default: iconColor at ~14% alpha). */
  iconBg?: string;
  /** App title — shown when `content` is not provided. */
  title?: string;
  /** Replaces the title with arbitrary content (breadcrumb, nav, actions). */
  content?: ReactNode;
  /** 3-tone isometric shading — only meaningful for the 'cube' icon. */
  shadedIcon?: boolean;
  /** Makes the icon block a button (e.g. navigate home from a sub-view). */
  onIconClick?: () => void;
  /** Drop the bottom border — for when a sub-row sits directly below in the same chrome. */
  flush?: boolean;
  /** Use the crisp `--cds-border-strong-01` hairline instead of the soft default border. */
  strongBorder?: boolean;
  /** Stack `content` as rows; the icon block spans the full (multi-row) height. */
  multiRow?: boolean;
  /** Right-aligned actions (buttons, badges, etc.). */
  right?: ReactNode;
}

export default function AppTopBar({
  icon, iconNode, iconColor, iconBg, title, content, shadedIcon = false,
  onIconClick, flush = false, strongBorder = false, multiRow = false, right,
}: AppTopBarProps) {
  const iconInner = iconNode ?? (icon ? renderIconByName(icon, 24, iconColor, shadedIcon) : null);
  const bg = iconBg ?? `${iconColor}24`;
  const barClass = `${styles.bar}${flush ? ` ${styles.barFlush}` : ''}${strongBorder ? ` ${styles.barStrong}` : ''}${multiRow ? ` ${styles.barMultiRow}` : ''}`;

  // The icon block renders as a <button> only once mounted — before that it's
  // always the plain <span>, matching what the server rendered. `onIconClick`
  // itself is stable across server/client for every current caller, but this
  // removes the whole class of "callers whose click-handler depends on
  // something not available at SSR time" as a future hydration-mismatch
  // source, for the cost of a one-frame delay before the icon becomes
  // clickable — imperceptible, and every existing caller's end state is
  // unchanged.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    <div className={barClass}>
      <div className={styles.left}>
        {mounted && onIconClick ? (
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
  children: ReactNode;
  ariaLabel?: string;
  variant?: 'default' | 'primary';
  disabled?: boolean;
}) {
  return (
    <Button
      kind={variant === 'primary' ? 'primary' : 'ghost'}
      size="sm"
      onClick={onClick}
      aria-label={ariaLabel}
      disabled={disabled}
    >
      {children}
    </Button>
  );
}
