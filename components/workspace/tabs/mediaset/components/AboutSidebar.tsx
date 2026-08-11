// components/workspace/tabs/mediaset/components/AboutSidebar.tsx
// The 400px left "About" panel: header, an About/Columns switcher for
// tabular kinds (Carbon ContentSwitcher), an inline-editable description
// (same click-to-edit/blur-to-save/Escape-to-cancel idiom as
// app/(app)/[slug]/warehouse/components/shared.tsx's EditableDescription —
// ported here rather than imported since it lives in a different route
// tree), and the two metadata KV groups the orchestrator assembles
// (Updated/Created/Location, then Type/RID/Schema/Size/Retention/Updated
// via) — kept as caller-supplied [label, node][] tuples since some rows
// (RID copy box, Location, "Updated via") carry their own click handlers.
'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ContentSwitcher, Switch, TextArea } from '@carbon/react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import SchemaColumnList from '@/components/shared/SchemaColumnList';
import type { SchemaColumn } from './DatasetGridPane';
import styles from '../dataAssetView.module.css';

export type AboutSideTab = 'about' | 'columns';

interface AboutSidebarProps {
  name: string;
  icon: string;
  iconColor: string;
  tabular: boolean;
  sideTab: AboutSideTab;
  onSideTabChange: (tab: AboutSideTab) => void;
  schemaApplied: boolean;
  appliedSchema: SchemaColumn[];
  description: string;
  onSaveDescription: (next: string) => Promise<void> | void;
  metaGroupA: Array<[string, ReactNode]>;
  metaGroupB: Array<[string, ReactNode]>;
}

export default function AboutSidebar({
  name, icon, iconColor, tabular, sideTab, onSideTabChange,
  schemaApplied, appliedSchema, description, onSaveDescription,
  metaGroupA, metaGroupB,
}: AboutSidebarProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(description);
  useEffect(() => { if (!editing) setDraft(description); }, [description, editing]);

  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (next !== description) void onSaveDescription(next);
  };

  return (
    <aside className={styles.aboutSidebar}>
      <div className={styles.aboutScroll}>
        <header className={styles.aboutHeader}>
          {renderIconByName(icon, 18, iconColor)}
          <span className={styles.aboutHeaderName} title={name}>{name}</span>
        </header>

        {tabular && (
          <ContentSwitcher
            size="sm"
            selectedIndex={sideTab === 'about' ? 0 : 1}
            onChange={({ index }) => onSideTabChange(index === 0 ? 'about' : 'columns')}
            className={styles.aboutSwitcher}
          >
            <Switch name="about" text="About" />
            <Switch name="columns" text="Columns" />
          </ContentSwitcher>
        )}

        {tabular && sideTab === 'columns' ? (
          <SchemaColumnList
            columns={schemaApplied ? appliedSchema : []}
            showExpand
            emptyText="No schema — this dataset has no columns to infer."
          />
        ) : (
          <>
            {editing ? (
              <TextArea
                id="asset-description"
                labelText="Description"
                hideLabel
                autoFocus
                rows={3}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') { setDraft(description); setEditing(false); }
                  else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); }
                }}
                placeholder="Enter description…"
              />
            ) : (
              <p
                className={description ? styles.editableDesc : styles.editableDescEmpty}
                onClick={() => setEditing(true)}
                title="Click to edit"
              >
                {description || 'Enter description…'}
              </p>
            )}

            <dl className={styles.metaGrid}>
              {metaGroupA.map(([label, value]) => (
                <div className={styles.metaRow} key={label}>
                  <dt className={styles.metaLabel}>{label}</dt>
                  <dd className={styles.metaValue}>{value}</dd>
                </div>
              ))}
            </dl>
            <dl className={`${styles.metaGrid} ${styles.metaGridSpaced}`}>
              {metaGroupB.map(([label, value]) => (
                <div className={styles.metaRow} key={label}>
                  <dt className={styles.metaLabel}>{label}</dt>
                  <dd className={styles.metaValue}>{value}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </div>
    </aside>
  );
}
