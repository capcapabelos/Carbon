// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/PropertiesSection.tsx
// All properties across every object type — grouped + collapsible,
// Ontology Manager style. Single fetch (scope=all_properties), grouped
// client-side by object type, ordered by sort_order.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import s from './properties.module.css';
import { renderIconByName, renderDataTypeIcon, resolveColor } from './objecttype/IconColorPicker';
import { PkBadge, TitleBadge, RoleTooltip, formatTypeLabel } from './objecttype/PropertyRoleBadges';
import { ObjectTypeStatusIcon } from './objecttype/objectTypeStatus';

interface Property {
  id: string;
  object_type_id: string;
  object_type_name: string;
  object_type_color: string;
  object_type_icon: string;
  object_type_status: string;
  column_name: string;
  display_name: string;
  data_type: string;
  role: string | null;
  enabled: boolean;
  searchable: boolean;
  sort_order: number;
  shared_property_id?: string | null;
  object_type_collapsed?: boolean;
}

interface Group {
  id: string;
  name: string;
  color: string;
  icon: string;
  status: string;
  props: Property[];
}

interface Props {
  userId: string;
  onCountChange?: (count: number) => void;
  /** Deep-link: open the property inside its object type's Properties tab. */
  onOpenProperty?: (objectTypeId: string, propertyId: string) => void;
}

// Object-type lifecycle → pill. Both 'experimental' and the legacy 'draft'
// value (still persisted via ModelTab / ObjectTypeSelector) map to Experimental;
// 'archived' to Archived; anything else to Active.
function statusPill(status: string): { label: string; color: string; bg: string } {
  if (status === 'archived') return { label: 'Archived', color: 'var(--ws-text-tertiary, #8b949e)', bg: 'rgba(107,114,128,0.12)' };
  if (status === 'experimental' || status === 'draft') return { label: 'Experimental', color: '#B8860B', bg: 'rgba(191,135,11,0.12)' };
  return { label: 'Active', color: '#1A7F37', bg: 'rgba(26,127,55,0.10)' };
}

export default function PropertiesSection({ userId, onCountChange, onOpenProperty }: Props) {
  const [properties, setProperties] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/model?scope=all_properties`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const props: Property[] = data.properties || [];
      setProperties(props);
      // Restore persisted collapse state (per object type, from the DB).
      const collapsedIds = new Set<string>();
      for (const p of props) { if (p.object_type_collapsed && p.object_type_id) collapsedIds.add(p.object_type_id); }
      setCollapsed(collapsedIds);
      onCountChange?.(props.length);
    } catch (err) {
      console.error('[PropertiesSection] Load error:', err);
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    if (!search.trim()) return properties;
    const q = search.toLowerCase();
    return properties.filter(p =>
      p.display_name.toLowerCase().includes(q) ||
      p.column_name.toLowerCase().includes(q) ||
      p.object_type_name.toLowerCase().includes(q) ||
      p.data_type.toLowerCase().includes(q)
    );
  }, [properties, search]);

  // Group by object type, preserving first-seen order (rows arrive sort_order-ordered)
  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, Group>();
    for (const p of filtered) {
      let g = map.get(p.object_type_id);
      if (!g) {
        g = {
          id: p.object_type_id,
          name: p.object_type_name || 'Untitled',
          color: p.object_type_color || '#2d72d2',
          icon: p.object_type_icon || 'cube',
          status: p.object_type_status || 'active',
          props: [],
        };
        map.set(p.object_type_id, g);
      }
      g.props.push(p);
    }
    // Primary key first, title second, rest keep sort_order (stable sort).
    const rank = (p: Property) => {
      if (p.role === 'primary' || p.role === 'both') return 0;
      if (p.role === 'title') return 1;
      return 2;
    };
    const result = Array.from(map.values());
    for (const g of result) g.props.sort((a, b) => rank(a) - rank(b));
    return result;
  }, [filtered]);

  const toggle = useCallback((id: string) => {
    setCollapsed(prev => {
      const next = new Set(prev);
      const willCollapse = !next.has(id);
      willCollapse ? next.add(id) : next.delete(id);
      // Persist the per-object-type collapse state (fire-and-forget).
      fetch('/api/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id, updates: { properties_collapsed: willCollapse } }),
      }).catch(() => {});
      return next;
    });
  }, [userId]);

  return (
    <div className={s.container}>
      {/* ── Toolbar ── */}
      <div className={s.toolbar}>
        <div className={s.toolbarLeft}>
          <input type="checkbox" className={s.checkAll} aria-label="Select all properties" />
          <span className={s.title}>Properties</span>
          <span className={s.count}>{filtered.length}</span>
        </div>
        <div className={s.toolbarRight}>
          <button
            className={`${s.iconBtn} ${showSearch ? s.iconBtnActive : ''}`}
            title="Search"
            onClick={() => { setShowSearch(v => !v); if (showSearch) setSearch(''); }}
          >
            {renderIconByName('search', 16, 'currentColor')}
          </button>
          <button className={s.iconBtn} title="Filter">
            {renderIconByName('filter', 16, 'currentColor')}
          </button>
        </div>
      </div>

      {/* ── Search bar ── */}
      {showSearch && (
        <div className={s.searchBar}>
          <span className={s.searchIcon}>{renderIconByName('search', 14, 'var(--ws-text-tertiary, #8b949e)')}</span>
          <input
            className={s.searchInput}
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Filter properties by name, column or object type…"
            autoFocus
          />
          {search && (
            <button className={s.searchClear} onClick={() => setSearch('')}>
              {renderIconByName('cross', 13, 'currentColor')}
            </button>
          )}
        </div>
      )}

      {/* ── Column header ── */}
      <div className={s.colHeader}>
        <span className={s.cCheck} />
        <span className={s.cName}>Name</span>
        <span className={s.cStatus}>Status</span>
        <span className={s.cVis}>Visibility</span>
        <span className={s.cBacking}>Backing column</span>
        <span className={s.cGear}>{renderIconByName('settings', 14, 'var(--ws-text-tertiary, #8b949e)')}</span>
      </div>

      {/* ── Body ── */}
      <div className={s.body}>
        {loading ? (
          <div className={s.loading}>
            <svg className={s.spinner} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
            </svg>
            <span>Loading properties…</span>
          </div>
        ) : groups.length === 0 ? (
          <div className={s.empty}>
            <span className={s.emptyIcon}>{renderIconByName('search', 56, 'var(--ws-text-quaternary, #c4ccd4)')}</span>
            <span className={s.emptyText}>
              {search ? `No properties match “${search}”` : 'Could not find any properties'}
            </span>
          </div>
        ) : (
          groups.map(g => {
            const isOpen = !collapsed.has(g.id);
            const otColor = resolveColor(g.color);
            const st = statusPill(g.status);
            return (
              <React.Fragment key={g.id}>
                {/* Group header */}
                <div
                  className={s.groupRow}
                  role="button"
                  tabIndex={0}
                  aria-expanded={isOpen}
                  onClick={() => toggle(g.id)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(g.id); } }}
                >
                  <span className={s.cCheck}>
                    <input type="checkbox" className={s.check} aria-label={`Select all ${g.name} properties`} onClick={e => e.stopPropagation()} />
                  </span>
                  <span className={s.groupMain}>
                    <span className={s.groupIcon} style={{ background: `${otColor}14`, border: `1px solid ${otColor}26` }}>
                      {renderIconByName(g.icon, 15, g.color)}
                    </span>
                    <span className={s.groupName}>{g.name}</span>
                    <ObjectTypeStatusIcon status={g.status} size={13} style={{ marginLeft: 2 }} />
                    <span className={s.groupCount}>({g.props.length})</span>
                  </span>
                  <span className={s.cGear}>
                    <svg className={`${s.chevron} ${isOpen ? s.chevronOpen : ''}`} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </span>
                </div>

                {/* Property rows */}
                {isOpen && g.props.map(p => {
                  const isPk = p.role === 'primary' || p.role === 'both';
                  const isTitle = p.role === 'title' || p.role === 'both';
                  return (
                    <div
                      key={p.id}
                      className={s.row}
                      role="button"
                      tabIndex={0}
                      title={`Open ${p.display_name} in ${g.name}`}
                      onClick={() => onOpenProperty?.(p.object_type_id, p.id)}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenProperty?.(p.object_type_id, p.id); } }}
                    >
                      <span className={s.cCheck}>
                        <input type="checkbox" className={s.check} aria-label={`Select ${p.display_name}`} onClick={e => e.stopPropagation()} />
                      </span>

                      <span className={`${s.cName} ${s.nameCell}`}>
                        <RoleTooltip label={formatTypeLabel(p.data_type)}>
                          <span className={s.typeIcon}>{renderDataTypeIcon(p.data_type, 14)}</span>
                        </RoleTooltip>
                        {p.shared_property_id && (
                          <RoleTooltip label="Shared property">
                            <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderIconByName('globe-network', 13, '#9179f2')}</span>
                          </RoleTooltip>
                        )}
                        <span className={s.nameText}>{p.display_name}</span>
                        {(isPk || isTitle) && (
                          <span className={s.roleBadges}>
                            {isPk && <PkBadge size={13} />}
                            {isTitle && <TitleBadge size={13} />}
                          </span>
                        )}
                      </span>

                      <span className={s.cStatus}>
                        <span className={s.pill} style={{ color: st.color, background: st.bg }}>{st.label}</span>
                      </span>

                      <span className={s.cVis}>
                        {p.enabled ? (
                          <span className={s.vis}>
                            {renderIconByName('eye-on', 13, 'var(--ws-text-secondary, #57606a)')}
                            Normal
                          </span>
                        ) : (
                          <span className={`${s.vis} ${s.visMuted}`}>
                            {renderIconByName('eye-off', 13, 'var(--ws-text-tertiary, #8b949e)')}
                            Hidden
                          </span>
                        )}
                      </span>

                      <span className={`${s.cBacking} ${s.backing}`}>{p.column_name}</span>

                      <span className={s.cGear}>
                        <span className={s.arrow} aria-hidden="true">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="5" y1="12" x2="19" y2="12" />
                            <polyline points="12 5 19 12 12 19" />
                          </svg>
                        </span>
                      </span>
                    </div>
                  );
                })}
              </React.Fragment>
            );
          })
        )}
      </div>
    </div>
  );
}
