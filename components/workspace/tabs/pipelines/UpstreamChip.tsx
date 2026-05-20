// components/workspace/tabs/pipelines/UpstreamChip.tsx
// Shared "Output of <Name>" indicator for chained artifact editors.
// Rendered in the header of Transform / Split / Join when their input
// dataset is the output of an upstream artifact (effective-schema
// endpoint returns source='artifact' + upstream metadata).

import type { JSX } from 'react';
import { CornerDownRight, Wand2, GitBranch, GitMerge, AlertCircle } from 'lucide-react';
import styles from './upstreamChip.module.css';

export type UpstreamArtifactKind = 'transform' | 'split' | 'join';

interface Props {
  kind: UpstreamArtifactKind;
  name: string;
  /** ISO timestamp of the upstream's last successful apply. `null`
   *  means the upstream artifact has never applied yet — the chip
   *  switches to a warning style so the user knows the input schema
   *  is a seed (likely empty). */
  appliedAt: string | null;
}

const ICON: Record<UpstreamArtifactKind, JSX.Element> = {
  transform: <Wand2 size={11} />,
  split:     <GitBranch size={11} />,
  join:      <GitMerge size={11} />,
};

const KIND_LABEL: Record<UpstreamArtifactKind, string> = {
  transform: 'Transform',
  split:     'Split',
  join:      'Join',
};

function formatRelative(iso: string | null): string {
  if (!iso) return 'not applied yet';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 'not applied yet';
  const ds = Math.max(0, (Date.now() - t) / 1000);
  if (ds < 60)      return `applied ${Math.floor(ds)}s ago`;
  const dm = ds / 60;
  if (dm < 60)      return `applied ${Math.floor(dm)}m ago`;
  const dh = dm / 60;
  if (dh < 24)      return `applied ${Math.floor(dh)}h ago`;
  return `applied ${Math.floor(dh / 24)}d ago`;
}

export function UpstreamChip({ kind, name, appliedAt }: Props) {
  const stale = appliedAt == null;
  const rel = formatRelative(appliedAt);
  return (
    <span
      className={`${styles.chip} ${stale ? styles.chipStale : ''}`}
      title={`Consuming output of ${KIND_LABEL[kind]} "${name}" — ${rel}`}
    >
      <CornerDownRight size={11} className={styles.chevron} />
      <span className={styles.kindIcon}>{ICON[kind]}</span>
      <span className={styles.name}>Output of {name}</span>
      <span className={styles.sep}>·</span>
      <span className={styles.meta}>
        {stale && <AlertCircle size={10} className={styles.metaIcon} />}
        {rel}
      </span>
    </span>
  );
}
