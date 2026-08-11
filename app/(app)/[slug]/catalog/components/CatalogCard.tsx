// app/(app)/[slug]/catalog/components/CatalogCard.tsx
// One table/view in the gallery grid — same structural idea as
// AppLauncherCard.tsx (ClickableTile, doubled-class specificity override,
// footer pinned to the bottom via margin-block-start:auto), adapted for a
// catalog entry instead of a launcher app.
'use client';

import { ClickableTile, IconButton, Tag } from '@carbon/react';
import { StarFilled, Star, Table as TableIcon, View } from '@carbon/icons-react';
import type { CatalogTable } from '../types';
import { GOVERNANCE_LABEL, GOVERNANCE_TAG_TYPE, KIND_LABEL, KIND_TAG_TYPE } from './tagTypes';
import { formatDate, formatRowCount } from '../catalogOps';
import styles from '../catalog.module.css';

interface CatalogCardProps {
  table: CatalogTable;
  databaseName: string;
  schemaName: string;
  isFavorite: boolean;
  onOpen: () => void;
  onToggleFavorite: () => void;
}

export default function CatalogCard({ table, databaseName, schemaName, isFavorite, onOpen, onToggleFavorite }: CatalogCardProps) {
  const KindGlyph = table.kind === 'view' ? View : TableIcon;

  return (
    <ClickableTile className={styles.card} role="button" title={table.name} onClick={onOpen}>
      <div className={styles.cardHead}>
        <span className={styles.cardPlate}>
          <KindGlyph size={20} aria-hidden="true" />
        </span>
        <h3 className={styles.cardName}>{table.name}</h3>
        <IconButton
          kind="ghost"
          size="sm"
          label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite();
          }}
        >
          {isFavorite ? <StarFilled size={16} /> : <Star size={16} />}
        </IconButton>
      </div>

      <p className={styles.cardDesc}>{table.description}</p>

      <div className={styles.cardTags}>
        <Tag type={GOVERNANCE_TAG_TYPE[table.governanceStatus]} size="sm">
          {GOVERNANCE_LABEL[table.governanceStatus]}
        </Tag>
        <Tag type={KIND_TAG_TYPE[table.kind]} size="sm">
          {KIND_LABEL[table.kind]}
        </Tag>
        {table.tags.map((tag) => (
          <Tag key={tag} type="gray" size="sm">
            {tag}
          </Tag>
        ))}
      </div>

      <p className={styles.cardFooter}>
        {databaseName} / {schemaName}
        <span aria-hidden="true" className={styles.dot}>·</span>
        {formatRowCount(table.rowCount)} rows
        <span aria-hidden="true" className={styles.dot}>·</span>
        Updated {formatDate(table.updatedAt)}
      </p>
    </ClickableTile>
  );
}
