// app/(app)/[slug]/dataprep/components/DatasetStage.tsx
// The "Dataset" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'dataset' now carries empty
// sections, same pattern as every other custom-stage operator). Minimal
// on purpose: this pass only covers how a Dataset node gets CREATED
// (SourceStage's "Pull dataset(s)" — see its own header comment), not what
// configuring one after the fact should look like — that's real,
// unrequested scope this stage doesn't invent ahead of being asked for it.
// What it shows is read-only: the catalog path it was pulled from
// (node.qualifiedName) and its real medallion tier (node.tier), via
// TierBadge — the exact same component/colors the Warehouse Explorer's own
// tree uses (lib/datasets/tier.ts's TIER_META), not a re-skinned copy, so
// "Gold" reads as the same gold everywhere in the app.
//
// No Cancel/Apply footer to speak of: this stage takes no value/onChange
// (nothing here is user-editable yet), so ArtifactInspector's footer stays
// permanently disabled for it — same graceful-degrade every not-yet-wired
// stage gets, not a special case.

'use client';

import TierBadge from '@/app/(app)/[slug]/warehouse/components/TierBadge';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

export default function DatasetStage({ node }: CustomStageProps) {
  return (
    <div className={styles.datasetStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Catalog path</span>
        </div>
        <p className={styles.datasetQualifiedName}>{node.qualifiedName ?? '—'}</p>
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Tier</span>
        </div>
        {node.tier ? (
          <TierBadge tier={node.tier} kind="table" />
        ) : (
          <p className={styles.stageHint}>Normal — untiered.</p>
        )}
      </div>
    </div>
  );
}
