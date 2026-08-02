'use client';

import Image from 'next/image';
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

/**
 * The product claims rendered on the art panel — the standing marketing
 * lockup for every auth surface (sign-in and sign-up alike).
 *
 * Each claim is one benefit, stated flat: what the platform covers and what
 * the customer gets. Order runs the length of the product — ingest, build,
 * govern, package, ship — so the panel reads as the whole value chain rather
 * than a feature list. The closing line is the differentiator: the agent
 * never touches a table.
 */
const DEFAULT_TITLE = 'IO Agentic Data Cloud';
const DEFAULT_SUBTITLE =
  'Governed data products your agents can put into production';
const DEFAULT_CLAIMS = [
  'Connect every source — relational databases, engines, warehouses and on-prem services',
  'Govern end to end — lineage, quality and traceability, metadata-native on OpenMetadata',
  'Build with AI — go from raw source to a governed data product in minutes, curated and agent-ready',
  'Ship agentic applications to production, auditable from source to answer',
  'IO is HIPAA and SOC 2 Type 1 and Type 2 compliant, and GDPR compliant under the European Union’s General Data Protection Regulation',
];

/**
 * Compliance seals rendered under the claims. All three PNGs carry a real
 * alpha channel (verified: fully transparent corners), so they sit straight
 * on the navy with no plate behind them. Intrinsic sizes come from the files
 * themselves — CSS pins the height and `object-fit` keeps the ratio.
 */
const DEFAULT_SEALS = [
  { src: '/images/hipaa.png', alt: 'HIPAA Seal of Compliance', width: 370, height: 199 },
  { src: '/images/soc2.png', alt: 'AICPA SOC 2 for Service Organizations', width: 300, height: 300 },
  { src: '/images/eu.png', alt: 'EU General Data Protection Regulation (GDPR)', width: 1024, height: 1024 },
];

const DEFAULT_CLOSER = 'Start your 15-day trial with $300 in free credits';

export interface AuthShellProps {
  /** The Clerk <SignIn/> or <SignUp/> widget. */
  children: React.ReactNode;
  /** Optional invitation-ticket email hint rendered above the widget. */
  ticketEmail?: string | null;
  /** Headline on the art panel. */
  title?: string;
  /** Supporting line under the headline. */
  subtitle?: string;
  /** The product claims listed under the headline. */
  claims?: string[];
  /** Compliance seals rendered under the claims. */
  seals?: { src: string; alt: string; width: number; height: number }[];
  /** Accent line closing the claim list. */
  closer?: string;
}

/**
 * Split-screen auth frame: a full-bleed electric-blue art panel on the left
 * carrying the product claims, the (chrome-dissolved) Clerk widget on a calm
 * navy form panel on the right. Collapses to a single centered column below
 * 900px, where the art — and the claims with it — drop out.
 */
export function AuthShell({
  children,
  ticketEmail,
  title = DEFAULT_TITLE,
  subtitle = DEFAULT_SUBTITLE,
  claims = DEFAULT_CLAIMS,
  seals = DEFAULT_SEALS,
  closer = DEFAULT_CLOSER,
}: AuthShellProps) {
  return (
    <div className={styles.root}>
      {/* ── Art panel ─────────────────────────────────────────────── */}
      <aside className={styles.art}>
        <div className={styles.artCanvas}>
          <AuthArt />
        </div>

        {/* legibility scrim — dark under the copy, clear over the beam */}
        <div className={styles.scrim} />

        <div className={styles.lockup}>
          <BrandMark className={styles.lockupMark} />
          <span className={styles.lockupWord}>IO</span>
        </div>

        <div className={styles.pitch}>
          <h1 className={styles.pitchTitle}>{title}</h1>
          {subtitle && <p className={styles.pitchSub}>{subtitle}</p>}

          {claims.length > 0 && (
            <ul className={styles.claims}>
              {claims.map((claim) => (
                <li key={claim} className={styles.claim}>
                  <BrandMark className={styles.claimMark} />
                  <span>{claim}</span>
                </li>
              ))}
            </ul>
          )}

          {seals.length > 0 && (
            <div className={styles.seals}>
              {seals.map((seal) => (
                <span key={seal.src} className={styles.seal}>
                  <Image
                    src={seal.src}
                    alt={seal.alt}
                    width={seal.width}
                    height={seal.height}
                    /* capped at ~150px wide on screen — don't fetch the 2048px
                       variant the intrinsic size would otherwise ask for */
                    sizes="256px"
                    /* hero content on the auth panel — never lazy */
                    priority
                    className={styles.sealImg}
                  />
                </span>
              ))}
            </div>
          )}

          {closer && <p className={styles.pitchCloser}>{closer}</p>}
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
