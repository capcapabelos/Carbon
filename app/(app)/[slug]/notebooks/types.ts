// app/(app)/[slug]/notebooks/types.ts
// Shared shapes for the Notebooks shell. Visual-only for now — the tree,
// cells and file content are pure client state, nothing is executed or
// persisted.

export type CellType = 'python' | 'sql' | 'java' | 'markdown';

export interface NotebookCell {
  id: string;
  type: CellType;
  /** Empty renders the "Add name..." placeholder in the cell header. */
  name: string;
  source: string;
  collapsed: boolean;
}

export interface NotebookFile {
  id: string;
  kind: 'notebook';
  fileName: string;
  cells: NotebookCell[];
}

export type FileLanguage = 'python' | 'sql' | 'java' | 'toml' | 'yaml' | 'text';

export interface PlainFile {
  id: string;
  kind: 'file';
  fileName: string;
  language: FileLanguage;
  content: string;
  /**
   * Marks this file as a Streamlit entrypoint — swaps the toolbar and
   * canvas to the split editor+preview view (see NotebooksClient.tsx's
   * `isStreamlitApp`). A marker field rather than a filename check: a
   * renamed or uploaded entrypoint still behaves like one.
   */
  role?: 'streamlit-app';
}

/**
 * A folder is just a name + nested entries — a "project" (Untitled,
 * Untitled 1, …) is nothing more than a FolderEntry whose children happen
 * to include a notebook and a streamlit_app.py, by convention (see
 * seedData.ts's buildProjectFolder). There is no separate "project" type:
 * one recursive shape renders the whole tree and "+ Add new" always
 * appends to it.
 */
export interface FolderEntry {
  id: string;
  kind: 'folder';
  name: string;
  children: TreeEntry[];
}

export type TreeEntry = FolderEntry | NotebookFile | PlainFile;

/** Anything that can be opened into a tab — everything except folders. */
export type OpenableFile = NotebookFile | PlainFile;

export interface OpenTab {
  id: string;
  fileId: string;
  fileName: string;
  kind: 'notebook' | 'file';
  closable: boolean;
}

/** The seven creatable item kinds behind "+ Add new" — see ProjectTreeSidebar.tsx. */
export type CreateKind = 'folder' | 'file' | 'sql' | 'python' | 'java' | 'notebook' | 'streamlit-app';
