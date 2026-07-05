// components/map/OverlapMenu.tsx
// ═══════════════════════════════════════════════════════════════════
// Overlap disambiguation menu — the elegant way a dense cluster of pins
// stops hiding objects under one another. When the cursor enters a pin
// whose projected position stacks with others (see useOverlapStacks), this
// popup lists every object in the stack (colour chip + icon + name + type),
// each row hover-highlightable and clickable. A close delay (owned by the
// caller via onMenuEnter/onMenuLeave) lets the cursor travel from the pin to
// the menu without it dismissing. Shared by the Map app, the object-type
// globe, and the object detail map so the behaviour is pixel-identical.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import { Popup } from 'react-map-gl/maplibre';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { PIN_H } from '@/lib/map/pin';

export interface OverlapMenuItem {
  id: string;
  name: string;
  color: string;
  icon?: string;
  typeName?: string;
}

interface OverlapMenuProps {
  anchor: { lng: number; lat: number };
  items: OverlapMenuItem[];
  hoveredId: string | null;
  onRowEnter: (id: string) => void;
  onRowClick: (id: string, additive: boolean) => void;
  onMenuEnter: () => void;
  onMenuLeave: () => void;
  /** Vertical popup offset; defaults to sitting just above a teardrop pin. */
  offsetY?: number;
}

export default function OverlapMenu({
  anchor, items, hoveredId, onRowEnter, onRowClick, onMenuEnter, onMenuLeave, offsetY,
}: OverlapMenuProps) {
  return (
    <Popup
      longitude={anchor.lng}
      latitude={anchor.lat}
      offset={[0, offsetY ?? -(PIN_H + 4)] as [number, number]}
      closeButton={false}
      closeOnClick={false}
      anchor="bottom"
      style={{ zIndex: 101 }}
    >
      <div
        onMouseEnter={onMenuEnter}
        onMouseLeave={onMenuLeave}
        style={{ minWidth: 200, maxWidth: 260, fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif' }}
      >
        <div style={{ fontSize: 10, fontWeight: 600, color: '#8b949e', textTransform: 'uppercase', letterSpacing: '.04em', padding: '0 2px 5px' }}>
          {items.length} overlapping
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1, maxHeight: 220, overflowY: 'auto' }}>
          {items.map((m) => (
            <div
              key={m.id}
              onMouseEnter={() => onRowEnter(m.id)}
              onClick={(e) => onRowClick(m.id, e.ctrlKey || e.metaKey)}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '5px 6px', borderRadius: 4,
                cursor: 'pointer', background: hoveredId === m.id ? '#f1f5f9' : 'transparent',
              }}
            >
              <div style={{ width: 22, height: 22, borderRadius: 5, background: m.color, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                {renderIconByName(m.icon || 'cube', 12, 'white')}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 550, color: '#24292f', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.name}</div>
                {m.typeName && <div style={{ fontSize: 10, color: '#8b949e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.typeName}</div>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Popup>
  );
}
