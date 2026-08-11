// app/(app)/[slug]/notebooks/seedData.ts
// Static client-only seed — two example projects, for visual parity with
// the reference layout. Nothing here is fetched or persisted.

import type { FolderEntry, NotebookCell, NotebookFile, OpenTab, PlainFile, TreeEntry } from './types';

function emptyPythonCell(id: string): NotebookCell {
  return { id, type: 'python', name: '', source: '', collapsed: false };
}

function plainFile(id: string, fileName: string, language: PlainFile['language'], role?: PlainFile['role']): PlainFile {
  return { id, kind: 'file', fileName, language, content: '', role };
}

/**
 * A "project" is just a FolderEntry whose children happen to include a
 * notebook and a streamlit_app.py — see types.ts's FolderEntry doc. Reused
 * for both the seed data below and the "+ Add new → Notebook / Streamlit
 * app" menu items (ProjectTreeSidebar.tsx via NotebooksClient.tsx): either
 * one creates the same shape, just opening a different tab afterwards.
 */
export function buildProjectFolder(
  id: string,
  name: string,
): { folder: FolderEntry; notebook: NotebookFile; streamlitApp: PlainFile } {
  const notebook: NotebookFile = {
    id: `${id}-nb`,
    kind: 'notebook',
    fileName: 'Untitled.ipynb',
    cells: [emptyPythonCell(`${id}-cell-1`)],
  };
  const streamlitApp = plainFile(`${id}-streamlit-app`, 'streamlit_app.py', 'python', 'streamlit-app');

  const folder: FolderEntry = {
    id,
    kind: 'folder',
    name,
    children: [
      {
        id: `${id}-streamlit-dir`,
        kind: 'folder',
        name: '.streamlit',
        children: [plainFile(`${id}-cfg-toml`, 'config.toml', 'toml')],
      },
      plainFile(`${id}-cfg-pyproject`, 'pyproject.toml', 'toml'),
      plainFile(`${id}-cfg-yml`, 'snowflake.yml', 'yaml'),
      streamlitApp,
      notebook,
    ],
  };

  return { folder, notebook, streamlitApp };
}

const project1 = buildProjectFolder('proj-1', 'Untitled');
const project2 = buildProjectFolder('proj-2', 'Untitled 1');

export const SEED_ROOT_ITEMS: TreeEntry[] = [project1.folder, project2.folder];

export const INITIAL_OPEN_TABS: OpenTab[] = [
  {
    id: project1.notebook.id,
    fileId: project1.notebook.id,
    fileName: project1.notebook.fileName,
    kind: 'notebook',
    closable: true,
  },
  {
    id: project1.streamlitApp.id,
    fileId: project1.streamlitApp.id,
    fileName: project1.streamlitApp.fileName,
    kind: 'file',
    closable: true,
  },
];

/** Read by NotebooksClient's `initialTab === 'streamlit'` handling (see
 *  page.tsx / WorkspaceHomeTab.tsx's "Streamlit App" card). */
export const FIRST_STREAMLIT_APP_ID = project1.streamlitApp.id;
