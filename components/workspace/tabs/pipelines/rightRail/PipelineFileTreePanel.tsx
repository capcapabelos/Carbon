// components/workspace/tabs/pipelines/rightRail/PipelineFileTreePanel.tsx
// Right-rail "Pipeline file tree" tool. Lists every artifact on the
// canvas and lets the user organise them into folders — create a folder,
// then drag artifacts into it. The grouping is a pure presentation
// overlay (it does NOT touch the DAG); it persists via the canvas spec
// auto-save so folders + drops survive reloads. Clicking a row selects +
// centres the canvas on that node via useGoToNode.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderPlus, ChevronDown, ChevronRight, Folder, Trash2, ChevronsDownUp, ChevronsUpDown,
} from 'lucide-react';
import {
  usePipelineSearchNodes,
  usePipelineFileTree,
  useSetFileTree,
  useGoToNode,
  type PipelineSearchNode,
  type PipelineFileTreeFolder,
} from '../pipelineCanvasContext';
import type { RailPanelProps } from './panels';
import { renderArtifactGlyph } from './artifactGlyph';
import styles from './pipelineFileTreePanel.module.css';

// Sentinel "drop here = ungroup" target, distinct from any folder id.
const ROOT_DROP = '__root__';

function newFolderId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `f_${Math.random().toString(36).slice(2)}`;
}

export function PipelineFileTreePanel(_props: RailPanelProps) {
  const nodes = usePipelineSearchNodes();
  const fileTree = usePipelineFileTree();
  const setFileTree = useSetFileTree();
  const goToNode = useGoToNode();

  // Collapsed folders + which folder is being renamed — local UI state,
  // not persisted (a fresh open starts fully expanded).
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  // DnD: the node being dragged + the current drop target (folder id or
  // ROOT_DROP) so the UI can highlight where the drop will land.
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const folderIds = useMemo(() => new Set(fileTree.folders.map((f) => f.id)), [fileTree.folders]);

  // Partition the live nodes into per-folder buckets + a root bucket.
  // Assignments pointing at a deleted folder fall through to root, so the
  // view never shows a node under a folder that no longer exists.
  const { byFolder, root } = useMemo(() => {
    const map = new Map<string, PipelineSearchNode[]>();
    const rootBucket: PipelineSearchNode[] = [];
    for (const n of nodes) {
      const fid = fileTree.assignments[n.id];
      if (fid && folderIds.has(fid)) {
        const bucket = map.get(fid);
        if (bucket) bucket.push(n);
        else map.set(fid, [n]);
      } else {
        rootBucket.push(n);
      }
    }
    return { byFolder: map, root: rootBucket };
  }, [nodes, fileTree.assignments, folderIds]);

  // ── Mutations ──────────────────────────────────────────────────────
  const createFolder = () => {
    const id = newFolderId();
    setFileTree({ ...fileTree, folders: [...fileTree.folders, { id, name: 'New folder' }] });
    setRenamingId(id);
  };
  const renameFolder = (id: string, name: string) => {
    const trimmed = name.trim() || 'New folder';
    setFileTree({
      ...fileTree,
      folders: fileTree.folders.map((f) => (f.id === id ? { ...f, name: trimmed } : f)),
    });
  };
  const deleteFolder = (id: string) => {
    const assignments: Record<string, string> = {};
    for (const [nodeId, fid] of Object.entries(fileTree.assignments)) {
      if (fid !== id) assignments[nodeId] = fid;
    }
    setFileTree({ folders: fileTree.folders.filter((f) => f.id !== id), assignments });
  };
  const moveNode = (nodeId: string, folderId: string | null) => {
    const current = fileTree.assignments[nodeId] ?? null;
    if (current === folderId) return;
    const assignments = { ...fileTree.assignments };
    if (folderId === null) delete assignments[nodeId];
    else assignments[nodeId] = folderId;
    setFileTree({ ...fileTree, assignments });
  };

  const toggleCollapse = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const collapseAll = () => setCollapsed(new Set(fileTree.folders.map((f) => f.id)));
  const expandAll = () => setCollapsed(new Set());

  const endDrag = () => { setDraggingId(null); setDropTarget(null); };
  const dropOnto = (folderId: string | null) => {
    if (draggingId) moveNode(draggingId, folderId);
    endDrag();
  };

  const isEmpty = nodes.length === 0;
  const hasFolders = fileTree.folders.length > 0;

  return (
    <aside className={styles.panel} aria-label="Pipeline file tree">
      <header className={styles.header}>
        <h2 className={styles.title}>Pipeline file tree</h2>
        <div className={styles.headerActions}>
          <button type="button" className={styles.iconBtn} onClick={createFolder} aria-label="New folder" title="New folder">
            <FolderPlus size={15} />
          </button>
          <button type="button" className={styles.iconBtn} onClick={collapseAll} disabled={!hasFolders} aria-label="Collapse all" title="Collapse all">
            <ChevronsDownUp size={15} />
          </button>
          <button type="button" className={styles.iconBtn} onClick={expandAll} disabled={!hasFolders} aria-label="Expand all" title="Expand all">
            <ChevronsUpDown size={15} />
          </button>
        </div>
      </header>

      <div
        className={`${styles.tree} ${dropTarget === ROOT_DROP ? styles.rootDropActive : ''}`}
        onDragOver={(e) => { if (draggingId) { e.preventDefault(); setDropTarget(ROOT_DROP); } }}
        onDrop={(e) => { e.preventDefault(); dropOnto(null); }}
      >
        {isEmpty ? (
          <EmptyState />
        ) : (
          <>
            {fileTree.folders.map((folder) => (
              <FolderRow
                key={folder.id}
                folder={folder}
                nodes={byFolder.get(folder.id) ?? []}
                collapsed={collapsed.has(folder.id)}
                renaming={renamingId === folder.id}
                dragging={!!draggingId}
                dropActive={dropTarget === folder.id}
                onToggle={() => toggleCollapse(folder.id)}
                onStartRename={() => setRenamingId(folder.id)}
                onCommitRename={(name) => { renameFolder(folder.id, name); setRenamingId(null); }}
                onCancelRename={() => setRenamingId(null)}
                onDelete={() => deleteFolder(folder.id)}
                onDragEnter={() => { if (draggingId) setDropTarget(folder.id); }}
                onDrop={() => dropOnto(folder.id)}
                onNodeClick={goToNode}
                onNodeDragStart={setDraggingId}
                onNodeDragEnd={endDrag}
              />
            ))}

            {root.length > 0 && (
              <div className={styles.rootGroup}>
                {root.map((n) => (
                  <NodeRow
                    key={n.id}
                    node={n}
                    depth={0}
                    onClick={() => goToNode(n.id)}
                    onDragStart={() => setDraggingId(n.id)}
                    onDragEnd={endDrag}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

// ─────────────────────────────────────────────────────────── FOLDER ROW

function FolderRow({
  folder, nodes, collapsed, renaming, dragging, dropActive,
  onToggle, onStartRename, onCommitRename, onCancelRename, onDelete,
  onDragEnter, onDrop, onNodeClick, onNodeDragStart, onNodeDragEnd,
}: {
  folder: PipelineFileTreeFolder;
  nodes: PipelineSearchNode[];
  collapsed: boolean;
  renaming: boolean;
  dragging: boolean;
  dropActive: boolean;
  onToggle: () => void;
  onStartRename: () => void;
  onCommitRename: (name: string) => void;
  onCancelRename: () => void;
  onDelete: () => void;
  onDragEnter: () => void;
  onDrop: () => void;
  onNodeClick: (id: string) => void;
  onNodeDragStart: (id: string) => void;
  onNodeDragEnd: () => void;
}) {
  return (
    <div
      className={`${styles.folder} ${dropActive ? styles.folderDropActive : ''}`}
      onDragOver={(e) => { if (dragging) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; onDragEnter(); } }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); onDrop(); }}
    >
      <div className={styles.folderHeader} onClick={renaming ? undefined : onToggle}>
        <span className={styles.folderChevron}>
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </span>
        <Folder size={15} className={styles.folderIcon} />
        {renaming ? (
          <RenameInput
            initial={folder.name}
            onCommit={onCommitRename}
            onCancel={onCancelRename}
          />
        ) : (
          <span
            className={styles.folderName}
            title={folder.name}
            onDoubleClick={(e) => { e.stopPropagation(); onStartRename(); }}
          >
            {folder.name}
          </span>
        )}
        <button
          type="button"
          className={styles.folderDelete}
          aria-label="Delete folder"
          title="Delete folder"
          onClick={(e) => { e.stopPropagation(); onDelete(); }}
        >
          <Trash2 size={13} />
        </button>
      </div>

      {!collapsed && (
        <div className={styles.folderBody}>
          {nodes.length === 0 ? (
            <div className={styles.folderEmpty}>{dragging ? 'Drop here' : 'Empty'}</div>
          ) : (
            nodes.map((n) => (
              <NodeRow
                key={n.id}
                node={n}
                depth={1}
                onClick={() => onNodeClick(n.id)}
                onDragStart={() => onNodeDragStart(n.id)}
                onDragEnd={onNodeDragEnd}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

// ───────────────────────────────────────────────────────────── NODE ROW

function NodeRow({
  node, depth, onClick, onDragStart, onDragEnd,
}: {
  node: PipelineSearchNode;
  depth: number;
  onClick: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  return (
    <div
      className={styles.node}
      style={{ paddingLeft: 10 + depth * 16 }}
      draggable
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', node.id); onDragStart(); }}
      onDragEnd={onDragEnd}
      onClick={onClick}
      role="button"
      tabIndex={0}
    >
      <span className={styles.nodeIcon} style={{ background: `${node.color}1A` }}>
        {renderArtifactGlyph(node, 13)}
      </span>
      <span className={styles.nodeName} title={node.label}>{node.label}</span>
    </div>
  );
}

// ────────────────────────────────────────────────────────── RENAME INPUT

function RenameInput({
  initial, onCommit, onCancel,
}: {
  initial: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  // Guards against the Enter→blur double-fire committing twice.
  const doneRef = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const commit = () => { if (doneRef.current) return; doneRef.current = true; onCommit(value); };
  const cancel = () => { if (doneRef.current) return; doneRef.current = true; onCancel(); };

  return (
    <input
      ref={ref}
      className={styles.renameInput}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      }}
    />
  );
}

// ────────────────────────────────────────────────────────── EMPTY STATE

function EmptyState() {
  return (
    <div className={styles.emptyState}>
      <Folder size={30} className={styles.emptyIcon} aria-hidden />
      <p className={styles.emptyTitle}>No artifacts yet</p>
      <p className={styles.emptyHint}>
        Datasets, transforms, joins, models and outputs on the canvas list here.
        Create a folder to organise them.
      </p>
    </div>
  );
}
