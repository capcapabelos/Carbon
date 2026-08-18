// components/sources-carbon/newsource/MetadataStep.tsx
// Nuevo paso del wizard (2026-08-17) — placeholder a la espera de definir
// qué metadata se captura aquí (tags, owner, descripción, clasificación...).
// Sigue el mismo layout que el resto de pasos (.stepContent + Tile/.card).
'use client';

import { Tile } from '@carbon/react';
import styles from './wizard.module.css';

export default function MetadataStep() {
  return (
    <div className={styles.stepContent}>
      <h2 className={styles.stepTitle}>Metadata</h2>

      <Tile className={styles.card}>
        <h4 className={styles.cardHeading}>Metadata del source</h4>
        <p className={styles.cardHint}>Este paso está pendiente de definir.</p>
      </Tile>
    </div>
  );
}
