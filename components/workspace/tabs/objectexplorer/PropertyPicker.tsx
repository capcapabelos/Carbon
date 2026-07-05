// components/workspace/tabs/objectexplorer/PropertyPicker.tsx
// ═══════════════════════════════════════════════════════════════════
// Property picker body — shared between the "Select a property to add a
// chart" modal and the inline header property search of the exploration
// view. Left rail = the analyzed type + its linked types; right panel =
// the active type's properties, filtered by the host-owned query.
//
// The host owns the search input (the modal's own field, or the
// exploration header bar) and forwards arrow/enter keystrokes through the
// imperative handle. Choosing a property is the hand-off to the chart
// engine via onSelect.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback, forwardRef, useImperativeHandle } from 'react';
import { ChevronRight, CornerDownLeft } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { toCanonicalName } from '@/lib/types/base-types';
import { EASE, type Tokens } from './tokens';
import DarkTooltip from './DarkTooltip';
import { CARDINALITY_LABEL, cardinalityIconName, orientCardinality } from '@/lib/ontology/cardinality';
import { ObjectTypeStatusIcon } from '../modelmanager/objecttype/objectTypeStatus';
import { useObjectTypeStatus } from '../../shared/useObjectTypeStatus';

const PK_BLUE = '#2d72d2';

export interface Prop {
  id: string;
  column_name: string;
  display_name: string;
  data_type: string;
  role?: string | null;
  enabled?: boolean;
  sort_order?: number;
}

export interface TypeRef { id: string; name: string; icon: string; color: string; card?: string }

export interface PropertyPickerHandle {
  handleKeyDown: (e: React.KeyboardEvent) => void;
}

export interface PropertyPickerProps {
  t: Tokens;
  objectTypeId: string;
  name: string;
  icon: string;
  color: string;
  links: any[];
  query: string;
  onSelect: (type: TypeRef, prop: Prop) => void;
  // Current type's props, when the host already has them loaded — avoids a
  // refetch on open (the inline header search passes these).
  seedProps?: Prop[];
  railWidth?: number;
}

function namespaceTag(name: string): string | null {
  const m = name.match(/^\[([^\]]+)\]/);
  return m ? m[1] : null;
}

const PropertyPicker = forwardRef<PropertyPickerHandle, PropertyPickerProps>(function PropertyPicker(
  { t, objectTypeId, name, icon, color, links, query, onSelect, seedProps, railWidth = 290 }, ref,
) {
  const statusOf = useObjectTypeStatus();
  const currentType: TypeRef = { id: objectTypeId, name, icon: icon || 'cube', color: color || '#6366f1' };

  const related = useMemo<TypeRef[]>(() => {
    const seen = new Set<string>();
    const out: TypeRef[] = [];
    for (const lt of links) {
      const currentIsSource = lt.source_type_id === objectTypeId;
      const r = currentIsSource ? lt.target_type : lt.source_type;
      if (!r || r.id === objectTypeId || seen.has(r.id)) continue;
      seen.add(r.id);
      out.push({
        id: r.id, name: r.name, icon: r.icon || 'cube', color: r.color || '#6366f1',
        card: orientCardinality(lt.cardinality, currentIsSource),
      });
    }
    return out;
  }, [links, objectTypeId]);

  const [activeType, setActiveType] = useState<TypeRef>(currentType);
  const [propsByType, setPropsByType] = useState<Record<string, { props: Prop[]; pk: string | null }>>(
    seedProps ? { [objectTypeId]: { props: seedProps, pk: null } } : {});
  const [loading, setLoading] = useState(false);
  const [hi, setHi] = useState(0);

  useEffect(() => { setActiveType({ id: objectTypeId, name, icon: icon || 'cube', color: color || '#6366f1' }); }, [objectTypeId, name, icon, color]);

  // Active type's properties — fetched on demand and cached per type id.
  useEffect(() => {
    if (propsByType[activeType.id]) return;
    let alive = true;
    const ac = new AbortController();
    setLoading(true);
    fetch(`/api/model?objectTypeId=${activeType.id}`, { signal: ac.signal })
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(meta => {
        if (!alive) return;
        const all: Prop[] = (meta?.properties || []).filter((p: any) => p.enabled !== false);
        all.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
        setPropsByType(prev => ({ ...prev, [activeType.id]: { props: all, pk: meta?.objectType?.primary_key_column ?? null } }));
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; ac.abort(); };
  }, [activeType.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const entry = propsByType[activeType.id];
  const allProps = entry?.props || [];
  const pkColumn = entry?.pk || null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allProps;
    return allProps.filter(p =>
      (p.display_name || p.column_name).toLowerCase().includes(q) ||
      p.column_name.toLowerCase().includes(q));
  }, [allProps, query]);

  useEffect(() => { setHi(0); }, [activeType.id, query]);

  const tag = namespaceTag(activeType.name);
  const isPk = useCallback(
    (p: Prop) => p.role === 'primary' || p.role === 'both' || (!!pkColumn && p.column_name === pkColumn),
    [pkColumn]);
  const choose = useCallback((p: Prop) => onSelect(activeType, p), [activeType, onSelect]);

  useImperativeHandle(ref, () => ({
    handleKeyDown(e: React.KeyboardEvent) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setHi(i => Math.min(filtered.length - 1, i + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(i => Math.max(0, i - 1)); }
      else if (e.key === 'Enter') { e.preventDefault(); const p = filtered[hi]; if (p) choose(p); }
    },
  }), [filtered, hi, choose]);

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
      {/* Left rail */}
      <div style={{
        width: railWidth, flexShrink: 0, borderRight: `1px solid ${t.border}`,
        background: t.surfaceAlt, overflowY: 'auto', padding: 8,
      }}>
        <SidebarTypeRow t={t} type={currentType} status={statusOf(currentType.id)} active={activeType.id === currentType.id}
          onClick={() => setActiveType(currentType)} showChevron />
        {related.length > 0 && (
          <div style={railLabel(t)}>Linked object types</div>
        )}
        {related.map(rt => (
          <SidebarTypeRow key={rt.id} t={t} type={rt} status={statusOf(rt.id)} active={activeType.id === rt.id}
            onClick={() => setActiveType(rt)} linked />
        ))}
      </div>

      {/* Properties */}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={railLabel(t)}>Properties</div>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 12px 12px' }}>
          {loading && !entry ? (
            <div style={{ padding: '24px 8px', fontSize: 13, color: t.textFaint }}>Loading properties…</div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: '24px 8px', fontSize: 13, color: t.textFaint }}>
              {query ? `No properties match “${query}”.` : 'No properties.'}
            </div>
          ) : filtered.map((p, i) => (
            <PropertyRow key={p.id} t={t} prop={p} pk={isPk(p)} tag={tag} status={statusOf(activeType.id)} active={i === hi}
              onMouseEnter={() => setHi(i)} onClick={() => choose(p)} />
          ))}
        </div>
      </div>
    </div>
  );
});

export default PropertyPicker;

// ============================================================================
// PIECES
// ============================================================================

function railLabel(t: Tokens): React.CSSProperties {
  return {
    fontSize: 10.5, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase',
    color: t.textFaint, padding: '14px 14px 8px',
  };
}

function SidebarTypeRow({ t, type, status, active, onClick, showChevron, linked }: {
  t: Tokens; type: TypeRef; status?: string; active: boolean; onClick: () => void; showChevron?: boolean; linked?: boolean;
}) {
  const [h, setH] = useState(false);
  return (
    <button onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '8px 10px', borderRadius: 4,
      border: 'none', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
      background: active ? t.accentBg : (h ? t.hover : 'transparent'),
      boxShadow: active ? `inset 2px 0 0 ${t.accentSolid}` : 'none',
      transition: `background 0.1s ${EASE}`,
    }}>
      {linked && type.card && (
        <DarkTooltip label={CARDINALITY_LABEL[type.card] || type.card}>
          <span style={{ display: 'flex', flexShrink: 0 }}>
            {renderIconByName(cardinalityIconName(type.card), 15, t.textMuted)}
          </span>
        </DarkTooltip>
      )}
      <span style={{
        width: 22, height: 22, borderRadius: 4, flexShrink: 0, background: `${type.color}18`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        {renderIconByName(type.icon, 13, type.color)}
      </span>
      <span style={{
        flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: active ? 600 : 500, color: t.text,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      }}>{type.name}</span>
      <ObjectTypeStatusIcon status={status} size={12} style={{ marginLeft: 'auto' }} />
      {showChevron && <ChevronRight size={14} style={{ color: t.textFaint, flexShrink: 0 }} />}
    </button>
  );
}

function PropertyRow({ t, prop, pk, tag, status, active, onMouseEnter, onClick }: {
  t: Tokens; prop: Prop; pk: boolean; tag: string | null; status?: string; active: boolean;
  onMouseEnter: () => void; onClick: () => void;
}) {
  return (
    <button onClick={onClick} onMouseEnter={onMouseEnter} style={{
      display: 'flex', alignItems: 'center', gap: 11, width: '100%', padding: '11px 12px', borderRadius: 4,
      border: `1px solid ${active ? t.accentSolid : 'transparent'}`, marginTop: 2,
      background: active ? t.accentBg : 'transparent', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
      transition: `background 0.1s ${EASE}`,
    }}>
      <DarkTooltip label={toCanonicalName(prop.data_type)}>
        <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, flexShrink: 0 }}>
          {renderDataTypeIcon(prop.data_type, 14)}
        </span>
      </DarkTooltip>
      <span style={{ fontSize: 13, fontWeight: 550, color: t.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '46%' }}>
        {prop.display_name || prop.column_name}
      </span>
      {pk && (
        <span style={{
          display: 'inline-flex', alignItems: 'center', flexShrink: 0, padding: '2px 7px', borderRadius: 3,
          fontSize: 11, fontWeight: 600, background: 'rgba(45,114,210,0.1)', color: PK_BLUE,
        }}>Primary key</span>
      )}
      {tag && (
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0, padding: '2px 7px', borderRadius: 3,
          fontSize: 11, fontWeight: 500, color: t.textMuted, border: `1px solid ${t.border}`,
        }}>
          {renderIconByName('book', 10, t.textFaint)}{tag}
        </span>
      )}
      <ObjectTypeStatusIcon status={status} size={12} style={{ marginLeft: 'auto' }} />
      <span style={{ flex: 1 }} />
      {active && <CornerDownLeft size={14} style={{ color: t.textMuted, flexShrink: 0 }} />}
    </button>
  );
}
