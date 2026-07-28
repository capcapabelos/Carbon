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
import { FileTypeIcon } from './FileTypeIcon';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

// ============================================================================
// TYPES
// ============================================================================

export interface NewItemAction {
  type:
    | 'folder' | 'file' | 'link' | 'dataset' | 'notebook' | 'upload' | 'page'
    | 'object_type' | 'action_type' | 'shared_property' | 'link_type'
    | 'source' | 'pipeline' | 'lineage' | 'graph' | 'map' | 'dashboard'
    | 'media_set' | 'trained_model' | 'fine_tuned_model'
    | 'sql' | 'python';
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
  { id: 'ontology', label: 'Ontology' },
  { id: 'models', label: 'Models' },
  { id: 'automation', label: 'Automation' },
];

interface DropdownItem {
  id: string;
  /** project_files type for FileTypeIcon — or 'upload' / 'fine_tuned_model' specials. */
  icon: string;
  name: string;
  desc: string;
  category: string[];
  action: NewItemAction['type'];
}

const ITEMS: DropdownItem[] = [
  {
    id: 'folder', icon: 'folder', name: 'Folder',
    desc: 'Organize your resources into folders.',
    category: ['all', 'data', 'app', 'ontology', 'models', 'automation'],
    action: 'folder',
  },
  {
    id: 'notebook', icon: 'notebook', name: 'Jupyter notebook',
    desc: 'Interactive Jupyter notebook for analysis and exploration in Python.',
    category: ['all', 'app', 'models'],
    action: 'notebook',
  },
  {
    id: 'sql', icon: 'sql', name: 'SQL file',
    desc: 'Ideal for simple to moderately complex pipelines.',
    category: ['all', 'data', 'app'],
    action: 'sql',
  },
  {
    id: 'python', icon: 'python', name: 'Python file',
    desc: 'For building data pipelines using feature-rich Python transforms',
    category: ['all', 'data', 'app', 'models'],
    action: 'python',
  },
  {
    id: 'page', icon: 'page', name: 'Notepad',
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
  // 'upload' (Upload files) moved to the Warehouse Create menu — file-backed
  // datasets (media set / unstructured dataset) are Warehouse assets, not Files.
  {
    id: 'source', icon: 'source', name: 'Data source',
    desc: 'Connect to an external database, warehouse, or API to ingest data.',
    category: ['all', 'data'],
    action: 'source',
  },
  {
    id: 'action_type', icon: 'action_type', name: 'Action type',
    desc: 'Configure a reusable action that users can execute on your ontology.',
    category: ['all', 'ontology', 'automation'],
    action: 'action_type',
  },
  // 'dataset' (Dataset) moved to the Warehouse Create menu — same reasoning
  // as upload/media_set: a dataset is a Warehouse asset, not a Files item.
  // 'media_set' (Create a media set) moved to the Warehouse Create menu.
  {
    id: 'pipeline', icon: 'pipeline', name: 'Data Pipeline',
    desc: 'Build, transform, and deploy data workflows',
    category: ['all', 'data', 'app'],
    action: 'pipeline',
  },
  {
    id: 'lineage', icon: 'lineage', name: 'Lineage exploration',
    desc: 'Explore the lineage of your data across Carbon.',
    category: ['all', 'data', 'app'],
    action: 'lineage',
  },
  {
    id: 'graph', icon: 'graph', name: 'Graph',
    desc: 'Design a knowledge graph over your data.',
    category: ['all', 'app', 'ontology'],
    action: 'graph',
  },
  {
    id: 'map', icon: 'map', name: 'Map',
    desc: 'Visualize and analyze geospatial and geotemporal data.',
    category: ['all', 'app', 'data'],
    action: 'map',
  },
  {
    id: 'dashboard', icon: 'dashboard', name: 'Dashboard',
    desc: 'Compose interactive charts and tiles into a shareable dashboard.',
    category: ['all', 'app'],
    action: 'dashboard',
  },
  {
    id: 'object_type', icon: 'object_type', name: 'Object type',
    desc: 'Define a semantic object type mapping a dataset to a business concept.',
    category: ['all', 'ontology', 'models'],
    action: 'object_type',
  },
  {
    id: 'link_type', icon: 'link_type', name: 'Link type',
    desc: 'Define a relationship between two object types in your ontology.',
    category: ['all', 'ontology'],
    action: 'link_type',
  },
  {
    id: 'shared_property', icon: 'shared_property', name: 'Shared property',
    desc: 'Define a reusable property that can be shared across object types.',
    category: ['all', 'ontology', 'models'],
    action: 'shared_property',
  },
  {
    id: 'trained_model', icon: 'trained_model', name: 'Trained model',
    desc: 'Train custom machine learning models on your own data',
    category: ['all', 'models'],
    action: 'trained_model',
  },
  {
    id: 'fine_tuned_model', icon: 'fine_tuned_model', name: 'Fine-tuned model',
    desc: 'Refine pre-trained models with your data for higher accuracy on your use case.',
    category: ['all', 'models'],
    action: 'fine_tuned_model',
  },
];

// ============================================================================
// ICONS
// ============================================================================

function ItemIcon({ icon }: { icon: string }) {
  let inner: React.ReactNode;
  if (icon === 'notebook') {
    // New-menu only: show the Jupyter brand logo (not the `console` artifact
    // icon used everywhere else). Scoped here so it doesn't leak elsewhere.
    inner = <img src="/logos/jupyter.svg" alt="" style={{ width: 26, height: 26, maxWidth: 'none', objectFit: 'contain' }} />;
  } else if (icon === 'upload') {
    inner = renderIconByName('import', 18, 'var(--ws-text-secondary)');
  } else if (icon === 'trained_model') {
    // The app's canonical trained-model glyph (Training Studio + the trained
    // models modal both use `learning`).
    inner = renderIconByName('learning', 18, '#8B5CF6');
  } else if (icon === 'fine_tuned_model') {
    inner = renderIconByName('model', 18, '#8B5CF6');
  } else {
    // Canonical icon for the type, straight from the SSOT resolver.
    inner = <FileTypeIcon type={icon} size={18} />;
  }
  return <span className={styles.newDropdownItemIcon}>{inner}</span>;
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
      {/* Top: full-width search */}
      <div className={styles.newDropdownSearch}>
        <div className={styles.newDropdownSearchBox}>
          <svg className={styles.newDropdownSearchIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="7" cy="7" r="5" /><path d="M11 11l3.5 3.5" />
          </svg>
          <input
            className={styles.newDropdownSearchInput}
            placeholder="Search for apps…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            autoFocus
          />
        </div>
      </div>

      {/* Body: categories rail + items list */}
      <div className={styles.newDropdownBody}>
        <div className={styles.newDropdownLeft}>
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
              <ItemIcon icon={item.icon} />
              <div className={styles.newDropdownItemInfo}>
                <div className={styles.newDropdownItemName}>{item.name}</div>
                <div className={styles.newDropdownItemDesc}>{item.desc}</div>
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className={styles.newDropdownEmpty}>No results found</div>
          )}
        </div>
      </div>

      {/* Footer: full-width hotkeys */}
      <div className={styles.newDropdownHotkeys}>
        <span>HOTKEYS</span>
        <span className={styles.newDropdownHotkey}>shift</span>
        <span className={styles.newDropdownHotkey}>N</span>
        <span>Open menu</span>
      </div>
    </div>
  );
}
