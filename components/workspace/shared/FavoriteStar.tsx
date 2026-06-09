'use client';

// components/workspace/shared/FavoriteStar.tsx
// ═══════════════════════════════════════════════════════════════════
// Controlled top-bar favourite star, shared across the workspace apps.
// State lives in the host (useArtifactFavorite) so the star and the
// File ▸ Favorite/Unfavorite menu item stay in lock-step. Outline star
// (off) → gold filled star (on), both from the IconColorPicker catalogue.
// ═══════════════════════════════════════════════════════════════════

import React from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './FavoriteStar.module.css';

interface Props {
  pinned: boolean;
  onToggle: () => void;
  size?: number;
  className?: string;
}

export default function FavoriteStar({ pinned, onToggle, size = 14, className }: Props) {
  return (
    <button
      type="button"
      className={`${styles.star} ${pinned ? styles.active : ''} ${className ?? ''}`}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      aria-label={pinned ? 'Unfavorite' : 'Favorite'}
      aria-pressed={pinned}
      title={pinned ? 'Unfavorite' : 'Favorite'}
    >
      {pinned
        ? renderIconByName('star', size, '#f5c518')
        : renderIconByName('star-empty', size, 'currentColor')}
    </button>
  );
}
