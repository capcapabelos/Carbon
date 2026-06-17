'use client';

// lib/projects/useArtifactPath.ts
//
// Single source of truth for an artifact's REAL location in Project & Files —
// the project name + the folder chain that leads to it. Resolves from the
// artifact's file_id via the `file_path` scope of /api/projects, which walks
// project_files.parent_id up to the project root. Powers the app top-bar
// breadcrumb so it reflects where the artifact actually lives instead of a
// hardcoded path. `folders` excludes the artifact's own name (the leaf) — the
// host renders that itself so a live rename shows immediately without a refetch.

import { useEffect, useRef, useState } from 'react';

export interface ArtifactFolder {
  /** project_files.id of the folder — open it via { projectId, folderId }.
   *  Empty string when a legacy response carried names only (not clickable). */
  id: string;
  name: string;
}

export interface ArtifactPath {
  /** Project name (breadcrumb root). Null until resolved / on failure. */
  projectName: string | null;
  /** Space the project lives in (e.g. "Default"). */
  space: string | null;
  /** Ancestor folders root → immediate parent (leaf excluded), each clickable. */
  folders: ArtifactFolder[];
  /** Immediate parent folder id — for deep-linking into Project & Files. */
  parentFolderId: string | null;
  /** Owning project id. */
  projectId: string | null;
  loading: boolean;
}

const EMPTY: ArtifactPath = {
  projectName: null, space: null, folders: [], parentFolderId: null, projectId: null, loading: false,
};

export function useArtifactPath(fileId: string | null | undefined): ArtifactPath {
  const [path, setPath] = useState<ArtifactPath>(() =>
    fileId ? { ...EMPTY, loading: true } : EMPTY,
  );
  // Bump to force a re-resolve (e.g. an ancestor folder was renamed); folders
  // are kept in a ref so the rename listener can tell if the change is an
  // ancestor of this artifact without re-subscribing.
  const [bump, setBump] = useState(0);
  const foldersRef = useRef<ArtifactFolder[]>([]);

  useEffect(() => {
    if (!fileId) { setPath(EMPTY); foldersRef.current = []; return; }
    let cancelled = false;
    setPath((p) => ({ ...p, loading: true }));
    (async () => {
      try {
        const r = await fetch(
          `/api/projects?scope=file_path&fileId=${encodeURIComponent(fileId)}`,
          { cache: 'no-store' },
        );
        if (!r.ok) throw new Error();
        const d = await r.json();
        if (cancelled) return;
        // Prefer `ancestors` ({ id, name }) so each folder crumb is clickable.
        // Fall back to `segments` (names only, leaf included → drop it) for a
        // response from a deploy that predates the `ancestors` field.
        const folders: ArtifactFolder[] = Array.isArray(d?.ancestors)
          ? d.ancestors
              .filter((a: any) => a && typeof a.id === 'string' && typeof a.name === 'string')
              .map((a: any) => ({ id: a.id, name: a.name }))
          : (Array.isArray(d?.segments)
              ? d.segments.slice(0, -1).map((name: string) => ({ id: '', name }))
              : []);
        foldersRef.current = folders;
        setPath({
          projectName: d?.projectName ?? null,
          space: d?.space ?? null,
          folders,
          parentFolderId: d?.parentFolderId ?? null,
          projectId: d?.projectId ?? null,
          loading: false,
        });
      } catch {
        if (!cancelled) setPath({ ...EMPTY });
      }
    })();
    return () => { cancelled = true; };
  }, [fileId, bump]);

  // Re-resolve when an ANCESTOR folder of this artifact is renamed elsewhere,
  // so the breadcrumb path reflects the new folder name immediately. (The
  // artifact's own leaf rename is handled by ArtifactBreadcrumb directly.)
  useEffect(() => {
    if (!fileId) return;
    const onRenamed = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.fileId && foldersRef.current.some((f) => f.id === d.fileId)) setBump((b) => b + 1);
    };
    window.addEventListener('node:artifact-renamed', onRenamed);
    return () => window.removeEventListener('node:artifact-renamed', onRenamed);
  }, [fileId]);

  return path;
}
