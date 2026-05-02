// ═══════════════════════════════════════════════════════════════════
// parts/Launcher.tsx — JupyterLab launcher tab content. Three sections
// (Notebook / Console / Other) with kernel + utility cards. Cards are
// visual only at this stage; click handlers will wire kernel sessions
// in PR-J3.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import Image from 'next/image';
import styles from './launcher.module.css';

interface Props {
  folderName: string;
  onLaunch?: (kind: LaunchKind, label: string) => void;
}

type LaunchKind =
  | 'notebook-python'
  | 'console-python'
  | 'terminal'
  | 'text'
  | 'markdown'
  | 'python-file'
  | 'contextual-help';

export default function Launcher({ folderName, onLaunch }: Props) {
  const fire = (kind: LaunchKind, label: string) => onLaunch?.(kind, label);

  return (
    <div className={styles.launcher}>
      <div className={styles.crumb}>{folderName}</div>

      {/* Notebook */}
      <Section icon={<NotebookSectionIcon />} title="Notebook">
        <KernelCard
          label="Python [user-default]"
          icon={<PythonIcon />}
          onClick={() => fire('notebook-python', 'Python [user-default]')}
        />
      </Section>

      {/* Console */}
      <Section icon={<ConsoleSectionIcon />} title="Console">
        <KernelCard
          label="Python [user-default]"
          icon={<PythonIcon />}
          onClick={() => fire('console-python', 'Python [user-default]')}
        />
      </Section>

      {/* Other */}
      <Section icon={<OtherSectionIcon />} title="Other">
        <UtilityCard
          label="Terminal"
          icon={<TerminalIcon />}
          dark
          onClick={() => fire('terminal', 'Terminal')}
        />
        <UtilityCard
          label="Text File"
          icon={<TextFileIcon />}
          onClick={() => fire('text', 'Text File')}
        />
        <UtilityCard
          label="Markdown File"
          icon={<MarkdownIcon />}
          onClick={() => fire('markdown', 'Markdown File')}
        />
        <UtilityCard
          label="Python File"
          icon={<PythonIcon />}
          onClick={() => fire('python-file', 'Python File')}
        />
        <UtilityCard
          label="Show Contextual Help"
          icon={<ContextualHelpIcon />}
          onClick={() => fire('contextual-help', 'Show Contextual Help')}
        />
      </Section>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// SECTION + CARDS
// ─────────────────────────────────────────────────────────────────

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <span className={styles.sectionIcon}>{icon}</span>
        <span className={styles.sectionTitle}>{title}</span>
        <span className={styles.sectionRule} />
      </div>
      <div className={styles.cardGrid}>{children}</div>
    </section>
  );
}

function KernelCard({ label, icon, onClick }: { label: string; icon: React.ReactNode; onClick?: () => void }) {
  return (
    <button className={styles.kernelCard} onClick={onClick} type="button">
      <span className={styles.kernelCardIcon}>{icon}</span>
      <span className={styles.kernelCardLabel}>{label}</span>
    </button>
  );
}

function UtilityCard({
  label, icon, dark, onClick,
}: { label: string; icon: React.ReactNode; dark?: boolean; onClick?: () => void }) {
  return (
    <button className={`${styles.utilityCard} ${dark ? styles.utilityCardDark : ''}`} onClick={onClick} type="button">
      <span className={styles.utilityCardIcon}>{icon}</span>
      <span className={styles.utilityCardLabel}>{label}</span>
    </button>
  );
}

// ─────────────────────────────────────────────────────────────────
// ICONS
// ─────────────────────────────────────────────────────────────────

function NotebookSectionIcon() {
  return (
    <Image src="/logos/notebook1.png" alt="" width={20} height={20} quality={100} />
  );
}

function ConsoleSectionIcon() {
  return (
    <span className={styles.sectionGlyphDark}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 4l3 3-3 3" />
        <path d="M8 11h5" />
      </svg>
    </span>
  );
}

function OtherSectionIcon() {
  return (
    <span className={styles.sectionGlyphDark}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round">
        <path d="M3.5 12.5l3-3M3.5 6.5h6" />
      </svg>
    </span>
  );
}

function PythonIcon() {
  return (
    <svg width="48" height="48" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <linearGradient id="pyBlue" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#387EB8" />
          <stop offset="100%" stopColor="#366994" />
        </linearGradient>
        <linearGradient id="pyYellow" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFE873" />
          <stop offset="100%" stopColor="#FFD43B" />
        </linearGradient>
      </defs>
      {/* Top blue half */}
      <path
        fill="url(#pyBlue)"
        d="M32 6c-7 0-11 3-11 7v6h11v2H17c-4 0-7 3-7 11s3 11 7 11h4v-7c0-4 3-7 7-7h11c4 0 7-3 7-7v-9c0-4-4-7-11-7zm-7 4a2 2 0 110 4 2 2 0 010-4z"
      />
      {/* Bottom yellow half */}
      <path
        fill="url(#pyYellow)"
        d="M32 58c7 0 11-3 11-7v-6H32v-2h15c4 0 7-3 7-11s-3-11-7-11h-4v7c0 4-3 7-7 7H25c-4 0-7 3-7 7v9c0 4 4 7 11 7h3zm7-4a2 2 0 110-4 2 2 0 010 4z"
      />
    </svg>
  );
}

function TerminalIcon() {
  return (
    <svg width="40" height="40" viewBox="0 0 48 48" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 16l8 8-8 8" />
      <path d="M22 32h16" />
    </svg>
  );
}

function TextFileIcon() {
  return (
    <svg width="40" height="48" viewBox="0 0 40 48" fill="none" stroke="#5C6770" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 4h18l8 8v32H8z" />
      <path d="M26 4v8h8" />
      <path d="M14 22h16M14 28h16M14 34h12" />
    </svg>
  );
}

function MarkdownIcon() {
  return (
    <svg width="48" height="32" viewBox="0 0 48 32" xmlns="http://www.w3.org/2000/svg">
      <text
        x="2"
        y="22"
        fontFamily="'Segoe UI', sans-serif"
        fontSize="18"
        fontWeight="700"
        fill="#5C6770"
      >
        M
      </text>
      <path d="M22 18 l5 8 l5-8 z" fill="#9333EA" />
    </svg>
  );
}

function ContextualHelpIcon() {
  return (
    <svg width="44" height="40" viewBox="0 0 48 40" fill="none" stroke="#5C6770" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="4" width="40" height="32" rx="2" />
      <path d="M4 12h40" />
      <path d="M14 8h.01" />
      <path d="M22 22h14M22 28h10" />
    </svg>
  );
}
