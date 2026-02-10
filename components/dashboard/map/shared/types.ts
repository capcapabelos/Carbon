// components/dashboard/map/shared/types.ts

// ── Signals ──
export interface SignalData {
  id: string;
  source_id: string;
  source_table: string;
  summary: string | null;
  richness_score: number;
  category: string;
  status: string;
  processing_layer: string | null;
  extraction_confidence: number | null;
  created_at: string;
  entities: Record<string, any>;
  metadata: Record<string, any>;
}

export interface SourceNode {
  source_table: string;
  category: string;
  signal_count: number;
  avg_richness: number;
  statuses: Record<string, number>;
  last_updated: string;
  signals: SignalData[];
}

export interface Connection { from: string; to: string; shared_entity: string; count: number; }

// ── Objects ──
export interface ObjectData {
  id: string;
  type_id: string;
  name: string;
  description: string | null;
  category: string | null;
  confidence: number;
  source_count: number;
  properties: Record<string, any>;
  tags: string[];
  created_at: string;
  updated_at: string;
}

export interface ObjectLink {
  id: string;
  source_object_id: string;
  target_object_id: string;
  relationship_type: string;
  strength: number;
  source_name?: string;
  target_name?: string;
}

// ── Patterns ──
export interface PatternData {
  id: string;
  type: string;
  subtype: string | null;
  description: string;
  confidence: number;
  severity: string | null;
  status: string;
  metadata: Record<string, any>;
  created_at: string;
}

// ── Pipeline ──
export interface PipelineExecution {
  id: string;
  signal_id: string;
  layer: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  metadata: {
    perception?: string;
    reaction?: string;
    actions?: Array<{ cap: string; ok: boolean; ms: number }>;
    error?: string;
  };
}

export interface PipelineHealth {
  activeJobs: number;
  completedToday: number;
  failedToday: number;
  avgProcessingMs: number;
  lastActivity: string;
}

// ── Aggregate ──
export interface MapData { nodes: SourceNode[]; connections: Connection[]; total_signals: number; total_sources: number; }
export interface GraphData { objects: ObjectData[]; links: ObjectLink[]; patterns: PatternData[]; }

// ── Action Tiers (Human-in-the-loop) ──
export type ActionTier = 0 | 1 | 2 | 3;
export interface PendingAction {
  id: string;
  tier: ActionTier;
  type: string;
  description: string;
  reasoning: string;
  created_at: string;
  status: 'pending' | 'approved' | 'rejected' | 'auto';
  metadata: Record<string, any>;
}

// ── Panels that can overlay any view ──
export type PanelId = 'object-detail' | 'signal-detail' | 'pattern-detail' | 'reasoning' | 'actions' | 'terminal' | null;

export interface PanelState {
  id: PanelId;
  data?: any;
}