// app/(app)/[slug]/notebooks/components/ProjectTreeSidebar.tsx
//
// The left tree — recursive over TreeEntry (folders can nest arbitrarily),
// with "+ Add new" spawning the seven creatable kinds plus two upload
// entries. Wrapping <TreeNode> in a plain recursive component is safe here:
// Carbon's TreeView propagates depth/selection via React Context (see
// TreeNode.js's DepthContext), not by cloning direct children — so nesting
// through an intermediate component doesn't break indentation or the
// expand/collapse chevrons the way it would with an older clone-based tree.
'use client';

import { useMemo, useRef } from 'react';
import Image from 'next/image';
import { MenuButton, MenuItem, MenuItemDivider, TreeView, TreeNode } from '@carbon/react';
import {
  Cafe,
  Folder,
  FolderAdd,
  Notebook as NotebookIcon,
  Script,
  Document,
  Code,
  DataBase,
  Upload,
} from '@carbon/icons-react';
import type { CreateKind, FolderEntry, OpenableFile, PlainFile, TreeEntry } from '../types';
import styles from '../notebooks.module.css';

function StreamlitIcon() {
  return <Image src="/logos/streamlit.svg" alt="" width={16} height={16} />;
}

function iconForFile(file: PlainFile) {
  if (file.role === 'streamlit-app') return Script;
  if (file.language === 'python') return Code;
  if (file.language === 'sql') return DataBase;
  if (file.language === 'java') return Cafe;
  return Document;
}

// A project scaffold (buildProjectFolder in seedData.ts) always wraps a
// `.streamlit` subfolder one level down — matching Snowflake's own default
// project layout, where the wrapping folder is branded with the Streamlit
// mark and `.streamlit` itself stays a plain folder icon. Structural check,
// not a stored flag: any folder that happens to contain a `.streamlit`
// child reads as "a project" and gets the mark, exactly like Snowflake.
function isStreamlitProjectFolder(folder: FolderEntry): boolean {
  return folder.children.some((child) => child.kind === 'folder' && child.name === '.streamlit');
}

function TreeEntryNode({ entry }: { entry: TreeEntry }) {
  if (entry.kind === 'folder') {
    const icon = isStreamlitProjectFolder(entry) ? StreamlitIcon : Folder;
    return (
      <TreeNode id={entry.id} label={entry.name} renderIcon={icon} isExpanded>
        {entry.children.map((child) => (
          <TreeEntryNode key={child.id} entry={child} />
        ))}
      </TreeNode>
    );
  }
  if (entry.kind === 'notebook') {
    return <TreeNode id={entry.id} label={entry.fileName} renderIcon={NotebookIcon} />;
  }
  return <TreeNode id={entry.id} label={entry.fileName} renderIcon={iconForFile(entry)} />;
}

interface ProjectTreeSidebarProps {
  items: TreeEntry[];
  activeFileId: string | null;
  onSelectFile: (file: OpenableFile) => void;
  onCreate: (kind: CreateKind) => void;
  onUploadFiles: (fileList: FileList) => void;
  onUploadFolder: (fileList: FileList) => void;
}

export default function ProjectTreeSidebar({
  items,
  activeFileId,
  onSelectFile,
  onCreate,
  onUploadFiles,
  onUploadFolder,
}: ProjectTreeSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const fileById = useMemo(() => {
    const map = new Map<string, OpenableFile>();
    const walk = (entries: TreeEntry[]) => {
      for (const entry of entries) {
        if (entry.kind === 'folder') walk(entry.children);
        else map.set(entry.id, entry);
      }
    };
    walk(items);
    return map;
  }, [items]);

  const handleSelect = (_event: unknown, node: { id?: string | number }) => {
    const file = node?.id != null ? fileById.get(String(node.id)) : undefined;
    if (file) onSelectFile(file);
  };

  return (
    <div className={styles.treeSidebar}>
      <div className={styles.treeSidebarHeader}>
        <MenuButton label="Add new" kind="tertiary" size="sm" className={styles.addProjectBtn}>
          <MenuItem label="Folder" renderIcon={Folder} onClick={() => onCreate('folder')} />
          <MenuItem label="File" renderIcon={Document} onClick={() => onCreate('file')} />
          <MenuItem label="SQL file" renderIcon={DataBase} onClick={() => onCreate('sql')} />
          <MenuItem label="Python file" renderIcon={Code} onClick={() => onCreate('python')} />
          <MenuItem label="Java file" renderIcon={Cafe} onClick={() => onCreate('java')} />
          <MenuItem label="Notebook (.ipynb)" renderIcon={NotebookIcon} onClick={() => onCreate('notebook')} />
          <MenuItem label="Streamlit app" renderIcon={StreamlitIcon} onClick={() => onCreate('streamlit-app')} />
          <MenuItemDivider />
          <MenuItem label="Upload files" renderIcon={Upload} onClick={() => fileInputRef.current?.click()} />
          <MenuItem label="Upload folder" renderIcon={FolderAdd} onClick={() => folderInputRef.current?.click()} />
        </MenuButton>
        <input
          ref={(el) => {
            fileInputRef.current = el;
          }}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) onUploadFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={(el) => {
            folderInputRef.current = el;
            el?.setAttribute('webkitdirectory', '');
          }}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) onUploadFolder(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      <TreeView
        label="Notebook projects"
        hideLabel
        active={activeFileId ?? undefined}
        selected={activeFileId ? [activeFileId] : []}
        onSelect={handleSelect}
      >
        {items.map((entry) => (
          <TreeEntryNode key={entry.id} entry={entry} />
        ))}
      </TreeView>
    </div>
  );
}
