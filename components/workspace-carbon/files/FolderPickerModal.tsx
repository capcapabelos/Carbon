// components/workspace-carbon/files/FolderPickerModal.tsx
// Modal de navegacion de la topologia de Files para elegir una carpeta
// destino — "Guardar N items en X carpeta". Carbon (Modal + Breadcrumb +
// lista navegable), sin reutilizar ningun picker de carpetas existente.
//
// Persistencia: cuando el caller NO pasa `root`, el modal entra en modo
// "live" y navega un backend real carpeta por carpeta — fetch perezoso al
// entrar en cada carpeta, "Nueva carpeta" hace un POST real y refresca.
// Pasar `root` sigue sirviendo para preview/testing estatico, sin red (ver
// SAMPLE_ROOT).
//
// Dos backends live, seleccionables via `mode` — NO son intercambiables,
// cada uno es la fuente de verdad de un destino distinto:
//
//   mode="files"    (default) → /api/files (file_items, el Files nuevo).
//   mode="projects"           → /api/projects (user_projects/project_files,
//                                el backend legacy). Necesario donde el
//                                consumidor final del id elegido sigue
//                                siendo project_files — hoy eso es
//                                /api/integrations/*/connect, que exige un
//                                projectId real y hace
//                                `.insert({project_id: projectId, ...})`.
//                                Pasarle un id de file_items ahi rompe el
//                                insert (o peor, guarda basura). En este
//                                modo el nivel superior lista PROYECTOS
//                                (user_projects) en vez de carpetas sueltas;
//                                entrar en uno navega sus project_files.
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal, Breadcrumb, BreadcrumbItem, Search, TextInput, TextArea, IconButton, Tag,
  InlineLoading, ActionableNotification,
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
  /** null = the destination's root (no parent folder) — file_items has no
   *  row representing "root" (parent_id IS NULL), and picking a project's
   *  root in "projects" mode has no project_files row either. */
  id: string | null;
  name: string;
  path: string;
  breadcrumb: { id: string | null; name: string }[];
}

/** A controlled text field the modal renders on the caller's behalf — the
 *  modal only picks a DESTINATION; the item's own name/description live in
 *  the caller's state, threaded through so `onConfirm` fires after they're
 *  already committed (no second round-trip to collect them). */
interface ModalTextField {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
}

interface FolderPickerModalProps {
  open: boolean;
  /** How many items are being placed — drives the heading copy. */
  itemCount?: number;
  /** Singular label for the item being placed (e.g. "file", "dashboard"). */
  itemLabel?: string;
  /** Text on the primary action button. Defaults to "Save here". */
  confirmLabel?: string;
  /** Which live backend to navigate — see the file header. Ignored when `root` is set. */
  mode?: 'files' | 'projects';
  /** Static/offline folder tree — when provided, disables live fetching. */
  root?: FolderNode;
  /** When provided, renders an editable Name field above the folder picker
   *  and gates the primary button on it being non-empty — for callers where
   *  the item doesn't have a name yet (e.g. saving a new Lineage
   *  exploration), instead of assuming a generic default like "Untitled". */
  nameField?: ModalTextField;
  /** When provided, renders an optional multi-line Description field
   *  beneath the name. Never required — description is optional context,
   *  not identity. */
  descriptionField?: ModalTextField;
  onCancel: () => void;
  onConfirm: (folder: FolderPickerResult) => void;
}

// ============================================================================
// SAMPLE DATA — only used when the caller explicitly passes `root`
// ============================================================================

export const SAMPLE_ROOT: FolderNode = {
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

// A path entry navigable in any mode: id is null only at the virtual root.
interface PathEntry { id: string | null; name: string }

// ============================================================================
// COMPONENT
// ============================================================================

export default function FolderPickerModal({
  open,
  itemCount = 1,
  itemLabel = 'item',
  confirmLabel = 'Save here',
  mode = 'files',
  root,
  nameField,
  descriptionField,
  onCancel,
  onConfirm,
}: FolderPickerModalProps) {
  const isLive = root === undefined;

  // ── Static/offline mode — unchanged from before ──
  const [pathIds, setPathIds] = useState<string[]>(root ? [root.id] : []);
  const [tree, setTree] = useState<FolderNode | undefined>(root);
  const staticPathNodes = useMemo(() => (tree ? findPath(tree, pathIds) : []), [tree, pathIds]);

  // ── Live mode — one stack shape, two possible backends behind it ──
  const [liveStack, setLiveStack] = useState<PathEntry[]>([{ id: null, name: 'Files' }]);
  const [liveChildren, setLiveChildren] = useState<FolderNode[]>([]);
  const [liveLoading, setLiveLoading] = useState(isLive);
  const [liveError, setLiveError] = useState<string | null>(null);

  // "projects" mode's virtual root (index 0) lists projects, not folders —
  // saving there has no valid destination yet, so the confirm button is
  // gated until at least a project is chosen.
  const atUnselectableRoot = isLive && mode === 'projects' && liveStack.length === 1;

  const fetchLiveChildren = useCallback(async (stack: PathEntry[]) => {
    if (!isLive) return;
    setLiveLoading(true);
    setLiveError(null);
    try {
      if (mode === 'projects') {
        if (stack.length === 1) {
          const resp = await fetch('/api/projects');
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) throw new Error(data?.message || data?.error || 'No se pudieron cargar los proyectos.');
          setLiveChildren((data.projects ?? []).map((p: any) => ({ id: p.id, name: p.name })));
        } else {
          const projectId = stack[1].id as string;
          const parentId = stack.length > 2 ? stack[stack.length - 1].id : null;
          const qs = new URLSearchParams({ projectId });
          if (parentId) qs.set('parentId', parentId);
          const resp = await fetch(`/api/projects?${qs.toString()}`);
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) throw new Error(data?.message || data?.error || 'No se pudieron cargar las carpetas.');
          const folders: FolderNode[] = (data.files ?? [])
            .filter((f: any) => f.type === 'folder')
            .map((f: any) => ({ id: f.id, name: f.name }));
          setLiveChildren(folders);
        }
      } else {
        const parentId = stack[stack.length - 1].id;
        const qs = parentId ? `?parentId=${encodeURIComponent(parentId)}` : '';
        const resp = await fetch(`/api/files${qs}`);
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data?.message || data?.error || 'No se pudieron cargar las carpetas.');
        const folders: FolderNode[] = (data.items ?? [])
          .filter((r: any) => r.kind === 'folder')
          .map((r: any) => ({ id: r.id, name: r.name }));
        setLiveChildren(folders);
      }
    } catch (err: any) {
      setLiveError(err.message || 'No se pudieron cargar las carpetas.');
      setLiveChildren([]);
    } finally {
      setLiveLoading(false);
    }
  }, [isLive, mode]);

  // Reset to the virtual root every time the modal (re)opens.
  useEffect(() => {
    if (open && isLive) setLiveStack([{ id: null, name: 'Files' }]);
  }, [open, isLive]);

  useEffect(() => {
    if (open && isLive) fetchLiveChildren(liveStack);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isLive, liveStack, fetchLiveChildren]);

  // ── Shared UI state ──
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [createError, setCreateError] = useState('');
  const [isSavingFolder, setIsSavingFolder] = useState(false);

  const displayPath: PathEntry[] = isLive ? liveStack : staticPathNodes;
  const current = displayPath[displayPath.length - 1];

  const childFolders = useMemo(() => {
    const kids = isLive ? liveChildren : (staticPathNodes[staticPathNodes.length - 1]?.children ?? []);
    if (!search.trim()) return kids;
    const q = search.trim().toLowerCase();
    return kids.filter((k) => k.name.toLowerCase().includes(q));
  }, [isLive, liveChildren, staticPathNodes, search]);

  const enterFolder = (id: string, name: string) => {
    if (isLive) setLiveStack((prev) => [...prev, { id, name }]);
    else setPathIds((prev) => [...prev, id]);
    setSearch('');
    setCreating(false);
    setCreateError('');
  };

  const jumpTo = (index: number) => {
    if (isLive) setLiveStack((prev) => prev.slice(0, index + 1));
    else setPathIds((prev) => prev.slice(0, index + 1));
    setSearch('');
    setCreating(false);
    setCreateError('');
  };

  const addFolder = async () => {
    const name = newFolderName.trim();
    if (!name || isSavingFolder) return;

    if (!isLive) {
      const newNode: FolderNode = { id: `new-${Date.now().toString(36)}`, name, children: [] };
      const currentId = staticPathNodes[staticPathNodes.length - 1].id;
      const insertInto = (node: FolderNode): FolderNode => {
        if (node.id === currentId) return { ...node, children: [...(node.children ?? []), newNode] };
        if (!node.children) return node;
        return { ...node, children: node.children.map(insertInto) };
      };
      setTree((prev) => (prev ? insertInto(prev) : prev));
      setNewFolderName('');
      setCreating(false);
      return;
    }

    setIsSavingFolder(true);
    setCreateError('');
    try {
      let resp: Response;
      if (mode === 'projects') {
        resp = liveStack.length === 1
          // At the virtual root — "new folder" here means a new top-level
          // project (project_files has nothing to attach to yet).
          ? await fetch('/api/projects', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 'project', name }),
            })
          : await fetch('/api/projects', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                projectId: liveStack[1].id,
                parentId: liveStack.length > 2 ? liveStack[liveStack.length - 1].id : null,
                name,
                fileType: 'folder',
              }),
            });
      } else {
        resp = await fetch('/api/files', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, kind: 'folder', parentId: current.id }),
        });
      }
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setCreateError(data?.error === 'name_in_use'
          ? `Ya existe una carpeta llamada "${name}" aquí.`
          : (data?.message || data?.error || 'No se pudo crear.'));
        return;
      }
      setNewFolderName('');
      setCreating(false);
      await fetchLiveChildren(liveStack);
    } catch (err: any) {
      setCreateError(err.message || 'No se pudo crear.');
    } finally {
      setIsSavingFolder(false);
    }
  };

  const handleConfirm = () => {
    if (atUnselectableRoot) return;

    if (isLive && mode === 'projects') {
      // breadcrumb[0] is always the project (the virtual "Files" entry is
      // dropped — folderPath conventions elsewhere in the app start at the
      // project name, never a synthetic root).
      const projectEntry = liveStack[1];
      const folderEntry = liveStack.length > 2 ? liveStack[liveStack.length - 1] : null;
      const rest = liveStack.slice(1);
      onConfirm({
        id: folderEntry ? folderEntry.id : null,
        name: (folderEntry ?? projectEntry).name,
        path: rest.map((n) => n.name).join(' / '),
        breadcrumb: rest.map((n) => ({ id: n.id, name: n.name })),
      });
      return;
    }

    // mode="files" live path also drops the synthetic "Files" root entry —
    // same reasoning as "projects" mode above, so a picked root folder's
    // `path`/`breadcrumb` don't carry a fake leading segment. Static mode
    // (a `root` prop) is unaffected — its root is a real, meaningful node.
    const confirmPath = isLive && mode === 'files' ? displayPath.slice(1) : displayPath;
    onConfirm({
      id: current.id,
      name: current.name,
      path: confirmPath.map((n) => n.name).join(' / '),
      breadcrumb: confirmPath.map((n) => ({ id: n.id, name: n.name })),
    });
  };

  const itemNoun = itemCount === 1 ? itemLabel : `${itemLabel}s`;
  const isEmpty = childFolders.length === 0 && !creating && !(isLive && liveLoading);
  const newFolderLabel = atUnselectableRoot ? 'Nuevo proyecto' : 'Nueva carpeta';
  const nameMissing = !!nameField && !nameField.value.trim();

  return (
    <Modal
      open={open}
      modalLabel="Choose a destination folder"
      modalHeading={`Save ${itemCount} ${itemNoun}`}
      primaryButtonText={confirmLabel}
      primaryButtonDisabled={atUnselectableRoot || nameMissing}
      secondaryButtonText="Cancel"
      size="sm"
      onRequestClose={onCancel}
      onSecondarySubmit={onCancel}
      onRequestSubmit={handleConfirm}
    >
      <div className={styles.body}>
        {nameField && (
          <TextInput
            id="folder-picker-item-name"
            labelText={nameField.label ?? 'Name'}
            placeholder={nameField.placeholder}
            value={nameField.value}
            onChange={(e) => nameField.onChange(e.target.value)}
            className={styles.nameField}
          />
        )}
        {descriptionField && (
          <TextArea
            id="folder-picker-item-description"
            labelText={descriptionField.label ?? 'Description (optional)'}
            placeholder={descriptionField.placeholder}
            value={descriptionField.value}
            onChange={(e) => descriptionField.onChange(e.target.value)}
            rows={2}
            className={styles.descriptionField}
          />
        )}

        <Breadcrumb noTrailingSlash className={styles.breadcrumb}>
          {displayPath.map((node, i) => (
            <BreadcrumbItem
              key={node.id ?? 'root'}
              isCurrentPage={i === displayPath.length - 1}
              href="#"
              onClick={(e: React.MouseEvent) => { e.preventDefault(); jumpTo(i); }}
            >
              {node.name}
            </BreadcrumbItem>
          ))}
        </Breadcrumb>

        {atUnselectableRoot && (
          <p className={styles.emptyHint} style={{ textAlign: 'left', padding: 0 }}>
            Elige un proyecto para guardar aquí, o crea uno nuevo.
          </p>
        )}

        <Search
          size="sm"
          labelText="Filtrar carpetas"
          placeholder={mode === 'projects' && liveStack.length === 1 ? 'Filtrar proyectos…' : 'Filtrar carpetas…'}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={styles.search}
        />

        <div className={styles.list}>
          {isLive && liveLoading && (
            <div className={styles.loadingRow}><InlineLoading description="Cargando…" /></div>
          )}

          {isLive && liveError && !liveLoading && (
            <ActionableNotification
              inline
              kind="error"
              lowContrast
              hideCloseButton
              title="No se pudo cargar."
              subtitle={liveError}
              actionButtonLabel="Reintentar"
              onActionButtonClick={() => fetchLiveChildren(liveStack)}
            />
          )}

          {isEmpty && !liveError && (
            <p className={styles.emptyHint}>
              {atUnselectableRoot ? 'Todavía no hay proyectos.' : 'Esta carpeta no tiene subcarpetas.'}
            </p>
          )}

          {!(isLive && liveLoading) && childFolders.map((f) => (
            <button key={f.id} type="button" className={styles.row} onClick={() => enterFolder(f.id, f.name)}>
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
                placeholder={atUnselectableRoot ? 'Nombre del proyecto' : 'Nombre de la carpeta'}
                value={newFolderName}
                invalid={!!createError}
                invalidText={createError}
                onChange={(e) => { setNewFolderName(e.target.value); setCreateError(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') addFolder(); if (e.key === 'Escape') { setCreating(false); setCreateError(''); } }}
                className={styles.newFolderInput}
              />
              <IconButton kind="ghost" size="sm" label="Confirmar" disabled={!newFolderName.trim() || isSavingFolder} onClick={addFolder}>
                <Checkmark size={16} />
              </IconButton>
              <IconButton kind="ghost" size="sm" label="Cancelar" onClick={() => { setCreating(false); setNewFolderName(''); setCreateError(''); }}>
                <Close size={16} />
              </IconButton>
            </div>
          )}
        </div>

        {!creating && (
          <button type="button" className={styles.newFolderBtn} onClick={() => setCreating(true)}>
            <FolderAdd size={16} />
            {newFolderLabel}
          </button>
        )}

        {!atUnselectableRoot && (
          <div className={styles.destination}>
            <span className={styles.destinationLabel}>Ubicación seleccionada</span>
            <span className={styles.destinationPath} title={displayPath.map((n) => n.name).join(' / ')}>
              {displayPath.map((n) => n.name).join(' / ')}
            </span>
          </div>
        )}
      </div>
    </Modal>
  );
}
