// app/(app)/[slug]/notebooks/components/FileTabBar.tsx
'use client';

import { Tabs, TabList, Tab, IconButton } from '@carbon/react';
import { Add, Notebook, Document } from '@carbon/icons-react';
import type { OpenTab } from '../types';
import styles from '../notebooks.module.css';

interface FileTabBarProps {
  tabs: OpenTab[];
  activeTabId: string;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onAddTab: () => void;
}

export default function FileTabBar({ tabs, activeTabId, onSelect, onClose, onAddTab }: FileTabBarProps) {
  const activeIndex = Math.max(0, tabs.findIndex((t) => t.id === activeTabId));

  return (
    <div className={styles.tabBarRow}>
      <Tabs
        selectedIndex={activeIndex}
        onChange={({ selectedIndex }) => onSelect(tabs[selectedIndex].id)}
        dismissable
        onTabCloseRequest={(index) => onClose(tabs[index].id)}
      >
        <TabList aria-label="Open files" contained className={styles.fileTabs}>
          {tabs.map((tab) => (
            <Tab key={tab.id} renderIcon={tab.kind === 'notebook' ? Notebook : Document}>
              {tab.fileName}
            </Tab>
          ))}
        </TabList>
      </Tabs>
      <IconButton kind="ghost" size="sm" label="New tab" onClick={onAddTab}>
        <Add size={16} />
      </IconButton>
    </div>
  );
}
