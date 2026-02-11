// components/dashboard/map/timeline/TimelineTray.tsx
// Temporal event timeline — horizontal scrollable visualization
// Shows entity creation, updates, pattern detections over time
// v1.0 — Step 5

'use client';

import React, { useRef, useState, useMemo, useCallback, useEffect } from 'react';
import styles from './Timeline.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface TimelineEvent {
  id: string;
  entityId: string;
  entityName: string;
  typeId: string;
  typeName: string;
  typeColor: string;
  typeIcon: string;
  timestamp: string;         // ISO date
  eventType: 'created' | 'updated' | 'pattern' | 'action' | 'proposal';
  label: string;
  detail?: string;
}

interface TimelineTrayProps {
  objects: Array<{
    id: string;
    type_id: string;
    name: string;
    confidence: number;
    created_at: string;
    updated_at: string;
    properties: Record<string, any>;
    tags: Array<{ tag: string; category: string }>;
  }>;
  patterns: Array<{
    id: string;
    pattern_type: string;
    title: string;
    confidence: number;
    priority: number;
    created_at: string;
  }>;
  actions: Array<{
    id: string;
    action: string;
    execution_type: string;
    priority: string;
    created_at: string;
  }>;
  typeColorFn: (typeId: string) => string;
  typeIconFn: (typeId: string) => string;
  typeNameFn: (typeId: string) => string;
  selectedObjectId: string | null;
  onSelectObject: (id: string) => void;
  darkMode: boolean;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const HOUR_WIDTH = 120;           // px per hour at 1x zoom
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 10;
const EVENT_HEIGHT = 10;
const LANE_HEIGHT = 28;
const DENSITY_HEIGHT = 24;
const HEADER_HEIGHT = 20;

// ============================================================================
// HELPERS
// ============================================================================

function parseTs(iso: string): number {
  return new Date(iso).getTime();
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatDateFull(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) +
    ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const EVENT_TYPE_COLORS: Record<string, string> = {
  created: '#66BB6A',
  updated: '#4FC3F7',
  pattern: '#AB47BC',
  action: '#FFA726',
  proposal: '#EC407A',
};

const EVENT_TYPE_ICONS: Record<string, string> = {
  created: '+',
  updated: '↻',
  pattern: '◈',
  action: '⚡',
  proposal: '◎',
};

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function TimelineTray({
  objects,
  patterns,
  actions,
  typeColorFn,
  typeIconFn,
  typeNameFn,
  selectedObjectId,
  onSelectObject,
  darkMode,
}: TimelineTrayProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [hoveredEvent, setHoveredEvent] = useState<TimelineEvent | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragStart = useRef({ x: 0, scrollLeft: 0 });

  // ── Build timeline events from all data sources ──
  const events = useMemo<TimelineEvent[]>(() => {
    const evts: TimelineEvent[] = [];

    for (const obj of objects) {
      // Created event
      if (obj.created_at) {
        evts.push({
          id: `c_${obj.id}`,
          entityId: obj.id,
          entityName: obj.name,
          typeId: obj.type_id,
          typeName: typeNameFn(obj.type_id),
          typeColor: typeColorFn(obj.type_id),
          typeIcon: typeIconFn(obj.type_id),
          timestamp: obj.created_at,
          eventType: 'created',
          label: `${obj.name} discovered`,
          detail: `Confidence: ${Math.round(obj.confidence * 100)}%`,
        });
      }

      // Updated event (only if different from created)
      if (obj.updated_at && obj.updated_at !== obj.created_at) {
        evts.push({
          id: `u_${obj.id}`,
          entityId: obj.id,
          entityName: obj.name,
          typeId: obj.type_id,
          typeName: typeNameFn(obj.type_id),
          typeColor: typeColorFn(obj.type_id),
          typeIcon: typeIconFn(obj.type_id),
          timestamp: obj.updated_at,
          eventType: 'updated',
          label: `${obj.name} updated`,
        });
      }
    }

    for (const p of patterns) {
      evts.push({
        id: `p_${p.id}`,
        entityId: p.id,
        entityName: p.title,
        typeId: 'pattern',
        typeName: p.pattern_type.replace('inference:', ''),
        typeColor: '#AB47BC',
        typeIcon: '◈',
        timestamp: p.created_at,
        eventType: 'pattern',
        label: p.title,
        detail: `Priority: ${p.priority} · ${Math.round(p.confidence * 100)}%`,
      });
    }

    for (const a of actions) {
      evts.push({
        id: `a_${a.id}`,
        entityId: a.id,
        entityName: a.action,
        typeId: 'action',
        typeName: a.execution_type,
        typeColor: '#FFA726',
        typeIcon: '⚡',
        timestamp: a.created_at,
        eventType: 'action',
        label: a.action,
        detail: `Priority: ${a.priority}`,
      });
    }

    // Sort chronologically
    evts.sort((a, b) => parseTs(a.timestamp) - parseTs(b.timestamp));
    return evts;
  }, [objects, patterns, actions, typeColorFn, typeIconFn, typeNameFn]);

  // ── Time range ──
  const timeRange = useMemo(() => {
    if (events.length === 0) {
      const now = Date.now();
      return { min: now - 86400000, max: now, span: 86400000 };
    }
    const times = events.map(e => parseTs(e.timestamp));
    const min = Math.min(...times);
    const max = Math.max(...times);
    const span = Math.max(max - min, 3600000); // minimum 1 hour
    const padding = span * 0.05;
    return { min: min - padding, max: max + padding, span: span + padding * 2 };
  }, [events]);

  // ── Compute layout ──
  const totalWidth = useMemo(
    () => Math.max(600, (timeRange.span / 3600000) * HOUR_WIDTH * zoom),
    [timeRange, zoom]
  );

  // ── Density histogram (top bar showing activity density) ──
  const densityBars = useMemo(() => {
    const bucketCount = Math.max(20, Math.floor(totalWidth / 30));
    const buckets = new Array(bucketCount).fill(0);
    const bucketSpan = timeRange.span / bucketCount;

    for (const evt of events) {
      const t = parseTs(evt.timestamp);
      const idx = Math.min(bucketCount - 1, Math.floor((t - timeRange.min) / bucketSpan));
      buckets[idx]++;
    }

    const maxCount = Math.max(1, ...buckets);
    return buckets.map((count, i) => ({
      x: (i / bucketCount) * totalWidth,
      width: totalWidth / bucketCount - 1,
      height: (count / maxCount) * DENSITY_HEIGHT,
      count,
    }));
  }, [events, timeRange, totalWidth]);

  // ── Assign lanes to avoid overlaps ──
  const laneAssignments = useMemo(() => {
    const lanes: Map<string, number> = new Map();
    const laneEnds: number[] = [];

    for (const evt of events) {
      const x = ((parseTs(evt.timestamp) - timeRange.min) / timeRange.span) * totalWidth;
      const minEnd = x + 100; // minimum spacing

      let lane = 0;
      while (lane < laneEnds.length && laneEnds[lane] > x - 8) {
        lane++;
      }
      laneEnds[lane] = minEnd;
      lanes.set(evt.id, lane);
    }

    return { lanes, laneCount: Math.max(1, laneEnds.length) };
  }, [events, timeRange, totalWidth]);

  // ── Time grid lines ──
  const gridLines = useMemo(() => {
    const lines: Array<{ x: number; label: string; isMajor: boolean }> = [];
    const hoursSpan = timeRange.span / 3600000;
    let interval: number;

    if (hoursSpan * zoom > 200) interval = 24;
    else if (hoursSpan * zoom > 48) interval = 6;
    else if (hoursSpan * zoom > 12) interval = 1;
    else interval = 0.25;

    const startHour = Math.floor(timeRange.min / (interval * 3600000)) * interval * 3600000;

    for (let t = startHour; t <= timeRange.max; t += interval * 3600000) {
      if (t < timeRange.min) continue;
      const x = ((t - timeRange.min) / timeRange.span) * totalWidth;
      const d = new Date(t);
      const isMajor = d.getHours() === 0 || interval >= 24;
      const label = isMajor ? formatDate(t) : formatTime(t);
      lines.push({ x, label, isMajor });
    }

    return lines;
  }, [timeRange, totalWidth, zoom]);

  // ── Handlers ──
  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY > 0 ? 0.9 : 1.1;
      setZoom(z => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z * delta)));
    }
  }, []);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setIsDragging(true);
    dragStart.current = { x: e.clientX, scrollLeft: scrollRef.current?.scrollLeft || 0 };
  }, []);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isDragging || !scrollRef.current) return;
    const dx = e.clientX - dragStart.current.x;
    scrollRef.current.scrollLeft = dragStart.current.scrollLeft - dx;
  }, [isDragging]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
  }, []);

  const handleEventClick = useCallback((evt: TimelineEvent) => {
    if (evt.eventType === 'created' || evt.eventType === 'updated') {
      onSelectObject(evt.entityId);
    }
  }, [onSelectObject]);

  // Auto-scroll to end (most recent) on mount
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
    }
  }, [events.length]);

  const contentHeight = HEADER_HEIGHT + DENSITY_HEIGHT + laneAssignments.laneCount * LANE_HEIGHT + 8;

  return (
    <div className={styles.timeline} data-theme={darkMode ? 'dark' : 'light'}>
      {/* Zoom indicator */}
      <div className={styles.zoomInfo}>
        <span className={styles.zoomLabel}>{events.length} events</span>
        <span className={styles.zoomSep}>·</span>
        <span className={styles.zoomVal}>{zoom.toFixed(1)}×</span>
        <span className={styles.zoomHint}>⌘+scroll to zoom</span>
      </div>

      {/* Scrollable area */}
      <div
        ref={scrollRef}
        className={styles.scrollArea}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        style={{ cursor: isDragging ? 'grabbing' : 'grab' }}
      >
        <div className={styles.canvas} style={{ width: totalWidth, minHeight: contentHeight }}>

          {/* Grid lines */}
          {gridLines.map((line, i) => (
            <div
              key={i}
              className={`${styles.gridLine} ${line.isMajor ? styles.gridMajor : ''}`}
              style={{ left: line.x }}
            >
              <span className={styles.gridLabel}>{line.label}</span>
            </div>
          ))}

          {/* Density histogram */}
          <div className={styles.densityRow} style={{ height: DENSITY_HEIGHT }}>
            {densityBars.map((bar, i) => (
              <div
                key={i}
                className={styles.densityBar}
                style={{
                  left: bar.x,
                  width: bar.width,
                  height: bar.height,
                  bottom: 0,
                }}
                title={`${bar.count} events`}
              />
            ))}
          </div>

          {/* Event markers */}
          <div className={styles.eventArea} style={{ top: HEADER_HEIGHT + DENSITY_HEIGHT }}>
            {events.map(evt => {
              const x = ((parseTs(evt.timestamp) - timeRange.min) / timeRange.span) * totalWidth;
              const lane = laneAssignments.lanes.get(evt.id) || 0;
              const y = lane * LANE_HEIGHT;
              const isSelected = evt.entityId === selectedObjectId;
              const isHovered = hoveredEvent?.id === evt.id;

              return (
                <div
                  key={evt.id}
                  className={`${styles.event} ${isSelected ? styles.eventSelected : ''}`}
                  style={{ left: x, top: y }}
                  onClick={() => handleEventClick(evt)}
                  onMouseEnter={() => setHoveredEvent(evt)}
                  onMouseLeave={() => setHoveredEvent(null)}
                >
                  {/* Dot */}
                  <div
                    className={styles.eventDot}
                    style={{
                      background: evt.typeColor,
                      boxShadow: isSelected || isHovered
                        ? `0 0 8px ${evt.typeColor}80`
                        : 'none',
                    }}
                  >
                    <span className={styles.eventDotIcon}>
                      {EVENT_TYPE_ICONS[evt.eventType]}
                    </span>
                  </div>

                  {/* Label */}
                  <div className={styles.eventLabel}>
                    <span className={styles.eventName}>{evt.entityName}</span>
                    <span className={styles.eventTime}>{formatTime(parseTs(evt.timestamp))}</span>
                  </div>

                  {/* Hover tooltip */}
                  {isHovered && (
                    <div className={styles.eventTooltip}>
                      <div className={styles.etHeader}>
                        <span className={styles.etIcon} style={{ background: evt.typeColor }}>
                          {evt.typeIcon}
                        </span>
                        <div>
                          <div className={styles.etName}>{evt.label}</div>
                          <div className={styles.etType}>{evt.typeName} · {evt.eventType}</div>
                        </div>
                      </div>
                      <div className={styles.etTime}>{formatDateFull(parseTs(evt.timestamp))}</div>
                      {evt.detail && <div className={styles.etDetail}>{evt.detail}</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* "Now" marker */}
          {(() => {
            const now = Date.now();
            if (now >= timeRange.min && now <= timeRange.max) {
              const x = ((now - timeRange.min) / timeRange.span) * totalWidth;
              return (
                <div className={styles.nowLine} style={{ left: x }}>
                  <span className={styles.nowLabel}>NOW</span>
                </div>
              );
            }
            return null;
          })()}
        </div>
      </div>

      {/* Empty state */}
      {events.length === 0 && (
        <div className={styles.emptyState}>
          No temporal events yet — entity discovery events will appear here
        </div>
      )}
    </div>
  );
}