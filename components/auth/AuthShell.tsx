'use client';

import styles from './AuthShell.module.css';
import { AuthArt } from './AuthArt';

/** The triangle brand glyph — the "IO" mark used across the app. */
function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 100 100"
      aria-hidden="true"
      fill="currentColor"
    >
      <polygon points="100,0 0,100 100,100" />
    </svg>
  );
}

function LockShield() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2.5 4.5 6v5.5c0 4.6 3.1 8.4 7.5 9.5 4.4-1.1 7.5-4.9 7.5-9.5V6L12 2.5Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="m8.8 12 2.1 2.1 4.3-4.3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export interface AuthShellProps {
  /** The Clerk <SignIn/> or <SignUp/> widget. */
  children: React.ReactNode;
  /** Optional invitation-ticket email hint rendered above the widget. */
  ticketEmail?: string | null;
  /** Lead line for the art-panel tagline. */
  taglineLead?: string;
  /** Sub line for the art-panel tagline. */
  taglineSub?: string;
}

/**
 * Split-screen auth frame: a full-bleed electric-blue art panel on the left,
 * the (chrome-dissolved) Clerk widget on a calm navy form panel on the right.
 * Collapses to a single centered column below 900px.
 */
export function AuthShell({
  children,
  ticketEmail,
  taglineLead = 'Data, under control.',
  taglineSub = 'The governed warehouse behind every model, pipeline and decision.',
}: AuthShellProps) {
  return (
    <div className={styles.root}>
      {/* ── Art panel ─────────────────────────────────────────────── */}
      <aside className={styles.art}>
        <div className={styles.artCanvas}>
          <AuthArt />
        </div>

        <div className={styles.lockup}>
          <BrandMark className={styles.lockupMark} />
          <span className={styles.lockupWord}>IO</span>
        </div>

        <div className={styles.tagline}>
          <div className={styles.taglineLead}>{taglineLead}</div>
          <div className={styles.taglineSub}>{taglineSub}</div>
        </div>
      </aside>

      {/* ── Form panel ────────────────────────────────────────────── */}
      <main className={styles.form}>
        <div className={styles.formInner}>
          <div className={styles.mobileLockup}>
            <BrandMark className={styles.lockupMark} />
            <span className={styles.lockupWord}>IO</span>
          </div>

          {ticketEmail && (
            <div className={styles.ticketHint}>
              You&rsquo;re accepting an invitation for{' '}
              <strong>{ticketEmail}</strong>. The invite is bound to this
              email &mdash; use it to sign up.
            </div>
          )}

          {children}

          <div className={styles.footerNote}>
            <LockShield />
            Secured with end-to-end encryption
          </div>
        </div>
      </main>
    </div>
  );
}
