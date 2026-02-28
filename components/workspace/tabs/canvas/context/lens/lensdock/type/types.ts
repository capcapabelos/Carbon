// ═══════════════════════════════════════════════════════════════════
// lensdock/types.ts — Shared types for all Command Center sections
// ═══════════════════════════════════════════════════════════════════

export interface ScopeType {
  id: string;
  name: string;
  isPrimary: boolean;
  pinned: boolean;
  depth: string | null;       // per-type override (null = use lens default)
  healthScore: number;
  riskCategory: string;
  objectCount: number;
  hubScore: number;
  flowRole: string;
}

export interface ScopeData {
  name: string;
  depth: string;
  purpose: string;
  types: ScopeType[];
}

export interface ExpansionSuggestion {
  typeId: string;
  typeName: string;
  reason: string;
  strength: number;
  relationType: string;
  sourceTypeName: string;
  metrics: {
    objects: number;
    healthScore: number;
    hubScore: number;
    riskCategory: string;
  };
}

export interface DiffChange {
  type: string;
  typeName: string;
  typeId: string;
  description: string;
  severity: 'info' | 'warning' | 'critical';
  before?: number | string;
  after?: number | string;
}

export interface AIEvaluation {
  id: string;
  patternName: string;
  level: 'observation' | 'recommendation' | 'proposal';
  title: string;
  insight: string;
  reasoning?: string;
  suggestedActions?: Array<{
    actionId: string;
    description: string;
    nodeName: string;
    domain: string;
    automatable: boolean;
    complexity: string;
  }>;
  score: number;
  confidence: number;
  impact: number;
  urgency: number;
  automatable: boolean;
  displayRank: number;
  status: string;
  recurrenceCount?: number;
  createdAt: string;
}

export type DockTab = 'scope' | 'expand' | 'changes' | 'intelligence' | 'graph';

// ── Graph types ──
export interface GraphNode {
  id: string;
  label: string;
  type: 'ObjectType' | 'Segment' | 'Anomaly' | 'LinkPattern' | 'Canvas' | 'Lens' | 'CapabilityDomain' | 'ActionSignature' | 'DataSource' | 'CrossBridge';
  healthScore?: number;
  riskCategory?: string;
  objectCount?: number;
  hubScore?: number;
  flowRole?: string;
  isPrimary?: boolean;
  // Force simulation fields
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  type: string;
  label?: string;
  weight?: number;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

// ── Helpers ──
export function formatNum(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
  return n.toLocaleString();
}