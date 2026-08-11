// app/(app)/[slug]/notebooks/uploadTree.ts
// Turns a browser FileList (from "Upload files" / "Upload folder") into
// TreeEntry[] — client-only, nothing is sent anywhere. A plain multi-file
// selection has no `webkitRelativePath`, so every file lands flat at the
// root; a folder selection carries `<top-folder>/.../file.ext` paths,
// which this rebuilds into nested FolderEntry objects.

import type { FileLanguage, PlainFile, TreeEntry, FolderEntry } from './types';

let uploadIdCounter = 0;
function nextUploadId(): string {
  uploadIdCounter += 1;
  return `upload-${uploadIdCounter}`;
}

function languageForFileName(name: string): FileLanguage {
  if (name.endsWith('.py')) return 'python';
  if (name.endsWith('.sql')) return 'sql';
  if (name.endsWith('.toml')) return 'toml';
  if (name.endsWith('.yml') || name.endsWith('.yaml')) return 'yaml';
  return 'text';
}

async function toPlainFile(file: File): Promise<PlainFile> {
  let content = '';
  try {
    content = await file.text();
  } catch {
    // Binary or unreadable — the file still shows up in the tree, just empty.
  }
  return { id: nextUploadId(), kind: 'file', fileName: file.name, language: languageForFileName(file.name), content };
}

export async function buildEntriesFromUpload(fileList: FileList): Promise<TreeEntry[]> {
  const files = Array.from(fileList);
  const withPaths = await Promise.all(
    files.map(async (file) => ({
      // `webkitRelativePath` only exists on entries picked via a
      // directory input; TS's DOM lib doesn't type it.
      path: (file as unknown as { webkitRelativePath?: string }).webkitRelativePath || file.name,
      plain: await toPlainFile(file),
    })),
  );

  const root: TreeEntry[] = [];
  const folderByPath = new Map<string, FolderEntry>();

  for (const { path, plain } of withPaths) {
    const parts = path.split('/').filter(Boolean);
    if (parts.length <= 1) {
      root.push(plain);
      continue;
    }
    let siblings = root;
    let accPath = '';
    for (let i = 0; i < parts.length - 1; i++) {
      accPath = accPath ? `${accPath}/${parts[i]}` : parts[i];
      let folder = folderByPath.get(accPath);
      if (!folder) {
        folder = { id: nextUploadId(), kind: 'folder', name: parts[i], children: [] };
        folderByPath.set(accPath, folder);
        siblings.push(folder);
      }
      siblings = folder.children;
    }
    siblings.push(plain);
  }

  return root;
}
