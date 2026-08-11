// app/(app)/[slug]/notebooks/components/NotebookToolbar.tsx
//
// Cosmetic this pass — Run/Connect/role/warehouse/Share are all present for
// visual parity with the reference layout, but none of them call an API or
// wire to real compute. See NotebooksClient.tsx header comment for scope.
'use client';

import { Button, OverflowMenu, OverflowMenuItem, Dropdown, IconButton } from '@carbon/react';
import { Play, ChevronDown, Share as ShareIcon, OverflowMenuVertical, View, Settings, Notification } from '@carbon/icons-react';
import styles from '../notebooks.module.css';

const CONNECT_ITEMS: string[] = [];

export default function NotebookToolbar() {
  return (
    <div className={styles.toolbarRow}>
      <div className={styles.splitButton}>
        <Button kind="primary" size="sm" renderIcon={Play}>
          Run
        </Button>
        <OverflowMenu size="sm" renderIcon={ChevronDown} aria-label="Run options">
          <OverflowMenuItem itemText="Run all" />
          <OverflowMenuItem itemText="Run all below" />
        </OverflowMenu>
      </div>

      <Dropdown
        id="notebook-connect"
        size="sm"
        type="inline"
        titleText="Connect"
        hideLabel
        label="Connect"
        items={CONNECT_ITEMS}
        disabled
        onChange={() => {}}
        className={styles.toolbarDropdown}
      />

      <Button kind="ghost" size="sm">
        Choose role
      </Button>
      <Button kind="ghost" size="sm">
        Choose warehouse
      </Button>

      <div className={styles.toolbarSpacer} />

      <IconButton kind="ghost" size="sm" label="Focus">
        <View size={16} />
      </IconButton>
      <IconButton kind="ghost" size="sm" label="Settings">
        <Settings size={16} />
      </IconButton>
      <IconButton kind="ghost" size="sm" label="Notifications">
        <Notification size={16} />
      </IconButton>

      <Button kind="secondary" size="sm" renderIcon={ShareIcon}>
        Share
      </Button>
      <OverflowMenu size="sm" renderIcon={OverflowMenuVertical} aria-label="More actions">
        <OverflowMenuItem itemText="Export" />
        <OverflowMenuItem itemText="Rename" />
        <OverflowMenuItem itemText="Duplicate" />
      </OverflowMenu>
    </div>
  );
}
