// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/graph/SaveToProjectModal.tsx — v4.1
//
// Save modal for node graphs → project_files.
// Uses ProjectLocationPicker for location selection.
// Dark mode: all inline styles use var(--ws-*) tokens.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import ProjectLocationPicker, { type LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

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

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function SaveToProjectModal({ userId, defaultName, graphId, graphData, onSaved, onClose }: Props) {
  const [fileName, setFileName] = useState(defaultName || '');
  const [isSaving, setIsSaving] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [location, setLocation] = useState<{ projectId: string; projectName: string; folderId: string | null; folderPath: string } | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const handleLocationSelect = (loc: LocationSelection) => {
    setLocation(loc);
    setShowPicker(false);
  };

  const handleSave = async () => {
    if (!fileName.trim() || !location) return;
    setIsSaving(true);
    try {
      // Step 1: Create or reuse graph
      let finalGraphId = graphId || null;
      if (!finalGraphId || finalGraphId.startsWith('temp-')) {
        const gRes = await fetch('/api/node/graphs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, name: fileName.trim(), graph_data: graphData }),
        });
        if (!gRes.ok) throw new Error('Failed to create graph');
        const gData = await gRes.json();
        finalGraphId = gData.graph?.id;
      }
      if (!finalGraphId) throw new Error('No graph ID');

      // Step 2: Create project_files entry
      const pfRes = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: location.projectId,
          parentId: location.folderId,
          name: fileName.trim(),
          fileType: 'lineage',
          sourceId: finalGraphId,
          metadata: { node_graph_id: finalGraphId },
        }),
      });
      if (!pfRes.ok) throw new Error('Failed to save to project');
      const pfData = await pfRes.json();

      onSaved({
        graphId: finalGraphId,
        fileId: pfData.file?.id || '',
        name: fileName.trim(),
        projectId: location.projectId,
        parentId: location.folderId,
      });
    } catch (err: any) {
      toast.error(err.message || 'Failed to save');
    } finally {
      setIsSaving(false);
    }
  };

  const canSave = fileName.trim().length > 0 && location !== null && !isSaving;

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ width: 460, background: 'var(--ws-bg-elevated, #fff)', borderRadius: 14, border: '1px solid var(--ws-border, #e0e3e8)', boxShadow: '0 24px 80px var(--ws-shadow-heavy, rgba(0,0,0,0.22))', display: 'flex', flexDirection: 'column', overflow: 'hidden' }} onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '18px 22px 14px', borderBottom: '1px solid var(--ws-border, #e5e7eb)' }}>
          <div style={{ width: 32, height: 32, borderRadius: 8, background: '#CF3F3818', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            {renderIconByName('data-lineage', 18, '#CF3F38')}
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)' }}>Save graph</div>
            <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 1 }}>Choose a name and project location</div>
          </div>
          <button onClick={onClose} style={{ width: 28, height: 28, border: 'none', background: 'none', cursor: 'pointer', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ws-text-tertiary, #8b949e)' }}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Name */}
          <div>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary, #57606a)', marginBottom: 6, display: 'block' }}>Name</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px', borderRadius: 8, border: '1px solid var(--ws-border-strong, #d0d7de)', background: 'var(--ws-bg-elevated, #fff)' }}>
              {renderIconByName('data-lineage', 16, 'var(--ws-text-tertiary, #8b949e)')}
              <input ref={nameRef} value={fileName} onChange={e => setFileName(e.target.value)} autoFocus
                onKeyDown={e => { if (e.key === 'Enter' && canSave) handleSave(); }}
                style={{ flex: 1, border: 'none', outline: 'none', fontSize: 13, fontFamily: 'inherit', color: 'var(--ws-text, #1d1d1f)', background: 'transparent' }}
                placeholder="Graph name…" />
            </div>
          </div>

          {/* Location */}
          <div>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary, #57606a)', marginBottom: 6, display: 'block' }}>Location</label>
            <button onClick={() => setShowPicker(true)}
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 12px', borderRadius: 8, border: '1px solid var(--ws-border-strong, #d0d7de)', background: 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', transition: 'border-color .1s' }}
              onMouseEnter={e => (e.currentTarget.style.borderColor = '#2d72d2')} onMouseLeave={e => (e.currentTarget.style.borderColor = 'var(--ws-border-strong, #d0d7de)')}>
              {location ? (
                <>
                  <svg width="14" height="14" viewBox="0 0 18 18" fill="#d4a82a"><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" /></svg>
                  <span style={{ fontSize: 13, color: 'var(--ws-text, #1d1d1f)', fontWeight: 500 }}>{location.folderPath}</span>
                </>
              ) : (
                <>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-quaternary, #c9d1d9)" strokeWidth="1.5"><circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" /></svg>
                  <span style={{ fontSize: 13, color: 'var(--ws-text-quaternary, #c9d1d9)' }}>Select a project location…</span>
                </>
              )}
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5" style={{ marginLeft: 'auto' }}><path d="M6 4l4 4-4 4" /></svg>
            </button>
          </div>
        </div>

        {/* Footer */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '14px 22px', borderTop: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-subtle, #fafbfc)' }}>
          <button onClick={onClose} style={{ padding: '8px 16px', borderRadius: 8, border: '1px solid var(--ws-border-strong, #d0d7de)', background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text-secondary, #57606a)', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
          <button onClick={handleSave} disabled={!canSave}
            style={{ padding: '8px 20px', borderRadius: 8, border: 'none', background: canSave ? '#2d72d2' : 'var(--ws-border, #e5e7eb)', color: canSave ? '#fff' : 'var(--ws-text-tertiary, #8b949e)', fontSize: 13, fontWeight: 600, cursor: canSave ? 'pointer' : 'not-allowed', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 6, opacity: isSaving ? 0.7 : 1, boxShadow: canSave ? '0 1px 3px rgba(45,114,210,0.3)' : 'none' }}>
            {isSaving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      {/* ProjectLocationPicker overlay */}
      {showPicker && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1100 }}>
          <ProjectLocationPicker userId={userId} title="Select location" onSelect={handleLocationSelect} onClose={() => setShowPicker(false)} />
        </div>
      )}
    </div>,
    document.body
  );
}