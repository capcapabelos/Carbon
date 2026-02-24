// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/graph/SaveToProjectModal.tsx — v3
//
// "Save" modal for node graphs → project_files.
// Self-contained browser: navigate projects → folders → confirm location.
//
// Two-phase UI:
//   Phase 1 (default): Name input + location display + Browse button
//   Phase 2 (browsing): Inline project/folder navigator replaces body
//
// The key insight: user navigates INTO a project/folder, then clicks
// "Save here" to confirm that location. Folders are navigation targets,
// not selection targets — this avoids the FileBrowserModal problem.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

export interface SaveResult {
  graphId: string;
  fileId: string;
  name: string;
  projectId: string;
  parentId: string | null;
}

interface Props {
  userId: string;
  defaultName: string;
  graphId?: string | null;
  graphData: { nodes: any[]; edges: any[]; viewport?: any };
  onSaved: (result: SaveResult) => void;
  onClose: () => void;
}

interface ProjectItem { id: string; name: string; description?: string; }
interface FolderItem { id: string; name: string; type: string; }

// ─────────────────────────────────────────────────────────────────
// ICONS
// ─────────────────────────────────────────────────────────────────

function GraphFileIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" strokeWidth="1.3" strokeLinecap="round">
      <circle cx="6" cy="10" r="2.5" fill="rgba(45,114,210,0.12)" stroke="#2d72d2" />
      <circle cx="14" cy="5" r="2.5" fill="rgba(45,114,210,0.12)" stroke="#2d72d2" />
      <circle cx="14" cy="15" r="2.5" fill="rgba(45,114,210,0.12)" stroke="#2d72d2" />
      <path d="M8.3 8.8L11.7 6.2M8.3 11.2L11.7 13.8" stroke="#2d72d2" />
    </svg>
  );
}

function FolderIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="#d4a82a">
      <path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" />
    </svg>
  );
}

function ProjectIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="3" y="3" width="12" height="12" rx="2" />
      <path d="M3 7h12" />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function SaveToProjectModal({ userId, defaultName, graphId, graphData, onSaved, onClose }: Props) {
  const [fileName, setFileName] = useState(defaultName || '');
  const [isSaving, setIsSaving] = useState(false);

  // Browse state
  const [phase, setPhase] = useState<'form' | 'browse'>('form');
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [isLoadingBrowse, setIsLoadingBrowse] = useState(false);

  // Current browse position
  const [browseProjectId, setBrowseProjectId] = useState<string | null>(null);
  const [browseProjectName, setBrowseProjectName] = useState('');
  const [browseFolderStack, setBrowseFolderStack] = useState<Array<{ id: string; name: string }>>([]);

  // Confirmed location (set when user clicks "Save here")
  const [location, setLocation] = useState<{
    projectId: string;
    projectName: string;
    folderId: string | null;
    folderName: string;
  } | null>(null);

  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setTimeout(() => nameInputRef.current?.focus(), 100); }, []);

  // ── Load projects ──
  const loadProjects = useCallback(async () => {
    setIsLoadingBrowse(true);
    try {
      const res = await fetch(`/api/projects?userId=${userId}`);
      if (res.ok) { const d = await res.json(); setProjects(d.projects || []); }
    } catch { setProjects([]); }
    finally { setIsLoadingBrowse(false); }
  }, [userId]);

  // ── Load folders in current location ──
  const loadFolders = useCallback(async (projectId: string, parentId: string | null) => {
    setIsLoadingBrowse(true);
    try {
      let url = `/api/projects?userId=${userId}&projectId=${projectId}`;
      if (parentId) url += `&parentId=${parentId}`;
      const res = await fetch(url);
      if (res.ok) {
        const d = await res.json();
        setFolders((d.files || []).filter((f: any) => f.type === 'folder'));
      } else { setFolders([]); }
    } catch { setFolders([]); }
    finally { setIsLoadingBrowse(false); }
  }, [userId]);

  // ── Open browse phase ──
  const handleOpenBrowse = useCallback(() => {
    setPhase('browse');
    setBrowseProjectId(null);
    setBrowseProjectName('');
    setBrowseFolderStack([]);
    loadProjects();
  }, [loadProjects]);

  // ── Navigate into project ──
  const handleSelectProject = useCallback((proj: ProjectItem) => {
    setBrowseProjectId(proj.id);
    setBrowseProjectName(proj.name);
    setBrowseFolderStack([]);
    loadFolders(proj.id, null);
  }, [loadFolders]);

  // ── Navigate into folder ──
  const handleOpenFolder = useCallback((folder: FolderItem) => {
    if (!browseProjectId) return;
    setBrowseFolderStack(prev => [...prev, { id: folder.id, name: folder.name }]);
    loadFolders(browseProjectId, folder.id);
  }, [browseProjectId, loadFolders]);

  // ── Breadcrumb navigation ──
  const handleBreadcrumbRoot = useCallback(() => {
    setBrowseProjectId(null);
    setBrowseProjectName('');
    setBrowseFolderStack([]);
    loadProjects();
  }, [loadProjects]);

  const handleBreadcrumbProject = useCallback(() => {
    if (!browseProjectId) return;
    setBrowseFolderStack([]);
    loadFolders(browseProjectId, null);
  }, [browseProjectId, loadFolders]);

  const handleBreadcrumbFolder = useCallback((index: number) => {
    if (!browseProjectId) return;
    const newStack = browseFolderStack.slice(0, index + 1);
    setBrowseFolderStack(newStack);
    loadFolders(browseProjectId, newStack[newStack.length - 1].id);
  }, [browseProjectId, browseFolderStack, loadFolders]);

  // ── Confirm current browse location ──
  const handleConfirmLocation = useCallback(() => {
    if (!browseProjectId) return;
    const lastFolder = browseFolderStack.length > 0 ? browseFolderStack[browseFolderStack.length - 1] : null;
    setLocation({
      projectId: browseProjectId,
      projectName: browseProjectName,
      folderId: lastFolder?.id || null,
      folderName: lastFolder?.name || browseProjectName,
    });
    setPhase('form');
  }, [browseProjectId, browseProjectName, browseFolderStack]);

  // ── Save ──
  const handleSave = useCallback(async () => {
    if (!fileName.trim() || !location) return;
    setIsSaving(true);
    try {
      let finalGraphId = graphId;

      if (!finalGraphId || finalGraphId.startsWith('temp-')) {
        const ngRes = await fetch('/api/node/graphs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, name: fileName.trim(), graph_data: graphData }),
        });
        if (!ngRes.ok) throw new Error('Failed to create graph');
        const ngData = await ngRes.json();
        finalGraphId = ngData.graph.id;
      } else {
        await fetch('/api/node/graphs', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId, id: finalGraphId,
            updates: { name: fileName.trim(), graph_data: graphData },
          }),
        });
      }

       const pfRes = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: location.projectId,
          parentId: location.folderId,
          name: fileName.trim(),
          fileType: 'graph',
          sourceId: finalGraphId,
          metadata: { node_graph_id: finalGraphId },
        }),
      });
      if (!pfRes.ok) throw new Error('Failed to save to project');
      const pfData = await pfRes.json();

      toast.success(`Saved "${fileName.trim()}" to project`);
      onSaved({
        graphId: finalGraphId!,
        fileId: pfData.file.id,
        name: fileName.trim(),
        projectId: location.projectId,
        parentId: location.folderId,
      });
    } catch (err: any) {
      console.error('[SaveToProjectModal] Save error:', err);
      toast.error(err.message || 'Failed to save');
    } finally {
      setIsSaving(false);
    }
  }, [fileName, location, graphId, graphData, userId, onSaved]);

  const locationDisplay = location ? location.folderName : 'Select a location…';
  const canSave = fileName.trim().length > 0 && location !== null && !isSaving;

  // Current browse path for display
  const browsePath = browseProjectId
    ? [browseProjectName, ...browseFolderStack.map(f => f.name)].join(' / ')
    : 'Projects';

  // ═══════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════

  return createPortal(
    <div style={OVERLAY} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={MODAL}>
        {/* ── Header ── */}
        <div style={HEADER}>
          <span style={HEADER_TITLE}>{phase === 'browse' ? 'Choose location' : 'Save'}</span>
          <button onClick={phase === 'browse' ? () => setPhase('form') : onClose} style={CLOSE_BTN}>
            {phase === 'browse' ? (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 3l8 8M11 3l-8 8" /></svg>
            )}
          </button>
        </div>

        {phase === 'form' ? (
          <>
            {/* ── Form body ── */}
            <div style={BODY}>
              <div style={FIELD}>
                <label style={LABEL}>File name</label>
                <div style={INPUT_WRAP}>
                  <div style={INPUT_ICON_WRAP}><GraphFileIcon /></div>
                  <input
                    ref={nameInputRef}
                    value={fileName}
                    onChange={e => setFileName(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && canSave) handleSave(); }}
                    placeholder="Enter a name…"
                    style={INPUT}
                  />
                </div>
              </div>

              <div style={FIELD}>
                <label style={LABEL}>Location</label>
                <div style={LOCATION_ROW}>
                  <div style={LOCATION_SELECT}>
                    {location ? <FolderIcon /> : <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#8b949e" strokeWidth="1.3"><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M5 8h6M8 5v6" /></svg>}
                    <span style={LOCATION_TEXT}>{locationDisplay}</span>
                  </div>
                  <button style={BROWSE_BTN} onClick={handleOpenBrowse}>Browse</button>
                </div>
              </div>
            </div>

            {/* ── Form footer ── */}
            <div style={FOOTER}>
              <button style={CANCEL_BTN} onClick={onClose}>Cancel</button>
              <button
                style={{ ...SAVE_BTN, opacity: canSave ? 1 : 0.5, cursor: canSave ? 'pointer' : 'default' }}
                onClick={handleSave}
                disabled={!canSave}
              >
                {isSaving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </>
        ) : (
          <>
            {/* ── Browse body ── */}
            <div style={BROWSE_BREADCRUMB}>
              <span style={{ ...BROWSE_CRUMB, cursor: 'pointer', fontWeight: !browseProjectId ? 600 : 400 }} onClick={handleBreadcrumbRoot}>
                Projects
              </span>
              {browseProjectId && (
                <>
                  <span style={BROWSE_SEP}>›</span>
                  <span
                    style={{ ...BROWSE_CRUMB, cursor: 'pointer', fontWeight: browseFolderStack.length === 0 ? 600 : 400 }}
                    onClick={handleBreadcrumbProject}
                  >
                    {browseProjectName}
                  </span>
                </>
              )}
              {browseFolderStack.map((f, i) => (
                <React.Fragment key={f.id}>
                  <span style={BROWSE_SEP}>›</span>
                  <span
                    style={{ ...BROWSE_CRUMB, cursor: 'pointer', fontWeight: i === browseFolderStack.length - 1 ? 600 : 400 }}
                    onClick={() => handleBreadcrumbFolder(i)}
                  >
                    {f.name}
                  </span>
                </React.Fragment>
              ))}
            </div>

            <div style={BROWSE_LIST}>
              {isLoadingBrowse ? (
                <div style={BROWSE_EMPTY}>Loading…</div>
              ) : !browseProjectId ? (
                /* ── Project list ── */
                projects.length === 0 ? (
                  <div style={BROWSE_EMPTY}>No projects found</div>
                ) : (
                  projects.map(p => (
                    <div key={p.id} style={BROWSE_ROW} onClick={() => handleSelectProject(p)}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, #f3f4f6)')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <ProjectIcon />
                      <span style={BROWSE_ROW_NAME}>{p.name}</span>
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" opacity={0.4}><path d="M4.5 2.5l3.5 3.5-3.5 3.5" /></svg>
                    </div>
                  ))
                )
              ) : (
                /* ── Folder list (inside a project) ── */
                folders.length === 0 ? (
                  <div style={BROWSE_EMPTY_HINT}>
                    <FolderIcon size={24} />
                    <span>No subfolders here</span>
                    <span style={{ fontSize: 11, color: 'var(--ws-text-quaternary, #aaa)' }}>Graph will be saved at this level</span>
                  </div>
                ) : (
                  folders.map(f => (
                    <div key={f.id} style={BROWSE_ROW} onClick={() => handleOpenFolder(f)}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, #f3f4f6)')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <FolderIcon />
                      <span style={BROWSE_ROW_NAME}>{f.name}</span>
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" opacity={0.4}><path d="M4.5 2.5l3.5 3.5-3.5 3.5" /></svg>
                    </div>
                  ))
                )
              )}
            </div>

            {/* ── Browse footer ── */}
            <div style={FOOTER}>
              <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {browsePath}
              </span>
              <button style={CANCEL_BTN} onClick={() => setPhase('form')}>Back</button>
              <button
                style={{ ...CONFIRM_LOC_BTN, opacity: browseProjectId ? 1 : 0.5 }}
                onClick={handleConfirmLocation}
                disabled={!browseProjectId}
              >
                Save here
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}

// ─────────────────────────────────────────────────────────────────
// STYLES
// ─────────────────────────────────────────────────────────────────

const OVERLAY: React.CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 10000,
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(2px)',
};

const MODAL: React.CSSProperties = {
  width: 480, maxWidth: '92vw', maxHeight: '75vh',
  background: 'var(--ws-bg, #f7f8fa)', borderRadius: 8,
  border: '1px solid var(--ws-border, #d0d7de)',
  boxShadow: '0 12px 40px rgba(0,0,0,0.22)',
  display: 'flex', flexDirection: 'column',
  fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif',
  overflow: 'hidden',
};

const HEADER: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
  padding: '14px 20px', borderBottom: '1px solid var(--ws-border, #e1e4e8)',
  flexShrink: 0,
};

const HEADER_TITLE: React.CSSProperties = {
  fontSize: 15, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)',
};

const CLOSE_BTN: React.CSSProperties = {
  width: 28, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center',
  border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 4,
  color: 'var(--ws-text-tertiary, #8b949e)',
};

const BODY: React.CSSProperties = {
  padding: '20px 20px 16px', display: 'flex', flexDirection: 'column', gap: 16,
};

const FIELD: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6 };

const LABEL: React.CSSProperties = {
  fontSize: 13, fontWeight: 500, color: 'var(--ws-text-secondary, #57606a)',
};

const INPUT_WRAP: React.CSSProperties = {
  display: 'flex', alignItems: 'center',
  border: '1px solid #2d72d2', borderRadius: 4,
  background: 'var(--ws-input-bg, #fff)', padding: '0 10px',
  boxShadow: '0 0 0 1px rgba(45,114,210,0.2)',
};

const INPUT_ICON_WRAP: React.CSSProperties = {
  display: 'flex', alignItems: 'center', marginRight: 8, flexShrink: 0,
};

const INPUT: React.CSSProperties = {
  flex: 1, border: 'none', outline: 'none', background: 'transparent',
  fontSize: 14, fontFamily: 'inherit', color: 'var(--ws-text, #1d1d1f)',
  padding: '9px 0',
};

const LOCATION_ROW: React.CSSProperties = { display: 'flex', gap: 8 };

const LOCATION_SELECT: React.CSSProperties = {
  flex: 1, display: 'flex', alignItems: 'center', gap: 8,
  padding: '8px 12px', borderRadius: 4,
  border: '1px solid var(--ws-border, #d0d7de)',
  background: 'var(--ws-bg-elevated, #e8ecf0)',
  fontSize: 13, color: 'var(--ws-text, #1d1d1f)', fontWeight: 500,
  cursor: 'default', minHeight: 36,
};

const LOCATION_TEXT: React.CSSProperties = {
  flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
};

const BROWSE_BTN: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 6,
  padding: '8px 16px', borderRadius: 4,
  border: '1px solid var(--ws-border, #d0d7de)',
  background: 'var(--ws-bg-elevated, #fff)',
  fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #1d1d1f)',
  cursor: 'pointer', fontFamily: 'inherit',
};

// Browse phase styles
const BROWSE_BREADCRUMB: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap',
  padding: '10px 20px', borderBottom: '1px solid var(--ws-border, #eaeef2)',
  fontSize: 12, color: 'var(--ws-text-secondary, #57606a)', flexShrink: 0,
};

const BROWSE_CRUMB: React.CSSProperties = {
  fontSize: 12, color: 'var(--ws-text, #1d1d1f)',
};

const BROWSE_SEP: React.CSSProperties = {
  fontSize: 11, color: 'var(--ws-text-quaternary, #8b949e)',
};

const BROWSE_LIST: React.CSSProperties = {
  flex: 1, overflowY: 'auto', minHeight: 180, maxHeight: 320,
  padding: '4px 0',
};

const BROWSE_ROW: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10,
  padding: '10px 20px', cursor: 'pointer',
  fontSize: 13, color: 'var(--ws-text, #1d1d1f)',
  transition: 'background 0.1s',
};

const BROWSE_ROW_NAME: React.CSSProperties = {
  flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  fontWeight: 500,
};

const BROWSE_EMPTY: React.CSSProperties = {
  padding: '40px 20px', textAlign: 'center',
  fontSize: 13, color: 'var(--ws-text-tertiary, #8b949e)',
};

const BROWSE_EMPTY_HINT: React.CSSProperties = {
  padding: '32px 20px', textAlign: 'center',
  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
  fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)',
};

const FOOTER: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8,
  padding: '12px 20px', borderTop: '1px solid var(--ws-border, #e1e4e8)',
  flexShrink: 0,
};

const CANCEL_BTN: React.CSSProperties = {
  padding: '7px 16px', borderRadius: 4,
  border: '1px solid var(--ws-border, #d0d7de)',
  background: 'var(--ws-bg-elevated, #fff)',
  fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #1d1d1f)',
  cursor: 'pointer', fontFamily: 'inherit',
};

const SAVE_BTN: React.CSSProperties = {
  padding: '7px 20px', borderRadius: 4,
  border: '1px solid #15803d', background: '#16a34a',
  fontSize: 13, fontWeight: 600, color: '#fff',
  fontFamily: 'inherit',
};

const CONFIRM_LOC_BTN: React.CSSProperties = {
  padding: '7px 16px', borderRadius: 4,
  border: '1px solid #2d72d2', background: '#2d72d2',
  fontSize: 13, fontWeight: 600, color: '#fff',
  cursor: 'pointer', fontFamily: 'inherit',
};