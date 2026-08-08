// components/workspace-carbon/files/FolderPickerModal.tsx
// Modal de navegacion de la topologia de Files para elegir una carpeta
// destino — "Guardar N items en X carpeta". Vista nueva construida desde
// cero sobre Carbon (Modal + Breadcrumb + lista navegable), sin reutilizar
// ningun picker de carpetas existente. Datos de muestra mientras no se
// conecta a la topologia real de Files.
'use client';

import { useMemo, useState } from 'react';
import {
  Modal, Breadcrumb, BreadcrumbItem, Search, TextInput, IconButton, Tag,
} from '@carbon/react';
import { Folder, FolderAdd, ChevronRight, Checkmark, Close } from '@carbon/icons-react';
import styles from './folderPicker.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface FolderNode {
  id: string;
  name: string;
  children?: FolderNode[];
}

export interface FolderPickerResult {
  id: string;
  name: string;
  path: string;
  breadcrumb: { id: string; name: string }[];
}

interface FolderPickerModalProps {
  open: boolean;
  /** How many items are being placed — drives the heading copy. */
  itemCount?: number;
  /** Singular label for the item being placed (e.g. "file", "dashboard"). */
  itemLabel?: string;
  /** Text on the primary action button. Defaults to "Save here". */
  confirmLabel?: string;
  /** Folder tree to browse. Falls back to sample data. */
  root?: FolderNode;
  onCancel: () => void;
  onConfirm: (folder: FolderPickerResult) => void;
}

// ============================================================================
// SAMPLE DATA
// ============================================================================

const SAMPLE_ROOT: FolderNode = {
  id: 'root',
  name: 'Files',
  children: [
    {
      id: 'drafts', name: 'Drafts', children: [
        { id: 'drafts-2026', name: '2026' },
        { id: 'drafts-archive', name: 'Archive' },
      ],
    },
    { id: 'assistant', name: '.assistant' },
    {
      id: 'pipeline-demo', name: 'Build Data Pipeline Demo', children: [
        { id: 'pipeline-demo-raw', name: 'raw' },
        { id: 'pipeline-demo-transformed', name: 'transformed' },
      ],
    },
    { id: 'shared-utils', name: 'shared_utils' },
    {
      id: 'sample-dashboards', name: 'Sample Dashboards', children: [
        { id: 'sample-dashboards-q1', name: 'Q1 Reports' },
        { id: 'sample-dashboards-q3', name: 'Q3 Reports' },
      ],
    },
  ],
};

// ============================================================================
// HELPERS
// ============================================================================

function findPath(root: FolderNode, pathIds: string[]): FolderNode[] {
  const nodes: FolderNode[] = [root];
  let current = root;
  for (const id of pathIds.slice(1)) {
    const next = current.children?.find((c) => c.id === id);
    if (!next) break;
    nodes.push(next);
    current = next;
  }
  return nodes;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function FolderPickerModal({
  open,
  itemCount = 1,
  itemLabel = 'item',
  confirmLabel = 'Save here',
  root = SAMPLE_ROOT,
  onCancel,
  onConfirm,
}: FolderPickerModalProps) {
  const [pathIds, setPathIds] = useState<string[]>([root.id]);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [tree, setTree] = useState<FolderNode>(root);

  const pathNodes = useMemo(() => findPath(tree, pathIds), [tree, pathIds]);
  const currentNode = pathNodes[pathNodes.length - 1];

  const childFolders = useMemo(() => {
    const kids = currentNode.children ?? [];
    if (!search.trim()) return kids;
    const q = search.trim().toLowerCase();
    return kids.filter((k) => k.name.toLowerCase().includes(q));
  }, [currentNode, search]);

  const enterFolder = (id: string) => {
    setPathIds((prev) => [...prev, id]);
    setSearch('');
    setCreating(false);
  };

  const jumpTo = (index: number) => {
    setPathIds((prev) => prev.slice(0, index + 1));
    setSearch('');
    setCreating(false);
  };

  const addFolder = () => {
    const name = newFolderName.trim();
    if (!name) return;
    const newNode: FolderNode = { id: `new-${Date.now().toString(36)}`, name, children: [] };

    const insertInto = (node: FolderNode): FolderNode => {
      if (node.id === currentNode.id) {
        return { ...node, children: [...(node.children ?? []), newNode] };
      }
      if (!node.children) return node;
      return { ...node, children: node.children.map(insertInto) };
    };
    setTree((prev) => insertInto(prev));
    setNewFolderName('');
    setCreating(false);
  };

  const handleConfirm = () => {
    onConfirm({
      id: currentNode.id,
      name: currentNode.name,
      path: pathNodes.map((n) => n.name).join(' / '),
      breadcrumb: pathNodes.map((n) => ({ id: n.id, name: n.name })),
    });
  };

  const itemNoun = itemCount === 1 ? itemLabel : `${itemLabel}s`;

  return (
    <Modal
      open={open}
      modalLabel="Choose a destination folder"
      modalHeading={`Save ${itemCount} ${itemNoun}`}
      primaryButtonText={confirmLabel}
      secondaryButtonText="Cancel"
      size="sm"
      onRequestClose={onCancel}
      onSecondarySubmit={onCancel}
      onRequestSubmit={handleConfirm}
    >
      <div className={styles.body}>
        <Breadcrumb noTrailingSlash className={styles.breadcrumb}>
          {pathNodes.map((node, i) => (
            <BreadcrumbItem
              key={node.id}
              isCurrentPage={i === pathNodes.length - 1}
              href="#"
              onClick={(e: React.MouseEvent) => { e.preventDefault(); jumpTo(i); }}
            >
              {node.name}
            </BreadcrumbItem>
          ))}
        </Breadcrumb>

        <Search
          size="sm"
          labelText="Filtrar carpetas"
          placeholder="Filtrar carpetas…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={styles.search}
        />

        <div className={styles.list}>
          {childFolders.length === 0 && !creating && (
            <p className={styles.emptyHint}>Esta carpeta no tiene subcarpetas.</p>
          )}
          {childFolders.map((f) => (
            <button key={f.id} type="button" className={styles.row} onClick={() => enterFolder(f.id)}>
              <Folder size={18} className={styles.rowIcon} />
              <span className={styles.rowLabel}>{f.name}</span>
              {!!f.children?.length && <Tag type="gray" size="sm">{f.children.length}</Tag>}
              <ChevronRight size={16} className={styles.rowChevron} />
            </button>
          ))}

          {creating && (
            <div className={styles.newFolderRow}>
              <Folder size={18} className={styles.rowIcon} />
              <TextInput
                id="new-folder-name"
                labelText=""
                hideLabel
                size="sm"
                autoFocus
                placeholder="Nombre de la carpeta"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') addFolder(); if (e.key === 'Escape') setCreating(false); }}
                className={styles.newFolderInput}
              />
              <IconButton kind="ghost" size="sm" label="Confirmar" disabled={!newFolderName.trim()} onClick={addFolder}>
                <Checkmark size={16} />
              </IconButton>
              <IconButton kind="ghost" size="sm" label="Cancelar" onClick={() => { setCreating(false); setNewFolderName(''); }}>
                <Close size={16} />
              </IconButton>
            </div>
          )}
        </div>

        {!creating && (
          <button type="button" className={styles.newFolderBtn} onClick={() => setCreating(true)}>
            <FolderAdd size={16} />
            Nueva carpeta
          </button>
        )}

        <div className={styles.destination}>
          <span className={styles.destinationLabel}>Ubicación seleccionada</span>
          <span className={styles.destinationPath} title={pathNodes.map((n) => n.name).join(' / ')}>
            {pathNodes.map((n) => n.name).join(' / ')}
          </span>
        </div>
      </div>
    </Modal>
  );
}
