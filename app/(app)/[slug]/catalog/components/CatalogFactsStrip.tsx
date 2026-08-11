// app/(app)/[slug]/catalog/components/CatalogFactsStrip.tsx
// Whole-catalog counts, same framing as the Home's facts strip: "what's
// here in total", computed once over the full seed set — not a live
// filtered count that jumps on every keystroke.
'use client';

import type { CatalogFactsSummary } from '../catalogOps';
import { formatBytes } from '../catalogOps';
import styles from '../catalog.module.css';

interface CatalogFactsStripProps {
  facts: CatalogFactsSummary;
}

export default function CatalogFactsStrip({ facts }: CatalogFactsStripProps) {
  const cells: Array<{ label: string; value: string }> = [
    { label: 'Databases', value: String(facts.totalDatabases) },
    { label: 'Schemas', value: String(facts.totalSchemas) },
    { label: 'Tables & views', value: String(facts.totalTables) },
    { label: 'Total size', value: formatBytes(facts.totalSizeBytes) },
  ];

  return (
    <div className={styles.facts}>
      {cells.map((cell) => (
        <div key={cell.label} className={styles.fact}>
          <span className={styles.factValue}>{cell.value}</span>
          <span className={styles.factLabel}>{cell.label}</span>
        </div>
      ))}
    </div>
  );
}
