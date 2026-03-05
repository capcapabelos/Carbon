// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-scaffolder.ts — Snippet Scaffold Engine v1.1
// ═══════════════════════════════════════════════════════════════════
//
// v1.1: Folders always amber. Only snippet icons get semantic colors.
//       Added sibling snippet names to metadata for cross-referencing.
//       Added buildSnippetIntroduction() for auto-introduction.

import { logger } from '@/lib/logger';
import type { CanvasScopeSnapshot, CanvasPulse, ScopeType } from '@/lib/neo4j/canvas-graph';

// ════════════════════════════════════════════════════════════════
// TYPES
// ════════════════════════════════════════════════════════════════

interface PlannedFolder { name: string; icon: string | null; color: string | null; purpose: string; children: PlannedSnippet[]; }
interface PlannedSnippet { name: string; icon: string | null; color: string | null; metadata: SnippetScaffoldMeta; }

export interface SnippetScaffoldMeta {
  description: string;
  category: 'overview' | 'entity_profile' | 'relationship' | 'investigation' | 'monitoring' | 'action';
  focusEntities: string[];
  relatedEntities: string[];
  ambientEntities: string[];
  reason: string;
  suggestedPrompt: string;
  sourcePatterns: string[];
  autoPopulate: boolean;
  tags: string[];
  origin: 'scaffold';
  siblings?: string[];
}

export interface ScaffoldResult {
  foldersCreated: number; snippetsCreated: number; totalItems: number;
  structure: Array<{ folder: string; snippets: string[] }>; durationMs: number;
}

// ════════════════════════════════════════════════════════════════
// ICON + COLOR CONSTANTS
// ════════════════════════════════════════════════════════════════

const ICON_MAP = {
  overview: 'radar', entity: 'cube', relationship: 'graph',
  investigation: 'flask', monitoring: 'pulse', action: 'bolt',
  health: 'shield', quality: 'scope', workflow: 'workflow', report: 'report',
} as const;

/** Folders are ALWAYS warm amber — never semantic colors */
const FOLDER_COLOR = '#b45309';

/** Snippet icon colors — semantic, varies by context */
const SC = {
  focus: '#3b82f6', context: '#8b5cf6', health: '#22c55e', risk: '#ef4444',
  warning: '#f97316', neutral: '#94a3b8', relationship: '#14b8a6', action: '#eab308',
} as const;

// ════════════════════════════════════════════════════════════════
// MAIN ENTRY
// ════════════════════════════════════════════════════════════════

export async function scaffoldSnippets(
  canvasId: string, userId: string, scope: CanvasScopeSnapshot, pulse: CanvasPulse, lensId: string,
): Promise<ScaffoldResult> {
  const t0 = Date.now();

  // ── Idempotency: skip if snippets already exist for this canvas ──
  try {
    const { default: supabaseAdmin } = await import('@/lib/db/client');
    const { count } = await supabaseAdmin
      .from('ciro_snippets')
      .select('id', { count: 'exact', head: true })
      .eq('canvas_id', canvasId)
      .eq('user_id', userId)
      .eq('status', 'active');

    if (count && count > 0) {
      logger.info({ canvasId, existingCount: count }, '📁 [Scaffolder] Snippets already exist — skipping');
      return { foldersCreated: 0, snippetsCreated: 0, totalItems: 0, structure: [], durationMs: Date.now() - t0 };
    }
  } catch (err) {
    logger.warn({ canvasId, err }, '📁 [Scaffolder] Idempotency check failed — proceeding');
  }

  let lensProjection: any = null;
  let detectedPatterns: any[] = [];

  try {
    const { projectLens } = await import('@/lib/neo4j/graph-lens');
    lensProjection = await projectLens(userId, lensId);
  } catch (err) { logger.warn({ canvasId, err }, '📁 [Scaffolder] Lens projection failed'); }

  try {
    const { buildLiveContext } = await import('@/lib/neo4j/canvas-intelligence');
    const intel = await buildLiveContext(userId, canvasId);
    if (intel) {
      const { detectPatterns } = await import('@/lib/neo4j/pattern-detector');
      detectedPatterns = detectPatterns(intel).patterns;
    }
  } catch (err) { logger.warn({ canvasId, err }, '📁 [Scaffolder] Pattern detection failed'); }

  const plan = planStructure(scope, pulse, lensProjection, detectedPatterns);
  for (const folder of plan) {
    const siblingNames = folder.children.map(c => c.name);
    for (const child of folder.children) child.metadata.siblings = siblingNames.filter(n => n !== child.name);
  }
  const result = await createInSupabase(canvasId, userId, plan);
  logger.info({ canvasId, folders: result.foldersCreated, snippets: result.snippetsCreated, durationMs: Date.now() - t0 }, '📁 [Scaffolder] Done');
  return { ...result, durationMs: Date.now() - t0 };
}

// ════════════════════════════════════════════════════════════════
// PLANNING — deterministic, zero LLM
// ════════════════════════════════════════════════════════════════

function planStructure(scope: CanvasScopeSnapshot, pulse: CanvasPulse, projection: any | null, patterns: any[]): PlannedFolder[] {
  const folders: PlannedFolder[] = [];
  const allTypeNames = [...scope.focusTypes.map(t => t.name), ...scope.contextTypes.map(t => t.name)];

  // ── Overview ──
  const overviewSnippets: PlannedSnippet[] = [{
    name: 'Canvas Overview', icon: ICON_MAP.overview, color: SC.focus,
    metadata: { description: `Overview of ${allTypeNames.length} entity types with ${pulse.objectCount.toLocaleString()} total objects`, category: 'overview', focusEntities: allTypeNames, relatedEntities: [], ambientEntities: [], reason: 'Root-level awareness of the entire canvas scope', suggestedPrompt: 'Give me an overview of this data workspace. What are the key entities, how healthy are they, and what should I focus on first?', sourcePatterns: [], autoPopulate: true, tags: ['overview', 'health', 'scope'], origin: 'scaffold' },
  }];
  if (projection?.narrative) {
    overviewSnippets.push({ name: 'Intelligence Briefing', icon: ICON_MAP.report, color: SC.neutral,
      metadata: { description: 'AI-synthesized briefing on current data state', category: 'overview', focusEntities: allTypeNames, relatedEntities: [], ambientEntities: [], reason: 'Lens narrative available', suggestedPrompt: 'What are the most important things I should know about my data right now?', sourcePatterns: [], autoPopulate: false, tags: ['briefing', 'narrative'], origin: 'scaffold' },
    });
  }
  folders.push({ name: 'Overview', icon: null, color: FOLDER_COLOR, purpose: 'Global awareness and strategic view', children: overviewSnippets });

  // ── Entity Profiles (focus types) ──
  for (const ft of scope.focusTypes) {
    const related = findRelatedContext(ft, scope, projection);
    const relNames = related.map(t => t.name);
    const ambNames = allTypeNames.filter(n => n !== ft.name && !relNames.includes(n));
    const anos = scope.anomalies.filter(a => a.parentTypeName === ft.name);
    const segs = scope.segments.filter(s => s.parentTypeName === ft.name);
    const hc = ft.healthScore < 0.4 ? SC.risk : ft.healthScore < 0.7 ? SC.warning : SC.health;
    const children: PlannedSnippet[] = [{
      name: `${ft.name} Profile`, icon: ICON_MAP.entity, color: hc,
      metadata: { description: `${ft.objects.toLocaleString()} records, ${(ft.healthScore*100).toFixed(0)}% health, ${anos.length} anomalies`, category: 'entity_profile', focusEntities: [ft.name], relatedEntities: relNames, ambientEntities: ambNames, reason: `Focus entity with ${ft.objects} objects`, suggestedPrompt: `Tell me everything about ${ft.name}. Health, anomalies, key segments?`, sourcePatterns: [], autoPopulate: true, tags: ['entity', 'profile', ft.name.toLowerCase()], origin: 'scaffold' },
    }];
    const critAno = anos.filter(a => a.severity === 'critical' || a.severity === 'high');
    if (critAno.length > 0) {
      children.push({ name: `${ft.name} Quality Issues`, icon: ICON_MAP.health, color: SC.risk,
        metadata: { description: `${critAno.length} critical/high anomalies`, category: 'investigation', focusEntities: [ft.name], relatedEntities: relNames, ambientEntities: ambNames, reason: `${critAno.length} high-severity anomalies`, suggestedPrompt: `Diagnose critical issues in ${ft.name}. Root causes and fixes?`, sourcePatterns: [], autoPopulate: false, tags: ['quality', 'anomalies', 'urgent'], origin: 'scaffold' },
      });
    }
    if (segs.length >= 2) {
      children.push({ name: `${ft.name} Segments`, icon: 'grid', color: SC.focus,
        metadata: { description: `${segs.length} segments: ${segs.slice(0,3).map(s=>s.name).join(', ')}`, category: 'entity_profile', focusEntities: [ft.name], relatedEntities: relNames, ambientEntities: ambNames, reason: `${segs.length} population segments`, suggestedPrompt: `Break down ${ft.name} by segments. Distribution and imbalances?`, sourcePatterns: [], autoPopulate: false, tags: ['segments', 'population'], origin: 'scaffold' },
      });
    }
    folders.push({ name: ft.name, icon: null, color: FOLDER_COLOR, purpose: `Deep analysis of ${ft.name}`, children });
  }

  // ── Context Entities ──
  if (scope.contextTypes.length > 0) {
    const children: PlannedSnippet[] = scope.contextTypes.slice(0, 8).map(ct => {
      const hasCrit = scope.anomalies.some(a => a.parentTypeName === ct.name && (a.severity === 'critical' || a.severity === 'high'));
      return { name: ct.name, icon: ICON_MAP.entity, color: hasCrit ? SC.warning : SC.context,
        metadata: { description: `${ct.objects.toLocaleString()} records, ${(ct.healthScore*100).toFixed(0)}% health`, category: 'entity_profile' as const, focusEntities: [ct.name], relatedEntities: scope.focusTypes.map(t=>t.name), ambientEntities: allTypeNames.filter(n=>n!==ct.name), reason: 'Context entity', suggestedPrompt: `How is ${ct.name} doing? Relationship to focus entities?`, sourcePatterns: [], autoPopulate: false, tags: ['context', 'entity'], origin: 'scaffold' as const },
      };
    });
    if (children.length > 0) folders.push({ name: 'Context Entities', icon: null, color: FOLDER_COLOR, purpose: 'Connected context types', children });
  }

  // ── Connections ──
  if (projection?.connections?.length > 0) {
    const seen = new Set<string>();
    const children: PlannedSnippet[] = [];
    for (const conn of projection.connections.slice(0, 6)) {
      const key = [conn.fromType, conn.toType].sort().join('↔');
      if (seen.has(key)) continue; seen.add(key);
      children.push({ name: `${conn.fromType} ↔ ${conn.toType}`, icon: ICON_MAP.relationship, color: SC.relationship,
        metadata: { description: `${conn.relType}: ${conn.meaning || 'connected'}`, category: 'relationship', focusEntities: [conn.fromType, conn.toType], relatedEntities: allTypeNames.filter(n => n !== conn.fromType && n !== conn.toType), ambientEntities: [], reason: `Relationship: ${conn.relType}`, suggestedPrompt: `Analyze the relationship between ${conn.fromType} and ${conn.toType}. Data flow and integrity?`, sourcePatterns: [], autoPopulate: false, tags: ['relationship'], origin: 'scaffold' },
      });
    }
    if (children.length > 0) folders.push({ name: 'Connections', icon: null, color: FOLDER_COLOR, purpose: 'Relationships and data flows', children });
  }

  // ── Investigations ──
  const actionable = patterns.filter(p => (p.severity === 'critical' || p.severity === 'warning') && p.confidence > 0.6);
  if (actionable.length > 0) {
    const children: PlannedSnippet[] = [];
    const groups = groupPatternsByEntity(actionable);
    for (const [, entityPatterns] of groups.entries()) {
      if (children.length >= 5) break;
      const top = entityPatterns[0];
      const isCrit = entityPatterns.some(p => p.severity === 'critical');
      children.push({ name: top.title.length > 40 ? top.title.slice(0, 37) + '…' : top.title, icon: ICON_MAP.investigation, color: isCrit ? SC.risk : SC.warning,
        metadata: { description: `${entityPatterns.length} pattern(s)`, category: 'investigation', focusEntities: entityPatterns.flatMap(p => p.affectedEntities.filter((e:any) => e.type === 'ObjectType').map((e:any) => e.name)), relatedEntities: [], ambientEntities: allTypeNames, reason: top.description, suggestedPrompt: `Investigate: ${top.title}. Root cause and fix?`, sourcePatterns: entityPatterns.map(p => p.patternId), autoPopulate: false, tags: ['investigation', 'pattern', top.severity], origin: 'scaffold' },
      });
    }
    if (children.length > 0) folders.push({ name: 'Investigations', icon: null, color: FOLDER_COLOR, purpose: 'Detected patterns needing investigation', children });
  }

  // ── Monitoring ──
  if (pulse.health < 0.7 || pulse.anomalyCount > 3 || pulse.driftScore > 0.15) {
    const children: PlannedSnippet[] = [{
      name: 'Health Dashboard', icon: ICON_MAP.monitoring, color: pulse.health < 0.5 ? SC.risk : SC.health,
      metadata: { description: `Health: ${(pulse.health*100).toFixed(0)}%, Risk: ${(pulse.risk*100).toFixed(0)}%, Drift: ${(pulse.driftScore*100).toFixed(0)}%`, category: 'monitoring', focusEntities: allTypeNames, relatedEntities: [], ambientEntities: [], reason: `Health at ${(pulse.health*100).toFixed(0)}%`, suggestedPrompt: 'Run a full health check. What changed, what is the trend, what needs attention?', sourcePatterns: [], autoPopulate: true, tags: ['monitoring', 'health', 'dashboard'], origin: 'scaffold' },
    }];
    for (const ft of scope.focusTypes.filter(t => t.healthScore < 0.6)) {
      children.push({ name: `Monitor: ${ft.name}`, icon: ICON_MAP.monitoring, color: SC.risk,
        metadata: { description: `Health: ${(ft.healthScore*100).toFixed(0)}%`, category: 'monitoring', focusEntities: [ft.name], relatedEntities: scope.focusTypes.filter(t=>t.name!==ft.name).map(t=>t.name), ambientEntities: scope.contextTypes.map(t=>t.name), reason: `${ft.name} below 60%`, suggestedPrompt: `Latest on ${ft.name}? Health improved? What's still broken?`, sourcePatterns: [], autoPopulate: false, tags: ['monitoring', 'entity'], origin: 'scaffold' },
      });
    }
    folders.push({ name: 'Monitoring', icon: null, color: FOLDER_COLOR, purpose: 'Health tracking and drift detection', children });
  }

  return folders;
}

// ════════════════════════════════════════════════════════════════
// SUPABASE CREATION
// ════════════════════════════════════════════════════════════════

async function createInSupabase(canvasId: string, userId: string, plan: PlannedFolder[]): Promise<ScaffoldResult> {
  const { default: supabaseAdmin } = await import('@/lib/db/client');
  let foldersCreated = 0, snippetsCreated = 0;
  const structure: Array<{ folder: string; snippets: string[] }> = [];

  for (let fi = 0; fi < plan.length; fi++) {
    const folder = plan[fi];
    const { data: folderRow, error: folderErr } = await supabaseAdmin.from('ciro_snippets').insert({
      user_id: userId, canvas_id: canvasId, parent_id: null, type: 'folder',
      name: folder.name, icon: folder.icon, color: folder.color, session_id: null,
      status: 'active', pinned: fi === 0, sort_order: fi,
      metadata: { purpose: folder.purpose, origin: 'scaffold' },
    }).select('id').single();
    if (folderErr || !folderRow) { logger.warn({ canvasId, folder: folder.name, error: folderErr }, '📁 [Scaffolder] Folder failed'); continue; }
    foldersCreated++;
    const names: string[] = [];
    for (let si = 0; si < folder.children.length; si++) {
      const s = folder.children[si];
      const { error: sErr } = await supabaseAdmin.from('ciro_snippets').insert({
        user_id: userId, canvas_id: canvasId, parent_id: folderRow.id, type: 'snippet',
        name: s.name, icon: s.icon, color: s.color, session_id: null,
        status: 'active', pinned: s.metadata.autoPopulate, sort_order: si,
        metadata: s.metadata,
      }).select('id').single();
      if (!sErr) { snippetsCreated++; names.push(s.name); }
    }
    structure.push({ folder: folder.name, snippets: names });
  }
  return { foldersCreated, snippetsCreated, totalItems: foldersCreated + snippetsCreated, structure, durationMs: 0 };
}

// ════════════════════════════════════════════════════════════════
// INTRODUCTION BUILDER
// ════════════════════════════════════════════════════════════════

/**
 * Build the hidden prompt that Ciro uses to auto-introduce a snippet.
 * Sent as the first message when user enters an empty scaffolded snippet.
 */
export function buildSnippetIntroduction(
  snippetMeta: SnippetScaffoldMeta,
  snippetName: string,
  folderName?: string,
): string {
  const p: string[] = [];
  p.push(`[SNIPPET_INTRODUCTION]`);
  p.push(`You are introducing yourself in the context of snippet "${snippetName}".`);
  if (folderName) p.push(`This snippet lives in the "${folderName}" folder.`);
  p.push(`\nPURPOSE: ${snippetMeta.description}`);
  p.push(`CATEGORY: ${snippetMeta.category}`);
  p.push(`WHY IT EXISTS: ${snippetMeta.reason}`);
  if (snippetMeta.focusEntities.length > 0)
    p.push(`\nFOCUS ENTITIES (deep knowledge): ${snippetMeta.focusEntities.join(', ')}`);
  if (snippetMeta.relatedEntities.length > 0)
    p.push(`RELATED ENTITIES (good awareness): ${snippetMeta.relatedEntities.join(', ')}`);
  if (snippetMeta.ambientEntities.length > 0)
    p.push(`AMBIENT (diffuse): ${snippetMeta.ambientEntities.slice(0, 5).join(', ')}${snippetMeta.ambientEntities.length > 5 ? ` (+${snippetMeta.ambientEntities.length - 5} more)` : ''}`);
  if (snippetMeta.siblings?.length)
    p.push(`\nSIBLING SNIPPETS (same folder): ${snippetMeta.siblings.join(', ')}\nMention how this snippet relates to or complements its siblings.`);
  if (snippetMeta.sourcePatterns.length > 0)
    p.push(`\nDETECTED PATTERNS: ${snippetMeta.sourcePatterns.join(', ')}`);
  p.push(`\nINSTRUCTIONS:`);
  p.push(`- Introduce this snippet as a focused workspace.`);
  p.push(`- Show what you can see about the focus entities (health, anomalies, key metrics).`);
  p.push(`- Mention 1-2 horizons: what could be explored, improved, or investigated.`);
  p.push(`- Reference sibling snippets if any — show how this connects to the bigger picture.`);
  p.push(`- Keep it concise: 3-5 short paragraphs. Warm but substantive.`);
  p.push(`- End with a concrete first action suggestion.`);
  p.push(`- Do NOT ask "how can I help" — show what you already know and recommend.`);
  return p.join('\n');
}

// ════════════════════════════════════════════════════════════════
// HELPERS
// ════════════════════════════════════════════════════════════════

function findRelatedContext(ft: ScopeType, scope: CanvasScopeSnapshot, proj: any | null): ScopeType[] {
  if (!proj?.connections) return scope.contextTypes.slice(0, 3);
  const names = new Set<string>();
  for (const c of proj.connections) {
    if (c.fromType === ft.name) names.add(c.toType);
    if (c.toType === ft.name) names.add(c.fromType);
  }
  return scope.contextTypes.filter(t => names.has(t.name));
}

function groupPatternsByEntity(patterns: any[]): Map<string, any[]> {
  const g = new Map<string, any[]>();
  for (const p of patterns) {
    const e = p.affectedEntities?.find((e: any) => e.type === 'ObjectType')?.name || 'global';
    if (!g.has(e)) g.set(e, []);
    g.get(e)!.push(p);
  }
  for (const [, pats] of g) pats.sort((a: any, b: any) => (b.impact * b.confidence) - (a.impact * a.confidence));
  return g;
}