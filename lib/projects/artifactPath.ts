// lib/projects/artifactPath.ts
//
// Resolve + copy an artifact's full path from its project root, e.g.
// "Project X/Folder/Subfolder/Item name". Uses the `file_path` scope of
// /api/projects, which walks project_files.parent_id up to the project and
// returns { projectName, segments } (segments end with the file name).

import { toast } from 'sonner';

export async function copyArtifactFullPath(fileId: string, fallback?: string): Promise<void> {
  let path = '';
  try {
    const r = await fetch(
      `/api/projects?scope=file_path&fileId=${encodeURIComponent(fileId)}`,
      { cache: 'no-store' },
    );
    if (r.ok) {
      const d = await r.json();
      const segs: string[] = Array.isArray(d?.segments) ? d.segments : [];
      if (d?.projectName) {
        // projectName + [folder…, fileName] → "Project/folder/.../Item".
        path = [d.projectName, ...segs].join('/');
      } else if (typeof d?.path === 'string') {
        path = d.path.replace(/^\//, '');
      }
    }
  } catch { /* fall through to the fallback */ }

  if (!path) path = (fallback ?? '').trim();
  if (!path) { toast.error('Could not resolve the path'); return; }

  try {
    await navigator.clipboard?.writeText(path);
    toast.success('Path copied to clipboard');
  } catch {
    toast.error('Could not copy to clipboard');
  }
}
