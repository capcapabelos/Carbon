// ═══════════════════════════════════════════════════════════════════
// app/dashboard/page.tsx — v4.0 (Isometric Infrastructure Hero)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import {
  Network, Zap, Brain, Plug, Search, ArrowRight,
  Activity, Clock, Plus, ChevronRight, Layers,
  Target, Cpu, Box, Sparkles, Bell, Link2, Globe,
  RefreshCw, Command, Lightbulb, FolderOpen, Cuboid,
} from 'lucide-react';
import s from './page.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface HealthData {
  total_objects: number;
  total_links: number;
  total_patterns: number;
  pending_actions: number;
  untyped_objects: number;
  type_distribution: Record<string, number>;
  pending_ontology_proposals: number;
  recent_operations?: number;
  pending_annotations?: number;
}

interface OntologyType {
  id: string;
  display_name: string;
  icon: string | null;
  color: string | null;
  instance_count: number;
  is_system: boolean;
}

interface RecentEvent {
  id: string;
  type: string;
  title: string;
  timestamp: string;
  object_name?: string;
  object_type?: string;
}

// ============================================================================
// TOKENS
// ============================================================================

const COLORS: Record<string, string> = {
  nerveCenter: '#06B6D4', workflows: '#30D158', aiStudio: '#FF2D92',
  integrations: '#FF9500', canvas: '#BF5AF2', accent: '#6366f1',
  success: '#22c55e', warning: '#f59e0b', danger: '#ef4444', info: '#3b82f6',
  files: '#4FC3F7', model: '#FF6B6B',
};

const TYPE_COLORS: Record<string, string> = {
  person: '#4FC3F7', company: '#66BB6A', product: '#FFA726',
  transaction: '#AB47BC', document: '#78909C', event: '#EC407A',
  location: '#26A69A', supplier: '#8D6E63', employee: '#5C6BC0',
  metric: '#7E57C2', asset: '#29B6F6', project: '#9CCC65',
};

/** Picks 'dark' or 'light' class variant */
const dm = (dark: boolean) => dark ? s.dark : s.light;

// ============================================================================
// DATA HOOK
// ============================================================================

function useHomeData(userId: string | undefined) {
  const [health, setHealth] = useState<HealthData | null>(null);
  const [types, setTypes] = useState<OntologyType[]>([]);
  const [events, setEvents] = useState<RecentEvent[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const [graphRes] = await Promise.allSettled([
        fetch('/api/data-map/graph?ontology=true&objects=0&links=0', {
          headers: { 'X-User-Id': userId },
        }),
      ]);

      if (graphRes.status === 'fulfilled' && graphRes.value.ok) {
        const json = await graphRes.value.json();
        if (json.success) {
          setHealth(json.data.health);
          setTypes(
            (json.data.ontology?.types || [])
              .filter((t: any) => !t.is_system)
              .map((t: any) => ({
                id: t.id, display_name: t.display_name,
                icon: t.icon, color: t.color,
                instance_count: t.instance_count, is_system: t.is_system,
              }))
          );
        }
      }

      try {
        const evRes = await fetch('/api/data-map/operations?limit=8', {
          headers: { 'X-User-Id': userId },
        });
        if (evRes.ok) {
          const evJson = await evRes.json();
          setEvents(evJson.operations || []);
        }
      } catch {}
    } catch (e) {
      console.error('[WorkspaceHome] fetch error:', e);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { load(); }, [load]);
  return { health, types, events, loading, refetch: load };
}

// ============================================================================
// ISOMETRIC SCENE SVG
// ============================================================================

function IsometricScene({ darkMode }: { darkMode: boolean }) {
  // Color intensities shift between dark/light mode
  const a = darkMode ? 1 : 0.7; // alpha multiplier

  return (
    <svg
      viewBox="0 0 1400 380"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      preserveAspectRatio="xMidYMid slice"
      className={s.heroSvg}
    >
      <defs>
        {/* Prism face gradients */}
        <linearGradient id="prismTop" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={`rgba(100,180,255,${0.18 * a})`} />
          <stop offset="100%" stopColor={`rgba(80,140,220,${0.08 * a})`} />
        </linearGradient>
        <linearGradient id="prismLeft" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={`rgba(60,120,200,${0.12 * a})`} />
          <stop offset="100%" stopColor={`rgba(40,80,160,${0.04 * a})`} />
        </linearGradient>
        <linearGradient id="prismRight" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={`rgba(80,150,240,${0.15 * a})`} />
          <stop offset="100%" stopColor={`rgba(60,110,200,${0.06 * a})`} />
        </linearGradient>
        <linearGradient id="glassTop" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={`rgba(120,200,255,${0.22 * a})`} />
          <stop offset="100%" stopColor={`rgba(100,170,240,${0.1 * a})`} />
        </linearGradient>
        <linearGradient id="glassLeft" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={`rgba(70,130,210,${0.15 * a})`} />
          <stop offset="100%" stopColor={`rgba(50,100,180,${0.05 * a})`} />
        </linearGradient>
        <linearGradient id="glassRight" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={`rgba(90,160,250,${0.18 * a})`} />
          <stop offset="100%" stopColor={`rgba(70,130,220,${0.07 * a})`} />
        </linearGradient>
        <linearGradient id="accentGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={`rgba(0,200,220,${0.25 * a})`} />
          <stop offset="100%" stopColor={`rgba(60,140,255,${0.12 * a})`} />
        </linearGradient>
        <linearGradient id="chartBar" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor={`rgba(80,180,255,${0.05 * a})`} />
          <stop offset="100%" stopColor={`rgba(80,180,255,${0.3 * a})`} />
        </linearGradient>
        <linearGradient id="networkLine" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={`rgba(80,160,240,${0.3 * a})`} />
          <stop offset="100%" stopColor={`rgba(80,160,240,${0.05 * a})`} />
        </linearGradient>

        <filter id="glow">
          <feGaussianBlur stdDeviation="3" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>

      {/* ═══ LEFT: Tall Prism ═══ */}
      <g className={`${s.floatSlow} ${s.floatD1}`} opacity="0.9">
        <polygon points="180,95 220,75 260,95 220,115" fill="url(#prismTop)" stroke={`rgba(100,170,255,${0.2 * a})`} strokeWidth="0.5" />
        <polygon points="180,95 220,115 220,195 180,175" fill="url(#prismLeft)" stroke={`rgba(100,170,255,${0.12 * a})`} strokeWidth="0.5" />
        <polygon points="260,95 220,115 220,195 260,175" fill="url(#prismRight)" stroke={`rgba(100,170,255,${0.15 * a})`} strokeWidth="0.5" />
        <line x1="220" y1="75" x2="220" y2="115" stroke={`rgba(140,200,255,${0.15 * a})`} strokeWidth="0.5" />
      </g>

      {/* ═══ LEFT: Small Floating Cube ═══ */}
      <g className={`${s.floatMed} ${s.floatD3}`} opacity="0.7">
        <polygon points="140,140 160,130 180,140 160,150" fill="url(#glassTop)" stroke={`rgba(100,180,255,${0.18 * a})`} strokeWidth="0.5" />
        <polygon points="140,140 160,150 160,175 140,165" fill="url(#glassLeft)" stroke={`rgba(100,180,255,${0.1 * a})`} strokeWidth="0.5" />
        <polygon points="180,140 160,150 160,175 180,165" fill="url(#glassRight)" stroke={`rgba(100,180,255,${0.12 * a})`} strokeWidth="0.5" />
      </g>

      {/* ═══ LEFT-CENTER: Bar Chart on Platform ═══ */}
      <g className={`${s.floatSlow} ${s.floatD2}`} opacity="0.85">
        {/* Platform */}
        <polygon points="300,210 370,175 440,210 370,245" fill={`rgba(60,120,200,${0.06 * a})`} stroke={`rgba(80,150,240,${0.12 * a})`} strokeWidth="0.5" />
        {/* Bar 1 */}
        <polygon points="315,218 325,213 325,190 315,195" fill="url(#chartBar)" stroke={`rgba(80,180,255,${0.2 * a})`} strokeWidth="0.4">
          <animate attributeName="opacity" values="0.4;0.9;0.4" dur="4s" repeatCount="indefinite" />
        </polygon>
        <polygon points="325,213 335,218 335,195 325,190" fill={`rgba(60,150,240,${0.15 * a})`} stroke={`rgba(80,180,255,${0.15 * a})`} strokeWidth="0.4" />
        {/* Bar 2 */}
        <polygon points="340,218 350,213 350,178 340,183" fill="url(#chartBar)" stroke={`rgba(80,180,255,${0.2 * a})`} strokeWidth="0.4">
          <animate attributeName="opacity" values="0.5;1;0.5" dur="3.5s" begin="0.5s" repeatCount="indefinite" />
        </polygon>
        <polygon points="350,213 360,218 360,183 350,178" fill={`rgba(60,150,240,${0.15 * a})`} stroke={`rgba(80,180,255,${0.15 * a})`} strokeWidth="0.4" />
        {/* Bar 3 (tallest, accent) */}
        <polygon points="365,218 375,213 375,165 365,170" fill="url(#chartBar)" stroke={`rgba(0,200,220,${0.25 * a})`} strokeWidth="0.4">
          <animate attributeName="opacity" values="0.6;1;0.6" dur="3s" begin="1s" repeatCount="indefinite" />
        </polygon>
        <polygon points="375,213 385,218 385,170 375,165" fill={`rgba(0,180,200,${0.12 * a})`} stroke={`rgba(0,200,220,${0.2 * a})`} strokeWidth="0.4" />
        {/* Bar 4 */}
        <polygon points="390,218 400,213 400,185 390,190" fill="url(#chartBar)" stroke={`rgba(80,180,255,${0.2 * a})`} strokeWidth="0.4">
          <animate attributeName="opacity" values="0.45;0.95;0.45" dur="4.2s" begin="1.5s" repeatCount="indefinite" />
        </polygon>
        <polygon points="400,213 410,218 410,190 400,185" fill={`rgba(60,150,240,${0.12 * a})`} stroke={`rgba(80,180,255,${0.15 * a})`} strokeWidth="0.4" />
        {/* Bar 5 */}
        <polygon points="415,218 425,213 425,195 415,200" fill="url(#chartBar)" stroke={`rgba(80,180,255,${0.2 * a})`} strokeWidth="0.4">
          <animate attributeName="opacity" values="0.3;0.85;0.3" dur="3.8s" begin="0.8s" repeatCount="indefinite" />
        </polygon>
        <polygon points="425,213 435,218 435,200 425,195" fill={`rgba(60,150,240,${0.12 * a})`} stroke={`rgba(80,180,255,${0.15 * a})`} strokeWidth="0.4" />
      </g>

      {/* ═══ CENTER: Network Graph ═══ */}
      <g opacity="0.6" filter="url(#glow)">
        {/* Connections */}
        <line x1="650" y1="150" x2="710" y2="130" stroke="url(#networkLine)" strokeWidth="0.8" strokeDasharray="4,3">
          <animate attributeName="stroke-dashoffset" values="14;0" dur="3s" repeatCount="indefinite" />
        </line>
        <line x1="710" y1="130" x2="750" y2="170" stroke="url(#networkLine)" strokeWidth="0.8" strokeDasharray="4,3">
          <animate attributeName="stroke-dashoffset" values="14;0" dur="2.8s" begin="0.5s" repeatCount="indefinite" />
        </line>
        <line x1="750" y1="170" x2="690" y2="190" stroke="url(#networkLine)" strokeWidth="0.6" strokeDasharray="4,3">
          <animate attributeName="stroke-dashoffset" values="14;0" dur="3.2s" begin="1s" repeatCount="indefinite" />
        </line>
        <line x1="690" y1="190" x2="650" y2="150" stroke="url(#networkLine)" strokeWidth="0.6" strokeDasharray="4,3">
          <animate attributeName="stroke-dashoffset" values="14;0" dur="2.5s" begin="0.3s" repeatCount="indefinite" />
        </line>
        <line x1="710" y1="130" x2="680" y2="100" stroke="url(#networkLine)" strokeWidth="0.5" strokeDasharray="3,4">
          <animate attributeName="stroke-dashoffset" values="14;0" dur="3.5s" begin="0.8s" repeatCount="indefinite" />
        </line>
        <line x1="750" y1="170" x2="790" y2="155" stroke="url(#networkLine)" strokeWidth="0.5" strokeDasharray="3,4">
          <animate attributeName="stroke-dashoffset" values="14;0" dur="2.6s" begin="1.2s" repeatCount="indefinite" />
        </line>
        {/* Nodes */}
        <circle cx="650" cy="150" r="3" fill={`rgba(80,180,255,${0.5 * a})`}>
          <animate attributeName="r" values="2.5;3.5;2.5" dur="4s" repeatCount="indefinite" />
        </circle>
        <circle cx="710" cy="130" r="4" fill={`rgba(0,200,220,${0.6 * a})`}>
          <animate attributeName="r" values="3;5;3" dur="3.5s" repeatCount="indefinite" />
        </circle>
        <circle cx="750" cy="170" r="3" fill={`rgba(100,160,255,${0.5 * a})`}>
          <animate attributeName="r" values="2.5;3.5;2.5" dur="4.2s" begin="0.5s" repeatCount="indefinite" />
        </circle>
        <circle cx="690" cy="190" r="2.5" fill={`rgba(80,180,255,${0.4 * a})`}>
          <animate attributeName="r" values="2;3;2" dur="3.8s" begin="1s" repeatCount="indefinite" />
        </circle>
        <circle cx="680" cy="100" r="2" fill={`rgba(100,170,255,${0.35 * a})`} />
        <circle cx="790" cy="155" r="2" fill={`rgba(100,170,255,${0.35 * a})`} />
      </g>

      {/* ═══ RIGHT: Large Translucent Cube ═══ */}
      <g className={`${s.floatSlow} ${s.floatD4}`} opacity="0.8">
        <polygon points="950,110 1010,80 1070,110 1010,140" fill="url(#glassTop)" stroke={`rgba(100,180,255,${0.2 * a})`} strokeWidth="0.7" />
        <polygon points="950,110 1010,140 1010,220 950,190" fill="url(#glassLeft)" stroke={`rgba(100,180,255,${0.12 * a})`} strokeWidth="0.7" />
        <polygon points="1070,110 1010,140 1010,220 1070,190" fill="url(#glassRight)" stroke={`rgba(100,180,255,${0.15 * a})`} strokeWidth="0.7" />
        <line x1="1010" y1="80" x2="1010" y2="140" stroke={`rgba(140,200,255,${0.12 * a})`} strokeWidth="0.4" />
        <line x1="950" y1="110" x2="1070" y2="110" stroke={`rgba(140,200,255,${0.08 * a})`} strokeWidth="0.4" strokeDasharray="3,3" />
        {/* Data lines inside cube */}
        <rect x="970" y="150" width="18" height="2" rx="1" fill={`rgba(0,200,220,${0.3 * a})`}>
          <animate attributeName="width" values="8;22;8" dur="3s" repeatCount="indefinite" />
          <animate attributeName="opacity" values="0.2;0.6;0.2" dur="3s" repeatCount="indefinite" />
        </rect>
        <rect x="975" y="162" width="14" height="2" rx="1" fill={`rgba(80,180,255,${0.25 * a})`}>
          <animate attributeName="width" values="14;6;14" dur="2.8s" begin="0.5s" repeatCount="indefinite" />
          <animate attributeName="opacity" values="0.15;0.5;0.15" dur="2.8s" begin="0.5s" repeatCount="indefinite" />
        </rect>
        <rect x="968" y="174" width="20" height="2" rx="1" fill={`rgba(100,170,255,${0.2 * a})`}>
          <animate attributeName="width" values="12;24;12" dur="3.4s" begin="1s" repeatCount="indefinite" />
          <animate attributeName="opacity" values="0.1;0.45;0.1" dur="3.4s" begin="1s" repeatCount="indefinite" />
        </rect>
      </g>

      {/* ═══ FAR RIGHT: Small Prism ═══ */}
      <g className={`${s.floatFast} ${s.floatD5}`} opacity="0.65">
        <polygon points="1180,145 1210,130 1240,145 1210,160" fill="url(#prismTop)" stroke={`rgba(100,180,255,${0.18 * a})`} strokeWidth="0.5" />
        <polygon points="1180,145 1210,160 1210,200 1180,185" fill="url(#prismLeft)" stroke={`rgba(100,180,255,${0.1 * a})`} strokeWidth="0.5" />
        <polygon points="1240,145 1210,160 1210,200 1240,185" fill="url(#prismRight)" stroke={`rgba(100,180,255,${0.12 * a})`} strokeWidth="0.5" />
      </g>

      {/* ═══ UPPER RIGHT: Flat Data Panel ═══ */}
      <g className={`${s.floatMed} ${s.floatD2}`} opacity="0.55">
        <polygon points="1080,60 1140,35 1200,60 1140,85" fill={`rgba(80,150,240,${0.08 * a})`} stroke={`rgba(100,180,255,${0.15 * a})`} strokeWidth="0.5" />
        <line x1="1105" y1="55" x2="1135" y2="42" stroke={`rgba(100,180,255,${0.15 * a})`} strokeWidth="0.8" />
        <line x1="1110" y1="62" x2="1145" y2="48" stroke={`rgba(100,180,255,${0.1 * a})`} strokeWidth="0.8" />
        <line x1="1115" y1="69" x2="1150" y2="55" stroke={`rgba(100,180,255,${0.08 * a})`} strokeWidth="0.8" />
      </g>

      {/* ═══ UPPER LEFT: Accent Diamond ═══ */}
      <g className={`${s.floatFast} ${s.floatD3}`} opacity="0.5">
        <polygon points="250,50 270,40 290,50 270,60" fill="url(#accentGrad)" stroke={`rgba(0,200,220,${0.2 * a})`} strokeWidth="0.5" />
      </g>

      {/* ═══ LOWER LEFT: Surface with dots ═══ */}
      <g className={`${s.floatSlow} ${s.floatD5}`} opacity="0.45">
        <polygon points="80,250 140,225 200,250 140,275" fill={`rgba(60,120,200,${0.04 * a})`} stroke={`rgba(80,150,240,${0.1 * a})`} strokeWidth="0.5" />
        <circle cx="110" cy="242" r="1.5" fill={`rgba(100,180,255,${0.2 * a})`} />
        <circle cx="130" cy="235" r="1.5" fill={`rgba(100,180,255,${0.15 * a})`} />
        <circle cx="150" cy="242" r="1.5" fill={`rgba(100,180,255,${0.2 * a})`} />
        <circle cx="140" cy="252" r="1.5" fill={`rgba(0,200,220,${0.25 * a})`} />
        <circle cx="120" cy="255" r="1.5" fill={`rgba(100,180,255,${0.15 * a})`} />
        <circle cx="160" cy="255" r="1.5" fill={`rgba(100,180,255,${0.12 * a})`} />
      </g>

      {/* ═══ LOWER RIGHT: Stacked slabs ═══ */}
      <g className={`${s.floatMed} ${s.floatD1}`} opacity="0.6">
        <polygon points="1100,260 1160,235 1220,260 1160,285" fill={`rgba(60,120,200,${0.06 * a})`} stroke={`rgba(80,150,240,${0.1 * a})`} strokeWidth="0.5" />
        <polygon points="1100,245 1160,220 1220,245 1160,270" fill={`rgba(70,140,220,${0.05 * a})`} stroke={`rgba(80,150,240,${0.12 * a})`} strokeWidth="0.5" />
        <polygon points="1100,230 1160,205 1220,230 1160,255" fill={`rgba(80,160,240,${0.04 * a})`} stroke={`rgba(100,170,255,${0.14 * a})`} strokeWidth="0.5" />
        <circle cx="1160" cy="218" r="2.5" fill={`rgba(0,200,220,${0.35 * a})`}>
          <animate attributeName="r" values="2;3.5;2" dur="4s" repeatCount="indefinite" />
          <animate attributeName="opacity" values="0.3;0.7;0.3" dur="4s" repeatCount="indefinite" />
        </circle>
      </g>

      {/* ═══ Scattered accent nodes ═══ */}
      <circle cx="480" cy="120" r="2" fill={`rgba(100,170,255,${0.2 * a})`}>
        <animate attributeName="opacity" values="0.15;0.4;0.15" dur="5s" repeatCount="indefinite" />
      </circle>
      <circle cx="560" cy="230" r="1.5" fill={`rgba(0,200,220,${0.25 * a})`}>
        <animate attributeName="opacity" values="0.2;0.5;0.2" dur="4s" begin="1s" repeatCount="indefinite" />
      </circle>
      <circle cx="870" cy="100" r="2" fill={`rgba(100,180,255,${0.18 * a})`}>
        <animate attributeName="opacity" values="0.1;0.35;0.1" dur="6s" begin="2s" repeatCount="indefinite" />
      </circle>
      <circle cx="830" cy="260" r="1.5" fill={`rgba(80,160,240,${0.2 * a})`}>
        <animate attributeName="opacity" values="0.15;0.4;0.15" dur="4.5s" begin="0.5s" repeatCount="indefinite" />
      </circle>
      <circle cx="350" cy="90" r="1.8" fill={`rgba(0,200,220,${0.2 * a})`}>
        <animate attributeName="opacity" values="0.12;0.35;0.12" dur="5.5s" begin="1.5s" repeatCount="indefinite" />
      </circle>
      <circle cx="1050" cy="280" r="2" fill={`rgba(100,170,255,${0.15 * a})`}>
        <animate attributeName="opacity" values="0.1;0.3;0.1" dur="4.8s" begin="2.5s" repeatCount="indefinite" />
      </circle>

      {/* ═══ Inter-element connections ═══ */}
      <line x1="260" y1="95" x2="300" y2="210" stroke={`rgba(80,150,240,${0.06 * a})`} strokeWidth="0.5" strokeDasharray="4,6" />
      <line x1="440" y1="210" x2="650" y2="150" stroke={`rgba(80,150,240,${0.05 * a})`} strokeWidth="0.5" strokeDasharray="3,8" />
      <line x1="790" y1="155" x2="950" y2="110" stroke={`rgba(80,150,240,${0.05 * a})`} strokeWidth="0.5" strokeDasharray="3,8" />
      <line x1="1070" y1="110" x2="1180" y2="145" stroke={`rgba(80,150,240,${0.04 * a})`} strokeWidth="0.5" strokeDasharray="3,8" />
    </svg>
  );
}

// ============================================================================
// OMNI SEARCH
// ============================================================================

function OmniSearch({ darkMode }: { darkMode: boolean }) {
  const { openExplorer } = useWorkspace();
  const [query, setQuery] = useState('');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim()) { openExplorer(query.trim()); setQuery(''); }
  };

  return (
    <form onSubmit={submit} className={s.searchWrap}>
      <div className={`${s.searchBar} ${dm(darkMode)}`}>
        <Search size={18} className={`${s.searchIcon} ${dm(darkMode)}`} />
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search entities, types, properties, or ask a question…"
          spellCheck={false}
          className={`${s.searchInput} ${dm(darkMode)}`}
        />
        <div className={`${s.searchKbd} ${dm(darkMode)}`}>
          <Command size={11} /> K
        </div>
      </div>
    </form>
  );
}

// ============================================================================
// MODULE CARD
// ============================================================================

function ModuleCard({ icon: Icon, title, description, color, onClick, stats, darkMode, delayClass }: {
  icon: any; title: string; description: string; color: string;
  onClick: () => void; stats?: string; darkMode: boolean; delayClass?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`${s.moduleCard} ${dm(darkMode)} ${s.fadeIn} ${delayClass || ''}`}
      style={{ ['--mc-color' as any]: color }}
    >
      <div
        className={s.moduleCardGlow}
        style={{ background: `radial-gradient(circle, ${color}18, transparent)` }}
      />
      <div className={s.moduleCardHeader}>
        <div
          className={s.moduleCardIcon}
          style={{
            background: `linear-gradient(135deg, ${color}22, ${color}0d)`,
            border: `1px solid ${color}28`,
          }}
        >
          <Icon size={22} style={{ color }} />
        </div>
        <ArrowRight size={16} className={`${s.moduleCardArrow} ${dm(darkMode)}`} />
      </div>
      <div>
        <h3 className={`${s.moduleCardTitle} ${dm(darkMode)}`}>{title}</h3>
        <p className={`${s.moduleCardDesc} ${dm(darkMode)}`}>{description}</p>
      </div>
      {stats && <span className={s.moduleCardStats} style={{ color }}>{stats}</span>}
    </button>
  );
}

// ============================================================================
// VITAL METRIC
// ============================================================================

function VitalMetric({ label, value, icon: Icon, color, darkMode, delayClass }: {
  label: string; value: number | string; icon: any; color: string;
  darkMode: boolean; delayClass?: string;
}) {
  return (
    <div className={`${s.vitalCard} ${dm(darkMode)} ${s.fadeIn} ${delayClass || ''}`}>
      <div className={s.vitalIcon} style={{ background: `${color}12` }}>
        <Icon size={18} style={{ color }} />
      </div>
      <div style={{ flex: 1 }}>
        <div className={`${s.vitalValue} ${dm(darkMode)}`}>
          {typeof value === 'number' ? value.toLocaleString() : value}
        </div>
        <div className={`${s.vitalLabel} ${dm(darkMode)}`}>{label}</div>
      </div>
    </div>
  );
}

// ============================================================================
// ONTOLOGY TYPE BAR
// ============================================================================

function OntologyBar({ types, darkMode }: { types: OntologyType[]; darkMode: boolean }) {
  const { openExplorer } = useWorkspace();
  const total = types.reduce((sum, t) => sum + t.instance_count, 0);
  if (total === 0) return null;
  const sorted = [...types].sort((a, b) => b.instance_count - a.instance_count);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className={`${s.ontologyBarTrack} ${dm(darkMode)}`}>
        {sorted.map(t => (
          <div
            key={t.id}
            className={s.ontologyBarSegment}
            style={{
              width: `${(t.instance_count / total) * 100}%`,
              background: t.color || TYPE_COLORS[t.id] || '#607D8B',
            }}
          />
        ))}
      </div>
      <div className={s.ontologyTags}>
        {sorted.slice(0, 8).map(t => {
          const color = t.color || TYPE_COLORS[t.id] || '#607D8B';
          return (
            <button
              key={t.id}
              onClick={() => openExplorer(t.display_name)}
              className={`${s.ontologyTag} ${dm(darkMode)}`}
            >
              <span className={s.ontologyDot} style={{ background: color }} />
              {t.display_name}
              <span className={s.ontologyTagCount}>{t.instance_count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================================
// QUICK ACTION
// ============================================================================

function QuickAction({ icon: Icon, label, onClick, color, darkMode }: {
  icon: any; label: string; onClick: () => void; color: string; darkMode: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`${s.quickAction} ${dm(darkMode)}`}
      onMouseEnter={e => { e.currentTarget.style.color = color; e.currentTarget.style.background = `${color}0c`; }}
      onMouseLeave={e => { e.currentTarget.style.color = ''; e.currentTarget.style.background = ''; }}
    >
      <Icon size={15} />{label}
    </button>
  );
}

// ============================================================================
// ACTIVITY ITEM
// ============================================================================

function ActivityItem({ event, darkMode }: { event: RecentEvent; darkMode: boolean }) {
  const iconMap: Record<string, any> = {
    object_created: Plus, object_updated: RefreshCw, link_created: Link2,
    pattern_detected: Lightbulb, action_proposed: Target, signal_processed: Zap,
  };
  const colorMap: Record<string, string> = {
    object_created: COLORS.success, object_updated: COLORS.info,
    link_created: COLORS.accent, pattern_detected: COLORS.warning,
    action_proposed: COLORS.danger, signal_processed: COLORS.nerveCenter,
  };
  const Icon = iconMap[event.type] || Activity;
  const color = colorMap[event.type] || '#607D8B';

  const ago = useMemo(() => {
    const d = Date.now() - new Date(event.timestamp).getTime();
    if (d < 60000) return 'just now';
    if (d < 3600000) return `${Math.floor(d / 60000)}m ago`;
    if (d < 86400000) return `${Math.floor(d / 3600000)}h ago`;
    return `${Math.floor(d / 86400000)}d ago`;
  }, [event.timestamp]);

  return (
    <div className={`${s.activityItem} ${dm(darkMode)}`}>
      <div className={s.activityIcon} style={{ background: `${color}0f` }}>
        <Icon size={13} style={{ color }} />
      </div>
      <div className={s.activityBody}>
        <div className={`${s.activityTitle} ${dm(darkMode)}`}>
          {event.title || event.object_name || (event.type ? event.type.replace(/_/g, ' ') : 'Event')}
        </div>
        {event.object_type && (
          <div className={`${s.activityType} ${dm(darkMode)}`}>{event.object_type}</div>
        )}
      </div>
      <span className={`${s.activityTime} ${dm(darkMode)}`}>{ago}</span>
    </div>
  );
}

// ============================================================================
// SECTION HEADER
// ============================================================================

function SectionHead({ title, icon: Icon, action, darkMode }: {
  title: string; icon?: any; action?: { label: string; onClick: () => void }; darkMode: boolean;
}) {
  return (
    <div className={s.sectionHead}>
      <div className={s.sectionTitle}>
        {Icon && <Icon size={14} className={`${s.sectionTitleIcon} ${dm(darkMode)}`} />}
        <h2 className={`${s.sectionTitleText} ${dm(darkMode)}`}>{title}</h2>
      </div>
      {action && (
        <button onClick={action.onClick} className={s.sectionAction}>
          {action.label}<ChevronRight size={13} />
        </button>
      )}
    </div>
  );
}

// ============================================================================
// MAIN: WORKSPACE HOME
// ============================================================================

export default function WorkspaceHome() {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const ws = useWorkspace();
  const { health, types, events, loading } = useHomeData(user?.id);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 6) return 'Working late';
    if (h < 12) return 'Good morning';
    if (h < 18) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const firstName = user?.firstName || 'there';
  const pending = (health?.pending_actions || 0) + (health?.pending_ontology_proposals || 0);

  return (
    <div>
      {/* ═══════════════════ HERO — Isometric Infrastructure ═══════════════════ */}
      <section className={`${s.hero} ${dm(darkMode)}`}>
        <div className={s.heroGrid} />
        <div className={s.heroIsometry}>
          <IsometricScene darkMode={darkMode} />
        </div>
        <div className={s.heroGlow} />
        <div className={`${s.heroFade} ${dm(darkMode)}`} />
        <div className={s.heroContent}>
          <h1 className={s.heroTitle}>{greeting}, {firstName}</h1>
          <p className={s.heroSub}>
            {loading ? 'Loading your workspace…' : (
              pending > 0
                ? `You have ${pending} pending item${pending > 1 ? 's' : ''} across your ontology`
                : 'Your operational workspace is up to date'
            )}
          </p>
          <OmniSearch darkMode={darkMode} />
        </div>
      </section>

    <div className={s.root}>

      {/* ═══════════════════ VITALS ═══════════════════ */}
      {!loading && health && (
        <section className={s.vitalsGrid}>
          <VitalMetric label="Entities" value={health.total_objects} icon={Box} color={COLORS.nerveCenter} darkMode={darkMode} delayClass={s.delay1} />
          <VitalMetric label="Links" value={health.total_links} icon={Link2} color={COLORS.accent} darkMode={darkMode} delayClass={s.delay2} />
          <VitalMetric label="Patterns" value={health.total_patterns} icon={Lightbulb} color={COLORS.warning} darkMode={darkMode} delayClass={s.delay3} />
          <VitalMetric label="Pending" value={pending} icon={Bell} color={pending > 0 ? COLORS.danger : COLORS.success} darkMode={darkMode} delayClass={s.delay4} />
          <VitalMetric label="Types" value={types.length} icon={Layers} color={COLORS.canvas} darkMode={darkMode} delayClass={s.delay5} />
        </section>
      )}

      {loading && (
        <section className={s.vitalsGrid}>
          {[0,1,2,3,4].map(i => (
            <div key={i} className={`${s.shimmer} ${dm(darkMode)}`} style={{ height: 66 }} />
          ))}
        </section>
      )}

      {/* ═══════════════════ MODULES ═══════════════════ */}
      <section style={{ marginBottom: 36 }}>
        <SectionHead title="Workspace" icon={Layers} darkMode={darkMode} />
        <div className={s.modulesGrid}>
          <ModuleCard icon={Network} title="Nerve Center" color={COLORS.nerveCenter}
            description="Knowledge graph explorer. Visualize entities, relationships, and patterns."
            onClick={() => ws.openGraph()}
            stats={health ? `${health.total_objects} entities · ${health.total_links} links` : undefined}
            darkMode={darkMode} delayClass={s.delay1} />
          <ModuleCard icon={Globe} title="Globe" color="#26A69A"
            description="Geographic visualization. See your locatable entities on an interactive 3D globe."
            onClick={() => ws.openGlobe()}
            darkMode={darkMode} delayClass={s.delay2} />
          <ModuleCard icon={Network} title="Canvas" color="#BF5AF2"
            description="Visual workflow builder. Design, connect, and automate your business processes."
            onClick={() => ws.openWorkflows()}
            darkMode={darkMode} delayClass={s.delay3} />
          <ModuleCard icon={FolderOpen} title="Files" color={COLORS.files}
            description="File & folder organizer. Manage documents, imports, and exports in one place."
            onClick={() => ws.openFiles()}
            darkMode={darkMode} delayClass={s.delay4} />
          <ModuleCard icon={Cuboid} title="Model Manager" color={COLORS.model}
            description="Ontology model builder. Create, version, and manage your data schemas."
            onClick={() => ws.openModel()}
            darkMode={darkMode} delayClass={s.delay5} />
          <ModuleCard icon={Brain} title="AI Studio" color={COLORS.aiStudio}
            description="Your AI astronauts. Configure assistants, review suggestions, train agents."
            onClick={() => ws.openTab({ id: 'ai-studio', type: 'ai-studio', label: 'AI Studio' })}
            darkMode={darkMode} delayClass={s.delay6} />
          <ModuleCard icon={Plug} title="Data Connection" color={COLORS.integrations}
            description="Connected services. Manage data sources, webhooks, and sync pipelines."
            onClick={() => ws.openIntegrations()}
            darkMode={darkMode} delayClass={s.delay7} />
        </div>
      </section>

      {/* ═══════════════════ ONTOLOGY ═══════════════════ */}
      {types.length > 0 && (
        <section className={s.ontologySection}>
          <SectionHead title="Ontology" icon={Cpu}
            action={{ label: 'View all', onClick: () => ws.openExplorer() }}
            darkMode={darkMode} />
          <div className={`${s.ontologyBox} ${dm(darkMode)}`}>
            <OntologyBar types={types} darkMode={darkMode} />
          </div>
        </section>
      )}

      {/* ═══════════════════ BOTTOM: ACTIONS + ACTIVITY ═══════════════════ */}
      <div className={`${s.bottomGrid} ${events.length > 0 ? s.twoCol : s.oneCol}`}>
        <section>
          <SectionHead title="Quick Actions" icon={Zap} darkMode={darkMode} />
          <div className={`${s.bottomBox} ${dm(darkMode)}`}>
            <QuickAction icon={Search} label="Open Explorer" onClick={() => ws.openExplorer()} color={COLORS.accent} darkMode={darkMode} />
            <QuickAction icon={Network} label="Open Graph" onClick={() => ws.openGraph()} color={COLORS.nerveCenter} darkMode={darkMode} />
            <QuickAction icon={FolderOpen} label="Open Files" onClick={() => ws.openFiles()} color={COLORS.files} darkMode={darkMode} />
            <QuickAction icon={Cuboid} label="Model Manager" onClick={() => ws.openModel()} color={COLORS.model} darkMode={darkMode} />
            <QuickAction icon={Plus} label="Create Entity" onClick={() => ws.openGraph()} color={COLORS.success} darkMode={darkMode} />
            <QuickAction icon={Sparkles} label="Ask AI" onClick={() => ws.togglePanel('ai')} color={COLORS.aiStudio} darkMode={darkMode} />
          </div>
        </section>

        {events.length > 0 && (
          <section>
            <SectionHead title="Recent Activity" icon={Activity}
              action={{ label: 'View all', onClick: () => ws.openGraph() }}
              darkMode={darkMode} />
            <div className={`${s.activityBox} ${dm(darkMode)}`}>
              {events.map((ev, i) => (
                <ActivityItem key={ev.id || i} event={ev} darkMode={darkMode} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
    </div>
  );
}