// components/workspace/tabs/objectexplorer/SelectionPreview.tsx
// ═══════════════════════════════════════════════════════════════════
// Selection Preview (Foundry-style) — the side pane that opens in the
// Object Explorer Results view when one or more objects are checked.
//
// • Single selection  → the object's detail body (map / properties /
//   linked objects) rendered in a narrow column.
// • Multiple selection → chips to switch which selected object is
//   previewed, above the same detail body.
//
// Reuses ObjectPreviewBody + useObjectData from ObjectDetail so the
// preview and the full object tab stay visually identical.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect } from 'react';
import { ListChecks, X, ExternalLink } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { type Tokens } from './tokens';
import { useObjectFavorites } from './objectFavorites';
import { useObjectData, ObjectPreviewBody, type ObjectType } from './ObjectDetail';
import { ObjectTypeStatusIcon } from '../modelmanager/objecttype/objectTypeStatus';
import { useObjectTypeStatus } from '../../shared/useObjectTypeStatus';

interface Props {
  t: Tokens;
  objects: { id: string; name: string }[];
  typeId: string;
  typeName: string;
  typeIcon: string;
  typeColor: string;
  onClose: () => void;
  onOpenTyped: (id: string, name: string, type: ObjectType) => void;
}

export default function SelectionPreview({ t, objects, typeId, typeName, typeIcon, typeColor, onClose, onOpenTyped }: Props) {
  const fav = useObjectFavorites();
  const statusOf = useObjectTypeStatus();
  const [activeIdx, setActiveIdx] = useState(0);
  // Keep the active index valid as the selection shrinks/grows.
  useEffect(() => { setActiveIdx(i => Math.min(i, Math.max(0, objects.length - 1))); }, [objects.length]);

  const active = objects[Math.min(activeIdx, objects.length - 1)] || objects[0];
  const { propDefs, object, links, linkTypes, loading } = useObjectData(typeId, active?.id || '');

  if (!active) return null;

  const displayName = object?.name || active.name || active.id;
  const currentType: ObjectType = { typeId, typeName, typeIcon, typeColor };
  const multi = objects.length > 1;

  return (
    <div style={{
      width: '100%', height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0,
      borderLeft: `1px solid ${t.border}`, background: t.pageBg,
    }}>
      {/* Pane header */}
      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 9, padding: '10px 14px', borderBottom: `1px solid ${t.border}`, background: t.surface }}>
        <ListChecks size={15} style={{ color: t.textMuted, flexShrink: 0 }} />
        <span style={{ fontSize: 13.5, fontWeight: 650, color: t.text }}>Selection Preview</span>
        {multi && (
          <span style={{ fontSize: 11, fontWeight: 600, color: t.textFaint, padding: '1px 7px', borderRadius: 3, background: t.segBg }}>{objects.length}</span>
        )}
        <div style={{ flex: 1 }} />
        <button onClick={onClose} title="Clear selection" style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, borderRadius: 5,
          border: 'none', background: 'transparent', cursor: 'pointer', color: t.textMuted, flexShrink: 0,
        }}
          onMouseEnter={e => (e.currentTarget.style.background = t.hover)}
          onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
          <X size={15} />
        </button>
      </div>

      {/* Selection chips (multi only) */}
      {multi && (
        <div style={{ flexShrink: 0, display: 'flex', gap: 6, flexWrap: 'wrap', maxHeight: 104, overflowY: 'auto', padding: '10px 14px', borderBottom: `1px solid ${t.borderSoft}`, background: t.surface }}>
          {objects.map((o, i) => {
            const on = i === activeIdx;
            return (
              <button key={o.id} onClick={() => setActiveIdx(i)} style={{
                display: 'flex', alignItems: 'center', gap: 7, maxWidth: 190, padding: '5px 9px', borderRadius: 5,
                border: `1px solid ${on ? t.accentSolid : t.border}`, background: on ? t.accentBg : t.surface,
                cursor: 'pointer', fontFamily: 'inherit',
              }}>
                <span style={{ width: 18, height: 18, borderRadius: 3, flexShrink: 0, background: `${typeColor}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {renderIconByName(typeIcon, 11, typeColor)}
                </span>
                <span style={{ fontSize: 12, fontWeight: on ? 600 : 500, color: on ? t.accent : t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name || o.id}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Active object header */}
      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderBottom: `1px solid ${t.borderSoft}`, background: t.surface }}>
        <span style={{ width: 30, height: 30, borderRadius: 5, flexShrink: 0, background: `${typeColor}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {renderIconByName(typeIcon, 17, typeColor)}
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span style={{ fontSize: 14, fontWeight: 650, color: t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName}</span>
            <button onClick={() => fav.toggle(active.id, { name: displayName, icon: typeIcon, color: typeColor, typeId, typeName })} title={fav.has(active.id) ? 'Remove from favorites' : 'Add to favorites'} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, flexShrink: 0,
              borderRadius: 5, border: 'none', background: 'transparent', cursor: 'pointer', padding: 0,
            }}>
              {renderIconByName(fav.has(active.id) ? 'star' : 'star-empty', 14, fav.has(active.id) ? '#f59e0b' : t.textFaint)}
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 1 }}>
            <span style={{ fontSize: 11.5, color: t.textMuted }}>{typeName}</span>
            <ObjectTypeStatusIcon status={statusOf(typeId)} size={13} />
          </div>
        </div>
        <button onClick={() => onOpenTyped(active.id, displayName, currentType)} style={{
          display: 'flex', alignItems: 'center', gap: 6, height: 28, padding: '0 10px', borderRadius: 5,
          border: `1px solid ${t.border}`, background: t.surface, cursor: 'pointer', color: t.textMuted,
          fontSize: 12, fontWeight: 500, fontFamily: 'inherit', flexShrink: 0,
        }}
          onMouseEnter={e => (e.currentTarget.style.background = t.hover)}
          onMouseLeave={e => (e.currentTarget.style.background = t.surface)}>
          Open in tab <ExternalLink size={13} />
        </button>
      </div>

      {/* Detail body (shared with ObjectDetail) */}
      <ObjectPreviewBody
        t={t} objectId={active.id} displayName={displayName}
        object={object} links={links} linkTypes={linkTypes} propDefs={propDefs} loading={loading}
        typeId={typeId} typeName={typeName} typeColor={typeColor} typeIcon={typeIcon}
        onOpenObject={(id, n, type) => onOpenTyped(id, n, type ?? currentType)}
        contentMaxWidth="none" contentPadding="16px 16px 36px"
      />
    </div>
  );
}
