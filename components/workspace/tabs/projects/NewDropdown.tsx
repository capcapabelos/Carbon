// components/workspace/tabs/projects/NewDropdown.tsx
/**
 * +New dropdown — Palantir Node style
 *
 * Categories on left, resource types on right.
 * Based on Node's "Create new" menu:
 *   All | Data integration | Application development | Models | ...
 *   → Folder, Web link, Upload files, Dataset, Notebook, Object type
 */

'use client';

import React, { useState, useRef, useEffect } from 'react';
import styles from './projects.module.css';
import { renderDatasetIcon } from '@/lib/icons/dataset';

// ============================================================================
// TYPES
// ============================================================================

export interface NewItemAction {
  type: 'folder' | 'file' | 'link' | 'dataset' | 'notebook' | 'upload' | 'object_type' | 'action_type' | 'shared_property' | 'page';
  name?: string;
  url?: string;
}

interface NewDropdownProps {
  onAction: (action: NewItemAction) => void;
  onClose: () => void;
}

// ============================================================================
// DATA
// ============================================================================

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'data', label: 'Data integration' },
  { id: 'app', label: 'Application development' },
  { id: 'models', label: 'Models' },
  { id: 'automation', label: 'Automation' },
];

interface DropdownItem {
  id: string;
  icon: 'folder' | 'link' | 'upload' | 'dataset' | 'notebook' | 'object_type' | 'action_type' | 'shared_property' | 'page';
  name: string;
  desc: string;
  category: string[];
  action: NewItemAction['type'];
}

const ITEMS: DropdownItem[] = [
  {
    id: 'folder', icon: 'folder', name: 'Folder',
    desc: 'Organize your resources into folders.',
    category: ['all', 'data', 'app', 'models', 'automation'],
    action: 'folder',
  },
  {
    id: 'page', icon: 'page', name: 'Page',
    desc: 'Create a rich-text document with embedded charts, tables, and data widgets.',
    category: ['all', 'app'],
    action: 'page',
  },
  {
    id: 'link', icon: 'link', name: 'Web link',
    desc: 'Save a link to an external website.',
    category: ['all', 'app'],
    action: 'link',
  },
  {
    id: 'upload', icon: 'upload', name: 'Upload files…',
    desc: 'Upload files directly from your computer.',
    category: ['all', 'data'],
    action: 'upload',
  },
  {
    id: 'dataset', icon: 'dataset', name: 'Dataset',
    desc: 'Create or import a structured dataset.',
    category: ['all', 'data', 'models'],
    action: 'dataset',
  },
  {
    id: 'object_type', icon: 'object_type', name: 'Object type',
    desc: 'Define a semantic object type mapping a dataset to a business concept.',
    category: ['all', 'data', 'models'],
    action: 'object_type',
  },
  {
    id: 'action_type', icon: 'action_type', name: 'Action type',
    desc: 'Configure a reusable action that users can execute on your ontology.',
    category: ['all', 'app', 'automation'],
    action: 'action_type',
  },
  {
    id: 'shared_property', icon: 'shared_property', name: 'Shared property',
    desc: 'Define a reusable property that can be shared across object types.',
    category: ['all', 'data', 'models'],
    action: 'shared_property',
  },
  {
    id: 'notebook', icon: 'notebook', name: 'Notebook',
    desc: 'Interactive notebook for analysis and exploration.',
    category: ['all', 'app', 'models'],
    action: 'notebook',
  },
];

// ============================================================================
// ICONS
// ============================================================================

function ItemIcon({ type }: { type: string }) {
  switch (type) {
    case 'folder':
      return (
        <svg className={`${styles.newDropdownItemIcon} ${styles.newDropdownItemFolderIcon}`} viewBox="0 0 18 18" fill="currentColor">
          <path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" />
        </svg>
      );
    case 'link':
      return (
        <svg className={styles.newDropdownItemIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M7.5 10.5a3 3 0 004.24 0l2.12-2.12a3 3 0 00-4.24-4.24l-1.06 1.06" />
          <path d="M10.5 7.5a3 3 0 00-4.24 0L4.14 9.62a3 3 0 004.24 4.24l1.06-1.06" />
        </svg>
      );
    case 'upload':
      return (
        <svg className={styles.newDropdownItemIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M9 12V3M9 3L5.5 6.5M9 3l3.5 3.5" />
          <path d="M3 12v2a1 1 0 001 1h10a1 1 0 001-1v-2" />
        </svg>
      );
    case 'dataset':
      return renderDatasetIcon(18);
    case 'object_type':
      return (
        <svg className={`${styles.newDropdownItemIcon} ${styles.newDropdownItemObjectIcon}`} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="M9 2l6.5 3.75v6.5L9 16l-6.5-3.75v-6.5L9 2z" />
          <path d="M2.5 5.75L9 9.5l6.5-3.75" />
          <path d="M9 16V9.5" />
        </svg>
      );
    case 'notebook':
      return (
        <svg className={styles.newDropdownItemIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="4" y="2" width="10" height="14" rx="1.5" />
          <path d="M7 5h4M7 8h4M7 11h2" />
          <path d="M2 5h2M2 9h2M2 13h2" />
        </svg>
      );
    case 'action_type':
      return (
        <svg className={styles.newDropdownItemIcon} viewBox="0 0 18 18" fill="#5c7080">
          <path d="M9 11a1 1 0 001.71.71l4-4a1 1 0 00-1.42-1.42l-4 4c-.18.18-.29.43-.29.71M4 6c.28 0 .53-.11.71-.29l4-4a1 1 0 00-1.42-1.42l-4 4a1 1 0 00.71 1.71m4 4l5-5-.79-.79.5-.5a1 1 0 00-1.42-1.42l-.5.5L10 2 5 7l.79.79-5.5 5.5a1 1 0 001.42 1.42l5.5-5.5zm7 4H7c-.55 0-1 .45-1 1s.45 1 1 1h8c.55 0 1-.45 1-1s-.45-1-1-1" />
        </svg>
      );
    case 'page':
      return (
        <svg className={styles.newDropdownItemIcon} viewBox="0 0 18 18" fill="none" stroke="#7c3aed" strokeWidth="1.5">
          <path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" />
          <path d="M11 2v4h3.5" />
          <path d="M7 9h4M7 12h2" />
        </svg>
      );
    case 'shared_property':
      return (
        <svg className={styles.newDropdownItemIcon} viewBox="0 0 18 18" fill="none" stroke="#9179f2" strokeWidth="1.5">
          <circle cx="9" cy="4.5" r="2" />
          <circle cx="4" cy="13" r="2" />
          <circle cx="14" cy="13" r="2" />
          <path d="M9 6.5L5 11M9 6.5l4 4.5" />
        </svg>
      );
    default:
      return (
        <svg className={styles.newDropdownItemIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="3" y="2" width="12" height="14" rx="1.5" />
          <path d="M6 6h6M6 9h6M6 12h3" />
        </svg>
      );
  }
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function NewDropdown({ onAction, onClose }: NewDropdownProps) {
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  // Close on click outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const filtered = ITEMS.filter(item => {
    const matchesCategory = item.category.includes(category);
    const matchesSearch = !search || item.name.toLowerCase().includes(search.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  return (
    <div className={styles.newDropdown} ref={ref}>
      {/* Left: categories */}
      <div className={styles.newDropdownLeft}>
        <div className={styles.newDropdownSearch}>
          <input
            className={styles.newDropdownSearchInput}
            placeholder="Search for apps…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            autoFocus
          />
        </div>
        {CATEGORIES.map(cat => (
          <div
            key={cat.id}
            className={`${styles.newDropdownCat} ${category === cat.id ? styles.newDropdownCatActive : ''}`}
            onClick={() => setCategory(cat.id)}
          >
            {cat.label}
          </div>
        ))}
      </div>

      {/* Right: items */}
      <div className={styles.newDropdownRight}>
        {filtered.map(item => (
          <div
            key={item.id}
            className={styles.newDropdownItem}
            onClick={() => {
              onAction({ type: item.action });
              onClose();
            }}
          >
            <ItemIcon type={item.icon} />
            <div className={styles.newDropdownItemInfo}>
              <div className={styles.newDropdownItemName}>{item.name}</div>
              <div className={styles.newDropdownItemDesc}>{item.desc}</div>
            </div>
          </div>
        ))}
        {filtered.length === 0 && (
          <div style={{ padding: '16px 14px', color: '#8a9ba8', fontSize: 13 }}>
            No results found
          </div>
        )}
        <div className={styles.newDropdownHotkeys}>
          <span>HOTKEYS</span>
          <span className={styles.newDropdownHotkey}>shift</span>
          <span className={styles.newDropdownHotkey}>N</span>
          <span>Open menu</span>
        </div>
      </div>
    </div>
  );
}
