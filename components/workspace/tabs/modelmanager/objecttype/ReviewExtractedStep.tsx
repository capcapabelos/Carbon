// components/workspace/tabs/modelmanager/objecttype/ReviewExtractedStep.tsx
'use client';

import React from 'react';
import styles from './objecttype.module.css';

interface ExtractionResult {
  objectsCreated: number;
  objectsMerged: number;
  linksCreated: number;
  objects: Array<{ id: string; name: string; isNew: boolean }>;
  errors: string[];
}

interface Props {
  result: ExtractionResult;
  objectTypeName: string;
}

export default function ReviewExtractedStep({ result, objectTypeName }: Props) {
  const { objectsCreated, objectsMerged, linksCreated, objects, errors } = result;
  const total = objectsCreated + objectsMerged;

  return (
    <div>
      {/* Summary stats */}
      <div className={styles.reviewSummary}>
        <div className={`${styles.reviewStat} ${styles.reviewStatNew}`}>
          <div className={styles.reviewStatNumber}>{objectsCreated}</div>
          <div className={styles.reviewStatLabel}>New</div>
        </div>
        <div className={`${styles.reviewStat} ${styles.reviewStatMerge}`}>
          <div className={styles.reviewStatNumber}>{objectsMerged}</div>
          <div className={styles.reviewStatLabel}>Enriched</div>
        </div>
        <div className={`${styles.reviewStat} ${styles.reviewStatLink}`}>
          <div className={styles.reviewStatNumber}>{linksCreated}</div>
          <div className={styles.reviewStatLabel}>Links</div>
        </div>
      </div>

      {/* Success message */}
      {total > 0 && (
        <div style={{ marginBottom: 16, fontSize: 13, color: '#57606a' }}>
          Found <strong>{total}</strong> {objectTypeName.toLowerCase()} instance{total !== 1 ? 's' : ''} in your data.
          {objectsMerged > 0 && (
            <> {objectsMerged} existing object{objectsMerged !== 1 ? 's were' : ' was'} enriched with new properties.</>
          )}
        </div>
      )}

      {/* Object list */}
      {objects.length > 0 && (
        <div className={styles.reviewList}>
          {objects.map((obj, i) => (
            <div key={obj.id || i} className={styles.reviewItem}>
              <span className={`${styles.reviewItemDot} ${obj.isNew ? styles.reviewItemNew : styles.reviewItemMerged}`} />
              <span className={styles.reviewItemName}>{obj.name}</span>
              <span className={`${styles.reviewItemTag} ${obj.isNew ? styles.reviewItemTagNew : styles.reviewItemTagMerged}`}>
                {obj.isNew ? 'New' : 'Enriched'}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* No results */}
      {total === 0 && errors.length === 0 && (
        <div style={{ textAlign: 'center', padding: '20px', color: '#8b949e', fontSize: 13 }}>
          No {objectTypeName.toLowerCase()} instances were found in the selected datasets.
          Try selecting different data sources or adjusting your object type properties.
        </div>
      )}

      {/* Errors */}
      {errors.length > 0 && (
        <div className={styles.reviewErrors}>
          <div className={styles.reviewErrorTitle}>
            {errors.length} issue{errors.length !== 1 ? 's' : ''} during extraction
          </div>
          <div className={styles.reviewErrorList}>
            {errors.slice(0, 10).map((err, i) => (
              <span key={i}>• {err}</span>
            ))}
            {errors.length > 10 && (
              <span style={{ fontStyle: 'italic' }}>…and {errors.length - 10} more</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}