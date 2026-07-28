'use client';

import styles from './AuthArt.module.css';

/**
 * The full-bleed electric-blue radial light-fan for the auth art panel.
 * Renders only the visual layers — the brand lockup and tagline are drawn
 * on top by <AuthShell>. Self-contained: the grain is an inline SVG turbulence
 * filter, so there are no external assets (CSP-safe).
 */
export function AuthArt() {
  return (
    <div className={styles.canvas} aria-hidden="true">
      <div className={styles.floor} />

      <div className={styles.fan}>
        <div className={styles.bloom} />
        <div className={styles.blade} />
        <div className={styles.edge} />
      </div>

      <div className={styles.core} />

      <svg className={styles.grain} xmlns="http://www.w3.org/2000/svg">
        <filter id="auth-grain">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.9"
            numOctaves="2"
            stitchTiles="stitch"
          />
        </filter>
        <rect width="100%" height="100%" filter="url(#auth-grain)" />
      </svg>

      <div className={styles.vignette} />
    </div>
  );
}
