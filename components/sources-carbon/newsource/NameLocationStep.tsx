// components/sources-carbon/newsource/NameLocationStep.tsx
// Versión Carbon de components/sources/newsource/NameLocationStep.tsx —
// mismo contrato de props (drop-in). Sólo cambia la presentación: Tile/
// TextInput de Carbon en vez de las cards a mano, centrado con el mismo
// .stepContent que Overview/Summary.
//
// 2026-08-17: pivote de "Nombre y Ubicación" a "Nombre y Privilegios" — se
// retiran la card de carpeta del source (FolderPickerModal) y la de destino
// en el Warehouse (WarehouseDestinationCard). El wizard ya no pide "dónde
// aterriza" el source; ahora es sólo nombre aquí + permisos (pendiente de
// construir esa card).
'use client';

import { Tile, TextInput } from '@carbon/react';
import styles from './wizard.module.css';

interface NameLocationStepProps {
  serviceName: string;
  sourceName: string;
  onSourceNameChange: (name: string) => void;
  userId: string;
}

export default function NameLocationStep({
  serviceName,
  sourceName,
  onSourceNameChange,
  userId: _userId,
}: NameLocationStepProps) {
  return (
    <div className={styles.stepContent}>
      <h2 className={styles.stepTitle}>Nombre y Privilegios</h2>

      {/* ── Nombre del source ── */}
      <Tile className={styles.card}>
        <h4 className={styles.cardHeading}>Nombre del source</h4>
        <TextInput
          id="source-name"
          labelText="Nombre"
          value={sourceName}
          onChange={(e) => onSourceNameChange(e.target.value)}
          placeholder={`${serviceName} - ${new Date().toISOString().slice(0, 19)}Z`}
          helperText="Proporciona un nombre único y distinguible que difiera de otros recursos en esta ubicación."
        />
      </Tile>
    </div>
  );
}
