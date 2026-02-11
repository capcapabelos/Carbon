// components/dashboard/map/graph/ParticleOverlay.tsx
// Animated particle system overlaying ReactFlow edges
// Draws glowing particles flowing along connection paths
// v1.0 — Step 3 v2 Part 1

'use client';

import { useEffect, useRef, useCallback } from 'react';
import { useStore, useReactFlow, type ReactFlowState } from 'reactflow';
import styles from './Graph.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface Particle {
  edgeId: string;
  progress: number;      // 0-1 along the path
  speed: number;          // progress per frame
  size: number;
  opacity: number;
  color: string;
  trail: number;          // trail length factor
}

interface EdgePath {
  id: string;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  strength: number;
  color: string;
  isHighlighted: boolean;
  isDimmed: boolean;
}

// ============================================================================
// PROPS
// ============================================================================

interface ParticleOverlayProps {
  darkMode: boolean;
  selectedObjectId: string | null;
  particleDensity?: number;    // particles per edge (default: 2)
  enabled?: boolean;
}

// ============================================================================
// HELPERS
// ============================================================================

/** Cubic bezier point at t (0-1) */
function bezierPoint(
  t: number,
  sx: number, sy: number,
  c1x: number, c1y: number,
  c2x: number, c2y: number,
  tx: number, ty: number,
): [number, number] {
  const u = 1 - t;
  const uu = u * u;
  const uuu = uu * u;
  const tt = t * t;
  const ttt = tt * t;

  const x = uuu * sx + 3 * uu * t * c1x + 3 * u * tt * c2x + ttt * tx;
  const y = uuu * sy + 3 * uu * t * c1y + 3 * u * tt * c2y + ttt * ty;

  return [x, y];
}

/** Compute bezier control points for an edge (matching ReactFlow's default bezier) */
function getControlPoints(
  sx: number, sy: number,
  tx: number, ty: number,
): [number, number, number, number] {
  const dx = Math.abs(tx - sx);
  const offset = Math.max(dx * 0.25, 50);
  // Horizontal layout: control points extend right from source, left from target
  return [sx + offset, sy, tx - offset, ty];
}

// ============================================================================
// PARTICLE MANAGER
// ============================================================================

class ParticleManager {
  particles: Particle[] = [];
  edgePaths: EdgePath[] = [];
  density: number;

  constructor(density: number = 2) {
    this.density = density;
  }

  updateEdges(paths: EdgePath[]) {
    this.edgePaths = paths;
    this.reconcileParticles();
  }

  private reconcileParticles() {
    const activeEdgeIds = new Set(
      this.edgePaths
        .filter(e => !e.isDimmed)
        .map(e => e.id)
    );

    // Remove particles for removed/dimmed edges
    this.particles = this.particles.filter(p => activeEdgeIds.has(p.edgeId));

    // Add particles for new edges
    for (const edge of this.edgePaths) {
      if (edge.isDimmed) continue;

      const existing = this.particles.filter(p => p.edgeId === edge.id);
      const target = edge.isHighlighted ? this.density + 1 : this.density;

      if (existing.length < target) {
        const toAdd = target - existing.length;
        for (let i = 0; i < toAdd; i++) {
          this.particles.push({
            edgeId: edge.id,
            progress: Math.random(),
            speed: 0.002 + edge.strength * 0.004 + Math.random() * 0.001,
            size: edge.isHighlighted ? 2.5 : 1.5 + edge.strength,
            opacity: edge.isHighlighted ? 0.9 : 0.4 + edge.strength * 0.3,
            color: edge.color,
            trail: edge.isHighlighted ? 0.08 : 0.04 + edge.strength * 0.03,
          });
        }
      }
    }
  }

  tick() {
    for (const particle of this.particles) {
      particle.progress += particle.speed;
      if (particle.progress > 1) {
        particle.progress -= 1;
        // Slight randomization on restart
        particle.speed = 0.002 + Math.random() * 0.005;
      }
    }
  }

  getEdgePath(edgeId: string): EdgePath | undefined {
    return this.edgePaths.find(e => e.id === edgeId);
  }
}

// ============================================================================
// EDGE EXTRACTOR — reads edge positions from ReactFlow store
// ============================================================================

const edgeSelector = (state: ReactFlowState): EdgePath[] => {
  const edges = state.edges;
  const nodes = state.nodeInternals;

  const paths: EdgePath[] = [];

  for (const edge of edges) {
    const sourceNode = nodes.get(edge.source);
    const targetNode = nodes.get(edge.target);

    if (!sourceNode || !targetNode) continue;

    // Get node center positions (including any offset from handles)
    const sw = sourceNode.width ?? 72;
    const sh = sourceNode.height ?? 72;
    const tw = targetNode.width ?? 72;
    const th = targetNode.height ?? 72;

    const sourceX = (sourceNode.positionAbsolute?.x ?? sourceNode.position.x) + sw / 2;
    const sourceY = (sourceNode.positionAbsolute?.y ?? sourceNode.position.y) + sh / 2;
    const targetX = (targetNode.positionAbsolute?.x ?? targetNode.position.x) + tw / 2;
    const targetY = (targetNode.positionAbsolute?.y ?? targetNode.position.y) + th / 2;

    const data = edge.data as any;

    paths.push({
      id: edge.id,
      sourceX,
      sourceY,
      targetX,
      targetY,
      strength: data?.strength ?? 0.5,
      color: data?.sourceColor || '#4FC3F7',
      isHighlighted: data?.isHighlighted ?? false,
      isDimmed: data?.isDimmed ?? false,
    });
  }

  return paths;
};

const viewportSelector = (state: ReactFlowState) => state.transform;

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function ParticleOverlay({
  darkMode,
  selectedObjectId,
  particleDensity = 2,
  enabled = true,
}: ParticleOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const managerRef = useRef(new ParticleManager(particleDensity));
  const animFrameRef = useRef<number>(0);
  const lastEdgesRef = useRef<string>('');

  // Subscribe to ReactFlow state
  const edgePaths = useStore(edgeSelector);
  const transform = useStore(viewportSelector);

  // Update edge paths when they change
  useEffect(() => {
    const key = edgePaths.map(e => `${e.id}:${e.sourceX.toFixed(0)},${e.sourceY.toFixed(0)}-${e.targetX.toFixed(0)},${e.targetY.toFixed(0)}:${e.isHighlighted}:${e.isDimmed}`).join('|');
    if (key !== lastEdgesRef.current) {
      lastEdgesRef.current = key;
      managerRef.current.updateEdges(edgePaths);
    }
  }, [edgePaths]);

  // Animation loop
  const render = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !enabled) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();

    // Resize canvas if needed
    if (canvas.width !== rect.width * dpr || canvas.height !== rect.height * dpr) {
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      ctx.scale(dpr, dpr);
    }

    // Clear
    ctx.clearRect(0, 0, rect.width, rect.height);

    const manager = managerRef.current;
    manager.tick();

    // Current viewport transform [x, y, zoom]
    const [tx, ty, zoom] = transform;

    // Draw particles
    for (const particle of manager.particles) {
      const edge = manager.getEdgePath(particle.edgeId);
      if (!edge) continue;

      // Compute bezier control points
      const [c1x, c1y, c2x, c2y] = getControlPoints(
        edge.sourceX, edge.sourceY,
        edge.targetX, edge.targetY,
      );

      // Get particle position on bezier
      const [px, py] = bezierPoint(
        particle.progress,
        edge.sourceX, edge.sourceY,
        c1x, c1y,
        c2x, c2y,
        edge.targetX, edge.targetY,
      );

      // Transform to screen coordinates
      const screenX = px * zoom + tx;
      const screenY = py * zoom + ty;
      const screenSize = particle.size * zoom;

      // Skip if offscreen
      if (screenX < -10 || screenX > rect.width + 10 ||
          screenY < -10 || screenY > rect.height + 10) continue;

      // Draw trail (faded previous positions)
      const trailSteps = 4;
      for (let i = trailSteps; i >= 1; i--) {
        const trailT = particle.progress - particle.trail * i;
        if (trailT < 0) continue;

        const [trailX, trailY] = bezierPoint(
          trailT,
          edge.sourceX, edge.sourceY,
          c1x, c1y,
          c2x, c2y,
          edge.targetX, edge.targetY,
        );

        const sx = trailX * zoom + tx;
        const sy = trailY * zoom + ty;
        const trailOpacity = particle.opacity * (1 - i / (trailSteps + 1)) * 0.4;
        const trailSize = screenSize * (1 - i * 0.15);

        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(0.5, trailSize), 0, Math.PI * 2);
        ctx.fillStyle = hexToRGBA(particle.color, trailOpacity);
        ctx.fill();
      }

      // Draw main particle with glow
      ctx.save();
      ctx.shadowColor = particle.color;
      ctx.shadowBlur = screenSize * 3;
      ctx.beginPath();
      ctx.arc(screenX, screenY, Math.max(0.8, screenSize), 0, Math.PI * 2);
      ctx.fillStyle = hexToRGBA(particle.color, particle.opacity);
      ctx.fill();
      ctx.restore();

      // Inner bright core
      ctx.beginPath();
      ctx.arc(screenX, screenY, Math.max(0.3, screenSize * 0.4), 0, Math.PI * 2);
      ctx.fillStyle = hexToRGBA('#ffffff', particle.opacity * 0.7);
      ctx.fill();
    }

    animFrameRef.current = requestAnimationFrame(render);
  }, [transform, enabled]);

  // Start/stop animation
  useEffect(() => {
    if (enabled) {
      animFrameRef.current = requestAnimationFrame(render);
    }
    return () => {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
      }
    };
  }, [render, enabled]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      className={styles.particleCanvas}
      style={{ pointerEvents: 'none' }}
    />
  );
}

// ============================================================================
// UTILS
// ============================================================================

function hexToRGBA(hex: string, alpha: number): string {
  // Handle var() CSS values — fallback to cyan
  if (hex.startsWith('var(')) return `rgba(79, 195, 247, ${alpha})`;

  const clean = hex.replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16) || 79;
  const g = parseInt(clean.substring(2, 4), 16) || 195;
  const b = parseInt(clean.substring(4, 6), 16) || 247;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

