// Shared types for the Action Types manager / list.
//
// Mirrors the `action_types` table (see
// supabase/migrations/20260506_workspaces_action_types.sql) + an optional
// joined `target_object_type` carried by the /api/actiontypes GET so the
// list can render the target row without a second round-trip.

export type ActionKind =
  | 'object'
  | 'link'
  | 'connector'
  | 'function'
  | 'webhook'
  | 'interface'
  | 'notification';

export type ActionStatus = 'active' | 'draft' | 'archived';

export interface TargetObjectTypeRef {
  id: string;
  name: string;
  color: string;
  icon: string;
  status?: string;
}

export interface TargetLinkTypeRef {
  id: string;
  name: string;
}

export interface ActionTypeRecord {
  id: string;
  kind: ActionKind;
  operation: string;

  target_object_type_id: string | null;
  target_link_type_id: string | null;

  name: string;
  description: string;
  icon: string;
  color: string;
  status: ActionStatus;

  config: Record<string, any>;
  submission: Record<string, any>;
  metadata: Record<string, any>;

  // Fase 5 — expression cache (compilado/validado en save). Null si no hay exprs.
  expression_cache?: Record<string, any> | null;

  // Fase 8.5/8.7 — declarative wrapper contract (NOT NULL in DB, default 'reciprocal').
  // 8.7 añade `governed` (governance-only envelope sin mapping). Opcional
  // aquí para tolerar responses de endpoints pre-migration.
  contract?: 'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed';

  project_id: string | null;
  created_by: string | null;
  created_at: string;

  // Joined on read (optional — API enriches when the FK is set)
  target_object_type?: TargetObjectTypeRef | null;
  target_link_type?:   TargetLinkTypeRef   | null;
}
