// components/workspace/tabs/mediaset/components/GridPager.tsx
// Keyset pager for the dataset grid / media listing — Carbon IconButton
// chevrons replacing the hand-rolled `pagerBtn` style. Only rendered once
// there's genuinely more than one page (same `paginated` gate the caller
// already computes).
'use client';

import { IconButton } from '@carbon/react';
import { ChevronLeft, ChevronRight } from '@carbon/icons-react';
import styles from '../dataAssetView.module.css';

interface GridPagerProps {
  page: number;
  totalPages: number;
  prevDisabled: boolean;
  nextDisabled: boolean;
  onPageChange: (page: number) => void;
}

export default function GridPager({ page, totalPages, prevDisabled, nextDisabled, onPageChange }: GridPagerProps) {
  return (
    <span className={styles.pager}>
      <IconButton kind="ghost" size="sm" label="Previous page" disabled={prevDisabled} onClick={() => onPageChange(page - 1)}>
        <ChevronLeft size={16} />
      </IconButton>
      <span className={styles.pagerCount}>
        {(page + 1).toLocaleString()} / {totalPages.toLocaleString()}
      </span>
      <IconButton kind="ghost" size="sm" label="Next page" disabled={nextDisabled} onClick={() => onPageChange(page + 1)}>
        <ChevronRight size={16} />
      </IconButton>
    </span>
  );
}
