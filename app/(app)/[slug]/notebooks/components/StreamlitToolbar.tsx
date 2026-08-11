// app/(app)/[slug]/notebooks/components/StreamlitToolbar.tsx
//
// Replaces NotebookToolbar when the active tab is streamlit_app.py — a
// Streamlit file deploys as a whole app, it doesn't run cell-by-cell.
// Cosmetic this pass, same as NotebookToolbar: Deploy/Settings don't call
// an API yet. See NotebooksClient.tsx header comment for scope.
'use client';

import { Button, OverflowMenu, OverflowMenuItem } from '@carbon/react';
import { Rocket, Settings, OverflowMenuVertical, Time } from '@carbon/icons-react';
import styles from '../notebooks.module.css';

export default function StreamlitToolbar() {
  return (
    <div className={styles.toolbarRow}>
      <OverflowMenu size="sm" renderIcon={Time} aria-label="File history">
        <OverflowMenuItem itemText="View history" />
        <OverflowMenuItem itemText="Restore previous version" />
      </OverflowMenu>

      <div className={styles.toolbarSpacer} />

      <Button kind="primary" size="sm" renderIcon={Rocket}>
        Deploy
      </Button>
      <Button kind="secondary" size="sm" renderIcon={Settings}>
        Settings
      </Button>
      <OverflowMenu size="sm" renderIcon={OverflowMenuVertical} aria-label="More actions">
        <OverflowMenuItem itemText="Export" />
        <OverflowMenuItem itemText="Rename" />
        <OverflowMenuItem itemText="Duplicate" />
      </OverflowMenu>
    </div>
  );
}
