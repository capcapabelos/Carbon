// components/workspace/tabs/context/GraphView.tsx
// ═══════════════════════════════════════════════════════════════════
// GRAPH VIEW — The Digital Twin Navigator
//
// Visualizes the user's data nodes as an interactive force-directed
// graph. Each node is a selectable fragment of the digital twin.
// The user can:
//   - Navigate the graph (pan, zoom, click)
//   - Select data nodes to add to their canvas context
//   - Filter by scope, category, tags
//   - See relationships between data nodes
//   - Preview node synthesis on hover/click
//   - (Future) Create, modify, merge data nodes
//
// Design direction: DARK OBSERVATORY — like looking at a neural
// network from inside a control room. Subtle glow effects, minimal
// chrome, data-dense but spatially generous.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import {
  Search,
  Filter,
  X,
  ChevronRight,
  Maximize2,
  Minimize2,
  RefreshCw,
  Loader2,
  Layers,
  Share2,
  Zap,
  AlertTriangle,
  TrendingUp,
  GitBranch,
  Box,
  Hexagon,
  Target,
  Eye,
  Plus,
  Check,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import styles from './GraphView.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface DataNodeDisplay {
  id: string;
  stable_id: string;
  label: string;
  description: string;
  scope: 'atomic' | 'focused' | 'composite' | 'constellation';
  category: string;
  synthesis: string;
  composition: any;
  insights: any[];
  suggested_actions: any[];
  key_metrics: Record<string, any>;
  member_count: number;
  type_count: number;
  coherence: number;
  context_density: number;
  weight: number;
  tags: string[];
  source: 'ai' | 'user' | 'hybrid';
  pinned: boolean;
  status: string;
}

export interface DataNodeEdgeDisplay {
  id: string;
  source_stable_id: string;
  target_stable_id: string;
  relationship: string;
  weight: number;
  description: string;
}

interface GraphViewProps {
  userId: string;
  darkMode?: boolean;
  selectedNodeIds?: string[];           // currently selected for canvas
  onSelectNodes?: (stableIds: string[]) => void;
  onClose?: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const SCOPE_CONFIG: Record<string, { color: string; size: number; label: string }> = {
  atomic:        { color: '#60a5fa', size: 8,  label: 'Atomic' },
  focused:       { color: '#a78bfa', size: 14, label: 'Focused' },
  composite:     { color: '#f59e0b', size: 20, label: 'Composite' },
  constellation: { color: '#ef4444', size: 28, label: 'Constellation' },
};

const CATEGORY_ICONS: Record<string, React.ReactNode> = {
  type:         <Box size={10} />,
  segment:      <Layers size={10} />,
  cluster:      <Hexagon size={10} />,
  relationship: <Share2 size={10} />,
  process:      <GitBranch size={10} />,
  pattern:      <Target size={10} />,
  risk:         <AlertTriangle size={10} />,
  opportunity:  <TrendingUp size={10} />,
  anomaly:      <Zap size={10} />,
  cross_domain: <Share2 size={10} />,
};

const RELATIONSHIP_COLORS: Record<string, string> = {
  contains:     'rgba(96, 165, 250, 0.4)',
  overlaps:     'rgba(167, 139, 250, 0.35)',
  complements:  'rgba(52, 211, 153, 0.35)',
  depends_on:   'rgba(245, 158, 11, 0.4)',
  feeds:        'rgba(239, 68, 68, 0.35)',
  contrasts:    'rgba(236, 72, 153, 0.3)',
  derived_from: 'rgba(148, 163, 184, 0.3)',
};

// ============================================================================
// FORCE SIMULATION (lightweight, no D3 dependency)
// ============================================================================

interface SimNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  data: DataNodeDisplay;
  fx?: number | null; // fixed position (when dragging)
  fy?: number | null;
}

interface SimEdge {
  source: string;
  target: string;
  data: DataNodeEdgeDisplay;
}

function runForceSimulation(
  nodes: SimNode[],
  edges: SimEdge[],
  width: number,
  height: number,
  iterations: number = 120,
): SimNode[] {
  const alpha = 0.3;
  const repulsion = 800;
  const springLength = 140;
  const springStrength = 0.06;
  const centerStrength = 0.01;
  const damping = 0.85;

  const cx = width / 2;
  const cy = height / 2;

  // Build adjacency for quick lookup
  const edgeMap = new Map<string, string[]>();
  for (const e of edges) {
    if (!edgeMap.has(e.source)) edgeMap.set(e.source, []);
    if (!edgeMap.has(e.target)) edgeMap.set(e.target, []);
    edgeMap.get(e.source)!.push(e.target);
    edgeMap.get(e.target)!.push(e.source);
  }

  const nodeMap = new Map(nodes.map(n => [n.id, n]));

  for (let iter = 0; iter < iterations; iter++) {
    const decay = 1 - (iter / iterations) * 0.7;

    // Repulsion (all pairs)
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (repulsion * decay) / (dist * dist);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }

    // Spring attraction (edges)
    for (const edge of edges) {
      const a = nodeMap.get(edge.source);
      const b = nodeMap.get(edge.target);
      if (!a || !b) continue;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const displacement = dist - springLength;
      const force = displacement * springStrength * decay;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Center gravity
    for (const n of nodes) {
      n.vx += (cx - n.x) * centerStrength * decay;
      n.vy += (cy - n.y) * centerStrength * decay;
    }

    // Apply velocity
    for (const n of nodes) {
      if (n.fx != null) { n.x = n.fx; n.vx = 0; }
      else { n.vx *= damping; n.x += n.vx * alpha; }
      if (n.fy != null) { n.y = n.fy; n.vy = 0; }
      else { n.vy *= damping; n.y += n.vy * alpha; }
      // Bounds
      n.x = Math.max(n.radius + 20, Math.min(width - n.radius - 20, n.x));
      n.y = Math.max(n.radius + 20, Math.min(height - n.radius - 20, n.y));
    }
  }

  return nodes;
}

// ============================================================================
// GRAPH VIEW COMPONENT
// ============================================================================

export default function GraphView({
  userId,
  darkMode = true,
  selectedNodeIds = [],
  onSelectNodes,
  onClose,
  isFullscreen = false,
  onToggleFullscreen,
}: GraphViewProps) {
  // ── State ──
  const [dataNodes, setDataNodes] = useState<DataNodeDisplay[]>([]);
  const [edges, setEdges] = useState<DataNodeEdgeDisplay[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // ── Filters ──
  const [searchQuery, setSearchQuery] = useState('');
  const [filterScope, setFilterScope] = useState<string | null>(null);
  const [filterCategory, setFilterCategory] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);

  // ── Interaction ──
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [localSelected, setLocalSelected] = useState<Set<string>>(new Set(selectedNodeIds));
  const [isDragging, setIsDragging] = useState(false);
  const [dragNodeId, setDragNodeId] = useState<string | null>(null);

  // ── Canvas ──
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 900, height: 600 });
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [simNodes, setSimNodes] = useState<SimNode[]>([]);
  const [simEdges, setSimEdges] = useState<SimEdge[]>([]);
  const animFrameRef = useRef<number>(0);
  const isPanningRef = useRef(false);
  const panStartRef = useRef({ x: 0, y: 0, tx: 0, ty: 0 });

  // ── Sync external selection ──
  useEffect(() => {
    setLocalSelected(new Set(selectedNodeIds));
  }, [selectedNodeIds]);

  // ── Resize observer ──
  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) {
        setDimensions({ width: Math.floor(width), height: Math.floor(height) });
      }
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  // ============================================================================
  // FETCH DATA
  // ============================================================================

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      // Fetch data nodes
      const params = new URLSearchParams({ userId, status: 'active', limit: '200' });
      if (filterScope) params.set('scope', filterScope);
      if (filterCategory) params.set('category', filterCategory);
      if (searchQuery) params.set('search', searchQuery);

      const res = await fetch(`/api/model/node/data-nodes?${params}`);
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Failed to fetch');

      setDataNodes(result.dataNodes || []);

      // Fetch edges — we'll get them from each node's related
      // For now, a simplified approach: fetch all edges via a stats-like call
      // In production, you'd have a dedicated edge endpoint
      // For now, we'll build edges from the data we have
      // TODO: Add dedicated /api/model/node/data-nodes/edges endpoint

      setEdges([]); // Edges will be fetched separately or computed

    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  }, [userId, filterScope, filterCategory, searchQuery]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // ============================================================================
  // BUILD SIMULATION
  // ============================================================================

  useEffect(() => {
    if (dataNodes.length === 0) return;

    const { width, height } = dimensions;

    // Create simulation nodes
    const sNodes: SimNode[] = dataNodes.map((dn, i) => {
      const scopeCfg = SCOPE_CONFIG[dn.scope] || SCOPE_CONFIG.focused;
      const angle = (2 * Math.PI * i) / dataNodes.length;
      const spread = Math.min(width, height) * 0.35;
      return {
        id: dn.stable_id,
        x: width / 2 + Math.cos(angle) * spread * (0.5 + Math.random() * 0.5),
        y: height / 2 + Math.sin(angle) * spread * (0.5 + Math.random() * 0.5),
        vx: 0,
        vy: 0,
        radius: scopeCfg.size,
        data: dn,
      };
    });

    // Create simulation edges
    const sEdges: SimEdge[] = edges.map(e => ({
      source: e.source_stable_id,
      target: e.target_stable_id,
      data: e,
    }));

    // Run simulation
    const settled = runForceSimulation(sNodes, sEdges, width, height, 150);
    setSimNodes(settled);
    setSimEdges(sEdges);

  }, [dataNodes, edges, dimensions]);

  // ============================================================================
  // CANVAS RENDERING
  // ============================================================================

  const render = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const { width, height } = dimensions;

    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Clear
    ctx.fillStyle = darkMode ? '#0a0a0f' : '#fafafa';
    ctx.fillRect(0, 0, width, height);

    // Apply transform
    ctx.save();
    ctx.translate(transform.x, transform.y);
    ctx.scale(transform.scale, transform.scale);

    // ── Background grid (subtle) ──
    ctx.strokeStyle = darkMode ? 'rgba(255,255,255,0.015)' : 'rgba(0,0,0,0.03)';
    ctx.lineWidth = 0.5;
    const gridSize = 40;
    const startX = -transform.x / transform.scale;
    const startY = -transform.y / transform.scale;
    const endX = startX + width / transform.scale;
    const endY = startY + height / transform.scale;

    for (let x = Math.floor(startX / gridSize) * gridSize; x < endX; x += gridSize) {
      ctx.beginPath();
      ctx.moveTo(x, startY);
      ctx.lineTo(x, endY);
      ctx.stroke();
    }
    for (let y = Math.floor(startY / gridSize) * gridSize; y < endY; y += gridSize) {
      ctx.beginPath();
      ctx.moveTo(startX, y);
      ctx.lineTo(endX, y);
      ctx.stroke();
    }

    // ── Draw edges ──
    const nodeMap = new Map(simNodes.map(n => [n.id, n]));
    for (const edge of simEdges) {
      const src = nodeMap.get(edge.source);
      const tgt = nodeMap.get(edge.target);
      if (!src || !tgt) continue;

      const isHighlighted = hoveredNodeId === edge.source || hoveredNodeId === edge.target
        || focusedNodeId === edge.source || focusedNodeId === edge.target;

      const color = RELATIONSHIP_COLORS[edge.data.relationship] || 'rgba(148, 163, 184, 0.2)';
      ctx.strokeStyle = isHighlighted ? color.replace(/[\d.]+\)$/, '0.8)') : color;
      ctx.lineWidth = isHighlighted ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(src.x, src.y);

      // Subtle curve
      const mx = (src.x + tgt.x) / 2;
      const my = (src.y + tgt.y) / 2;
      const dx = tgt.x - src.x;
      const dy = tgt.y - src.y;
      const cx = mx - dy * 0.1;
      const cy = my + dx * 0.1;
      ctx.quadraticCurveTo(cx, cy, tgt.x, tgt.y);
      ctx.stroke();
    }

    // ── Draw nodes ──
    for (const node of simNodes) {
      const scopeCfg = SCOPE_CONFIG[node.data.scope] || SCOPE_CONFIG.focused;
      const isHovered = hoveredNodeId === node.id;
      const isFocused = focusedNodeId === node.id;
      const isSelected = localSelected.has(node.id);
      const isConnected = hoveredNodeId
        ? simEdges.some(e =>
            (e.source === hoveredNodeId && e.target === node.id) ||
            (e.target === hoveredNodeId && e.source === node.id)
          )
        : false;

      const dimmed = hoveredNodeId && !isHovered && !isConnected && !isFocused;
      const r = node.radius + (isHovered ? 3 : 0) + (isFocused ? 4 : 0);

      // Glow
      if (isHovered || isFocused || isSelected) {
        const gradient = ctx.createRadialGradient(node.x, node.y, r * 0.5, node.x, node.y, r * 3);
        gradient.addColorStop(0, scopeCfg.color.replace(')', ', 0.15)').replace('rgb', 'rgba'));
        gradient.addColorStop(1, 'transparent');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r * 3, 0, Math.PI * 2);
        ctx.fill();
      }

      // Node circle
      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, Math.PI * 2);

      // Fill
      const alpha = dimmed ? 0.2 : (isHovered || isFocused ? 1 : 0.7);
      ctx.fillStyle = scopeCfg.color.replace(')', `, ${alpha})`).replace('rgb', 'rgba');
      if (scopeCfg.color.startsWith('#')) {
        const hex = scopeCfg.color;
        const rr = parseInt(hex.slice(1, 3), 16);
        const gg = parseInt(hex.slice(3, 5), 16);
        const bb = parseInt(hex.slice(5, 7), 16);
        ctx.fillStyle = `rgba(${rr}, ${gg}, ${bb}, ${alpha})`;
      }
      ctx.fill();

      // Border
      if (isSelected) {
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      } else if (isHovered || isFocused) {
        ctx.strokeStyle = 'rgba(255,255,255,0.6)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Label (only for larger nodes or hovered)
      if (r >= 12 || isHovered || isFocused || isSelected) {
        ctx.font = `${isHovered || isFocused ? '600' : '500'} ${Math.max(9, r * 0.65)}px "SF Pro Display", -apple-system, system-ui, sans-serif`;
        ctx.fillStyle = dimmed
          ? 'rgba(255,255,255,0.15)'
          : (isHovered || isFocused
            ? 'rgba(255,255,255,0.95)'
            : 'rgba(255,255,255,0.6)');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';

        const labelY = node.y + r + 6;
        const label = node.data.label.length > 24
          ? node.data.label.slice(0, 22) + '…'
          : node.data.label;
        ctx.fillText(label, node.x, labelY);

        // Scope badge
        if (isHovered || isFocused) {
          const badge = `${scopeCfg.label} · ${node.data.category}`;
          ctx.font = '400 8px "SF Pro Text", -apple-system, system-ui, sans-serif';
          ctx.fillStyle = 'rgba(255,255,255,0.35)';
          ctx.fillText(badge, node.x, labelY + 14);
        }
      }

      // Pin indicator
      if (node.data.pinned) {
        ctx.font = '8px sans-serif';
        ctx.fillStyle = '#f59e0b';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('📌', node.x, node.y - r - 2);
      }
    }

    ctx.restore();

    // ── Stats overlay (bottom-left) ──
    ctx.font = '500 10px "SF Mono", "Fira Code", monospace';
    ctx.fillStyle = darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(
      `${simNodes.length} nodes · ${simEdges.length} edges · ${localSelected.size} selected`,
      12, height - 8,
    );

  }, [simNodes, simEdges, dimensions, transform, hoveredNodeId, focusedNodeId, localSelected, darkMode]);

  // Render loop
  useEffect(() => {
    const frame = () => {
      render();
      animFrameRef.current = requestAnimationFrame(frame);
    };
    animFrameRef.current = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(animFrameRef.current);
  }, [render]);

  // ============================================================================
  // INTERACTION HANDLERS
  // ============================================================================

  const screenToGraph = useCallback((sx: number, sy: number) => {
    return {
      x: (sx - transform.x) / transform.scale,
      y: (sy - transform.y) / transform.scale,
    };
  }, [transform]);

  const findNodeAt = useCallback((sx: number, sy: number): SimNode | null => {
    const { x, y } = screenToGraph(sx, sy);
    // Check in reverse (top nodes first)
    for (let i = simNodes.length - 1; i >= 0; i--) {
      const n = simNodes[i];
      const dx = n.x - x;
      const dy = n.y - y;
      const hitRadius = n.radius + 6;
      if (dx * dx + dy * dy <= hitRadius * hitRadius) return n;
    }
    return null;
  }, [simNodes, screenToGraph]);

  const handleCanvasMouseDown = useCallback((e: React.MouseEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const node = findNodeAt(sx, sy);
    if (node) {
      setDragNodeId(node.id);
      setIsDragging(true);
      // Fix position
      const idx = simNodes.findIndex(n => n.id === node.id);
      if (idx >= 0) {
        simNodes[idx].fx = simNodes[idx].x;
        simNodes[idx].fy = simNodes[idx].y;
      }
    } else {
      isPanningRef.current = true;
      panStartRef.current = { x: e.clientX, y: e.clientY, tx: transform.x, ty: transform.y };
    }
  }, [findNodeAt, simNodes, transform]);

  const handleCanvasMouseMove = useCallback((e: React.MouseEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (isDragging && dragNodeId) {
      const { x, y } = screenToGraph(sx, sy);
      const idx = simNodes.findIndex(n => n.id === dragNodeId);
      if (idx >= 0) {
        simNodes[idx].x = x;
        simNodes[idx].y = y;
        simNodes[idx].fx = x;
        simNodes[idx].fy = y;
      }
      return;
    }

    if (isPanningRef.current) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setTransform(t => ({ ...t, x: panStartRef.current.tx + dx, y: panStartRef.current.ty + dy }));
      return;
    }

    // Hover detection
    const node = findNodeAt(sx, sy);
    setHoveredNodeId(node?.id || null);
  }, [isDragging, dragNodeId, screenToGraph, simNodes, findNodeAt]);

  const handleCanvasMouseUp = useCallback(() => {
    if (isDragging && dragNodeId) {
      const idx = simNodes.findIndex(n => n.id === dragNodeId);
      if (idx >= 0) {
        simNodes[idx].fx = null;
        simNodes[idx].fy = null;
      }
    }
    setIsDragging(false);
    setDragNodeId(null);
    isPanningRef.current = false;
  }, [isDragging, dragNodeId, simNodes]);

  const handleCanvasClick = useCallback((e: React.MouseEvent) => {
    if (isDragging) return;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const node = findNodeAt(sx, sy);
    if (node) {
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        // Toggle selection
        setLocalSelected(prev => {
          const next = new Set(prev);
          if (next.has(node.id)) next.delete(node.id);
          else next.add(node.id);
          onSelectNodes?.([...next]);
          return next;
        });
      } else {
        setFocusedNodeId(prev => prev === node.id ? null : node.id);
      }
    } else {
      setFocusedNodeId(null);
    }
  }, [isDragging, findNodeAt, onSelectNodes]);

  const handleCanvasWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;

    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const scaleFactor = e.deltaY > 0 ? 0.92 : 1.08;
    const newScale = Math.max(0.2, Math.min(4, transform.scale * scaleFactor));

    // Zoom towards cursor
    const dx = sx - transform.x;
    const dy = sy - transform.y;
    const newX = sx - dx * (newScale / transform.scale);
    const newY = sy - dy * (newScale / transform.scale);

    setTransform({ x: newX, y: newY, scale: newScale });
  }, [transform]);

  // ============================================================================
  // DETAIL PANEL
  // ============================================================================

  const focusedNode = useMemo(
    () => dataNodes.find(n => n.stable_id === focusedNodeId) || null,
    [dataNodes, focusedNodeId],
  );

  const toggleNodeSelection = useCallback((stableId: string) => {
    setLocalSelected(prev => {
      const next = new Set(prev);
      if (next.has(stableId)) next.delete(stableId);
      else next.add(stableId);
      onSelectNodes?.([...next]);
      return next;
    });
  }, [onSelectNodes]);

  // ── Filter counts ──
  const scopeCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    dataNodes.forEach(n => { counts[n.scope] = (counts[n.scope] || 0) + 1; });
    return counts;
  }, [dataNodes]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    dataNodes.forEach(n => { counts[n.category] = (counts[n.category] || 0) + 1; });
    return counts;
  }, [dataNodes]);

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div
      className={`${styles.graphView} ${darkMode ? styles.dark : styles.light} ${isFullscreen ? styles.fullscreen : ''}`}
      ref={containerRef}
    >
      {/* ── Header ── */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <div className={styles.headerIcon}>
            <Share2 size={16} />
          </div>
          <div className={styles.headerTitle}>
            <h2>Context Graph</h2>
            <span className={styles.headerSub}>
              {dataNodes.length} fragments · {localSelected.size} selected
            </span>
          </div>
        </div>

        <div className={styles.headerActions}>
          {/* Search */}
          <div className={styles.searchBox}>
            <Search size={14} />
            <input
              type="text"
              placeholder="Search nodes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={styles.searchInput}
            />
            {searchQuery && (
              <button className={styles.searchClear} onClick={() => setSearchQuery('')}>
                <X size={12} />
              </button>
            )}
          </div>

          {/* Filter toggle */}
          <button
            className={`${styles.iconBtn} ${showFilters ? styles.active : ''}`}
            onClick={() => setShowFilters(!showFilters)}
            title="Filters"
          >
            <Filter size={14} />
          </button>

          {/* Refresh */}
          <button
            className={styles.iconBtn}
            onClick={fetchData}
            disabled={isLoading}
            title="Refresh"
          >
            {isLoading ? <Loader2 size={14} className={styles.spin} /> : <RefreshCw size={14} />}
          </button>

          {/* Fullscreen */}
          {onToggleFullscreen && (
            <button className={styles.iconBtn} onClick={onToggleFullscreen} title="Toggle fullscreen">
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          )}

          {/* Close */}
          {onClose && (
            <button className={styles.iconBtn} onClick={onClose} title="Close">
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* ── Filters bar ── */}
      <AnimatePresence>
        {showFilters && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className={styles.filtersBar}
          >
            <div className={styles.filterGroup}>
              <span className={styles.filterLabel}>Scope</span>
              <div className={styles.filterChips}>
                {Object.entries(SCOPE_CONFIG).map(([key, cfg]) => (
                  <button
                    key={key}
                    className={`${styles.chip} ${filterScope === key ? styles.chipActive : ''}`}
                    onClick={() => setFilterScope(filterScope === key ? null : key)}
                    style={{ '--chip-color': cfg.color } as React.CSSProperties}
                  >
                    <span className={styles.chipDot} />
                    {cfg.label}
                    <span className={styles.chipCount}>{scopeCounts[key] || 0}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.filterGroup}>
              <span className={styles.filterLabel}>Category</span>
              <div className={styles.filterChips}>
                {Object.entries(CATEGORY_ICONS).map(([key, icon]) => (
                  <button
                    key={key}
                    className={`${styles.chip} ${filterCategory === key ? styles.chipActive : ''}`}
                    onClick={() => setFilterCategory(filterCategory === key ? null : key)}
                  >
                    {icon}
                    {key.replace('_', ' ')}
                    <span className={styles.chipCount}>{categoryCounts[key] || 0}</span>
                  </button>
                ))}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Canvas area ── */}
      <div className={styles.canvasContainer}>
        {isLoading && dataNodes.length === 0 ? (
          <div className={styles.loadingOverlay}>
            <Loader2 size={32} className={styles.spin} />
            <p>Loading digital twin graph...</p>
          </div>
        ) : error ? (
          <div className={styles.errorOverlay}>
            <AlertTriangle size={32} />
            <p>{error}</p>
            <button className={styles.retryBtn} onClick={fetchData}>Retry</button>
          </div>
        ) : dataNodes.length === 0 ? (
          <div className={styles.emptyOverlay}>
            <Share2 size={40} strokeWidth={1} />
            <h3>No data nodes yet</h3>
            <p>Data nodes will appear here once your neural graph is processed.</p>
            <button className={styles.retryBtn} onClick={fetchData}>
              <RefreshCw size={14} />
              Check again
            </button>
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            className={styles.graphCanvas}
            onMouseDown={handleCanvasMouseDown}
            onMouseMove={handleCanvasMouseMove}
            onMouseUp={handleCanvasMouseUp}
            onMouseLeave={handleCanvasMouseUp}
            onClick={handleCanvasClick}
            onWheel={handleCanvasWheel}
            style={{ cursor: isDragging ? 'grabbing' : (hoveredNodeId ? 'pointer' : 'grab') }}
          />
        )}

        {/* ── Legend ── */}
        <div className={styles.legend}>
          {Object.entries(SCOPE_CONFIG).map(([key, cfg]) => (
            <div key={key} className={styles.legendItem}>
              <span
                className={styles.legendDot}
                style={{ backgroundColor: cfg.color, width: cfg.size * 0.7, height: cfg.size * 0.7 }}
              />
              <span>{cfg.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ── Detail Panel (focused node) ── */}
      <AnimatePresence>
        {focusedNode && (
          <motion.div
            initial={{ x: 320, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 320, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 400, damping: 35 }}
            className={styles.detailPanel}
          >
            <div className={styles.detailHeader}>
              <div className={styles.detailMeta}>
                <span
                  className={styles.scopeBadge}
                  style={{ backgroundColor: SCOPE_CONFIG[focusedNode.scope]?.color || '#888' }}
                >
                  {focusedNode.scope}
                </span>
                <span className={styles.categoryBadge}>
                  {CATEGORY_ICONS[focusedNode.category]}
                  {focusedNode.category.replace('_', ' ')}
                </span>
              </div>
              <button className={styles.detailClose} onClick={() => setFocusedNodeId(null)}>
                <X size={14} />
              </button>
            </div>

            <h3 className={styles.detailTitle}>{focusedNode.label}</h3>
            <p className={styles.detailDesc}>{focusedNode.description}</p>

            {/* Synthesis */}
            <div className={styles.detailSection}>
              <div className={styles.sectionLabel}>
                <Eye size={12} />
                Synthesis
              </div>
              <p className={styles.synthesis}>{focusedNode.synthesis}</p>
            </div>

            {/* Metrics */}
            {Object.keys(focusedNode.key_metrics || {}).length > 0 && (
              <div className={styles.detailSection}>
                <div className={styles.sectionLabel}>Metrics</div>
                <div className={styles.metricsGrid}>
                  {Object.entries(focusedNode.key_metrics).slice(0, 6).map(([k, v]) => (
                    <div key={k} className={styles.metricItem}>
                      <span className={styles.metricValue}>
                        {typeof v === 'number' ? v.toLocaleString() : String(v)}
                      </span>
                      <span className={styles.metricLabel}>{k.replace(/_/g, ' ')}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Insights */}
            {focusedNode.insights?.length > 0 && (
              <div className={styles.detailSection}>
                <div className={styles.sectionLabel}>Insights</div>
                <div className={styles.insightsList}>
                  {focusedNode.insights.slice(0, 4).map((ins: any, i: number) => (
                    <div key={i} className={styles.insightItem}>
                      <span className={styles.insightDot} data-type={ins.type} />
                      <span>{ins.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Tags */}
            {focusedNode.tags?.length > 0 && (
              <div className={styles.detailSection}>
                <div className={styles.tagsList}>
                  {focusedNode.tags.map(tag => (
                    <span key={tag} className={styles.tag}>{tag}</span>
                  ))}
                </div>
              </div>
            )}

            {/* Actions */}
            <div className={styles.detailActions}>
              <button
                className={`${styles.actionBtn} ${localSelected.has(focusedNode.stable_id) ? styles.actionBtnActive : styles.actionBtnPrimary}`}
                onClick={() => toggleNodeSelection(focusedNode.stable_id)}
              >
                {localSelected.has(focusedNode.stable_id)
                  ? <><Check size={14} /> Selected</>
                  : <><Plus size={14} /> Select for Canvas</>
                }
              </button>
            </div>

            {/* Stats bar */}
            <div className={styles.detailStats}>
              <span>Members: {focusedNode.member_count}</span>
              <span>·</span>
              <span>Types: {focusedNode.type_count}</span>
              <span>·</span>
              <span>Weight: {(focusedNode.weight * 100).toFixed(0)}%</span>
              <span>·</span>
              <span>Coherence: {(focusedNode.coherence * 100).toFixed(0)}%</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}