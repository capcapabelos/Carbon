// components/dashboard/map/activity/ActivityFeed.tsx
// Live activity feed — real-time system events
// Shows: entity discoveries, patterns, proposals, sync status
// v1.0 — Step 5

'use client';

import React, { useRef, useMemo, useEffect, useState, useCallback } from 'react';
import styles from './Activity.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface ActivityItem {
  id: string;
  type: 'entity_created' | 'entity_updated' | 'pattern_detected' | 'action_proposed' | 'ontology_proposal' | 'system';
  title: string;
  detail?: string;
  entityId?: string;
  typeColor: string;
  priority: number;      // 1 = critical, 2 = high, 3 = normal, 4 = low
  timestamp: number;     // epoch ms
  icon: string;
}

interface ActivityFeedProps {
  objects: Array<{
    id: string;
    type_id: string;
    name: string;
    confidence: number;
    source_count: number;
    created_at: string;
    updated_at: string;
  }>;
  patterns: Array<{
    id: string;
    pattern_type: string;
    title: string;
    description: string;
    confidence: number;
    priority: number;
    status: string;
    created_at: string;
  }>;
  actions: Array<{
    id: string;
    action: string;
    rationale: string;
    execution_type: string;
    priority: string;
    impact: string;
    status: string;
    created_at: string;
  }>;
  proposals: Array<{
    id: string;
    proposal_type: string;
    target_type_id: string;
    confidence: number;
    impact: string;
    created_at: string;
  }>;
  typeColorFn: (typeId: string) => string;
  typeNameFn: (typeId: string) => string;
  selectedObjectId: string | null;
  onSelectObject: (id: string) => void;
  darkMode: boolean;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const PRIORITY_LABELS: Record<number, string> = {
  1: 'CRITICAL',
  2: 'HIGH',
  3: 'NORMAL',
  4: 'LOW',
};

const PRIORITY_COLORS: Record<number, string> = {
  1: '#ef5350',
  2: '#FFA726',
  3: '#4FC3F7',
  4: '#555968',
};

// ============================================================================
// HELPERS
// ============================================================================

function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function groupByTime(items: ActivityItem[]): Array<{ label: string; items: ActivityItem[] }> {
  const now = Date.now();
  const groups: Map<string, ActivityItem[]> = new Map();

  for (const item of items) {
    const diff = now - item.timestamp;
    let label: string;

    if (diff < 3600000) label = 'Last Hour';
    else if (diff < 86400000) label = 'Today';
    else if (diff < 172800000) label = 'Yesterday';
    else label = 'Earlier';

    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(item);
  }

  // Preserve order
  const ordered = ['Last Hour', 'Today', 'Yesterday', 'Earlier'];
  return ordered
    .filter(l => groups.has(l))
    .map(l => ({ label: l, items: groups.get(l)! }));
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function ActivityFeed({
  objects,
  patterns,
  actions,
  proposals,
  typeColorFn,
  typeNameFn,
  selectedObjectId,
  onSelectObject,
  darkMode,
}: ActivityFeedProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [filter, setFilter] = useState<string>('all');

  // ── Build activity items ──
  const allItems = useMemo<ActivityItem[]>(() => {
    const items: ActivityItem[] = [];

    for (const obj of objects) {
      items.push({
        id: `ec_${obj.id}`,
        type: 'entity_created',
        title: `Entity discovered: ${obj.name}`,
        detail: `${typeNameFn(obj.type_id)} · ${Math.round(obj.confidence * 100)}% confidence · ${obj.source_count} sources`,
        entityId: obj.id,
        typeColor: typeColorFn(obj.type_id),
        priority: 3,
        timestamp: new Date(obj.created_at).getTime(),
        icon: '◆',
      });

      if (obj.updated_at !== obj.created_at) {
        items.push({
          id: `eu_${obj.id}`,
          type: 'entity_updated',
          title: `Entity updated: ${obj.name}`,
          detail: typeNameFn(obj.type_id),
          entityId: obj.id,
          typeColor: typeColorFn(obj.type_id),
          priority: 4,
          timestamp: new Date(obj.updated_at).getTime(),
          icon: '↻',
        });
      }
    }

    for (const p of patterns) {
      items.push({
        id: `pd_${p.id}`,
        type: 'pattern_detected',
        title: `Pattern: ${p.title}`,
        detail: p.description,
        typeColor: '#AB47BC',
        priority: p.priority,
        timestamp: new Date(p.created_at).getTime(),
        icon: '◈',
      });
    }

    for (const a of actions) {
      const pri = a.priority === 'critical' ? 1 : a.priority === 'high' ? 2 : 3;
      items.push({
        id: `ap_${a.id}`,
        type: 'action_proposed',
        title: `Action: ${a.action}`,
        detail: a.rationale,
        typeColor: '#FFA726',
        priority: pri,
        timestamp: new Date(a.created_at).getTime(),
        icon: '⚡',
      });
    }

    for (const p of proposals) {
      items.push({
        id: `op_${p.id}`,
        type: 'ontology_proposal',
        title: `Ontology: ${p.proposal_type.replace(/_/g, ' ')}`,
        detail: `${p.target_type_id} · ${p.impact} impact · ${Math.round(p.confidence * 100)}%`,
        typeColor: '#EC407A',
        priority: 2,
        timestamp: new Date(p.created_at).getTime(),
        icon: '◎',
      });
    }

    // Sort: newest first
    items.sort((a, b) => b.timestamp - a.timestamp);
    return items;
  }, [objects, patterns, actions, proposals, typeColorFn, typeNameFn]);

  // ── Filter ──
  const filteredItems = useMemo(() => {
    if (filter === 'all') return allItems;
    if (filter === 'critical') return allItems.filter(i => i.priority <= 2);
    return allItems.filter(i => i.type === filter);
  }, [allItems, filter]);

  const groups = useMemo(() => groupByTime(filteredItems), [filteredItems]);

  // ── Auto-scroll to top on new items ──
  const prevCountRef = useRef(allItems.length);
  useEffect(() => {
    if (autoScroll && scrollRef.current && allItems.length > prevCountRef.current) {
      scrollRef.current.scrollTop = 0;
    }
    prevCountRef.current = allItems.length;
  }, [allItems.length, autoScroll]);

  // ── Detect manual scroll ──
  const handleScroll = useCallback(() => {
    if (!scrollRef.current) return;
    setAutoScroll(scrollRef.current.scrollTop < 20);
  }, []);

  const filterOptions = [
    { key: 'all', label: 'All', count: allItems.length },
    { key: 'critical', label: 'Priority', count: allItems.filter(i => i.priority <= 2).length },
    { key: 'entity_created', label: 'Entities', count: allItems.filter(i => i.type === 'entity_created').length },
    { key: 'pattern_detected', label: 'Patterns', count: allItems.filter(i => i.type === 'pattern_detected').length },
    { key: 'action_proposed', label: 'Actions', count: allItems.filter(i => i.type === 'action_proposed').length },
  ];

  return (
    <div className={styles.feed} data-theme={darkMode ? 'dark' : 'light'}>
      {/* Filter bar */}
      <div className={styles.filterBar}>
        {filterOptions.map(f => (
          <button
            key={f.key}
            className={`${styles.filterBtn} ${filter === f.key ? styles.filterActive : ''}`}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
            {f.count > 0 && <span className={styles.filterCount}>{f.count}</span>}
          </button>
        ))}

        {!autoScroll && (
          <button
            className={styles.scrollTopBtn}
            onClick={() => {
              scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
              setAutoScroll(true);
            }}
          >
            ↑ New
          </button>
        )}
      </div>

      {/* Scrollable list */}
      <div
        ref={scrollRef}
        className={styles.scrollList}
        onScroll={handleScroll}
      >
        {groups.map(group => (
          <div key={group.label} className={styles.group}>
            <div className={styles.groupLabel}>{group.label}</div>
            {group.items.map(item => (
              <div
                key={item.id}
                className={`${styles.item} ${item.entityId === selectedObjectId ? styles.itemSelected : ''}`}
                onClick={() => item.entityId && onSelectObject(item.entityId)}
                style={{ cursor: item.entityId ? 'pointer' : 'default' }}
              >
                {/* Priority indicator */}
                <div
                  className={styles.priStrip}
                  style={{ background: PRIORITY_COLORS[item.priority] || '#555968' }}
                />

                {/* Icon */}
                <div
                  className={styles.itemIcon}
                  style={{ color: item.typeColor }}
                >
                  {item.icon}
                </div>

                {/* Content */}
                <div className={styles.itemContent}>
                  <div className={styles.itemTitle}>{item.title}</div>
                  {item.detail && <div className={styles.itemDetail}>{item.detail}</div>}
                </div>

                {/* Time */}
                <div className={styles.itemTime}>
                  {relativeTime(item.timestamp)}
                </div>

                {/* Priority badge for critical */}
                {item.priority <= 2 && (
                  <span
                    className={styles.priBadge}
                    style={{ color: PRIORITY_COLORS[item.priority] }}
                  >
                    {PRIORITY_LABELS[item.priority]}
                  </span>
                )}
              </div>
            ))}
          </div>
        ))}

        {filteredItems.length === 0 && (
          <div className={styles.emptyState}>
            {filter === 'all'
              ? 'No activity yet — events will appear as data is processed'
              : `No ${filter.replace('_', ' ')} events`
            }
          </div>
        )}
      </div>
    </div>
  );
}