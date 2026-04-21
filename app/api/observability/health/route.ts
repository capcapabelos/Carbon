// ═══════════════════════════════════════════════════════════════════
// app/api/observability/health/route.ts
//
// Fase 0.8 + Fase 2.7 — Dashboard-ready health endpoint.
//
// Expone métricas agregadas del subsistema de observabilidad:
//   · volumen de eventos recientes (24h, 1h, 5m)
//   · conteo de errores en ventanas móviles
//   · lost events del proceso actual (in-memory counter del logger)
//   · ejecuciones en curso (sin execution.completed / .failed aún)
//
// Fase 2.7 — métricas de idempotencia:
//   · dedupe_rate_24h    → % de replays sobre total attempts (nuevas + replays)
//   · distinct_keys_24h  → entropía: keys únicos vs ejecuciones armadas
//   · top_replayed_24h   → top 10 keys con más hits (diagnóstico de retries
//                          excesivos, posibles bugs de reintentos en clientes)
//
// Uso típico:
//   curl /api/observability/health | jq
//
// NO es un endpoint /health para load balancers — ese debe ser un ping
// ligero separado. Este es un dashboard para SREs del producto.
// ═══════════════════════════════════════════════════════════════════

import { NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getLostEventCount } from '@/lib/observability';

export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const now = Date.now();
  const t5m  = new Date(now - 5  * 60 * 1000).toISOString();
  const t1h  = new Date(now - 60 * 60 * 1000).toISOString();
  const t24h = new Date(now - 24 * 60 * 60 * 1000).toISOString();

  try {
    const [
      total24h, total1h, total5m,
      errors1h,
      inflight,
      idempotency,
      permissions,
      expressions,
      chains,
    ] = await Promise.all([
      countEvents({ since: t24h }),
      countEvents({ since: t1h }),
      countEvents({ since: t5m }),
      countEvents({ since: t1h, level: 'error' }),
      countInflightExecutions(),
      computeIdempotencyHealth({ since24h: t24h }),
      computePermissionsHealth({ since24h: t24h }),
      computeExpressionsHealth({ since24h: t24h }),
      computeChainsHealth({ since24h: t24h }),
    ]);

    return NextResponse.json({
      observability: {
        version: 5,   // Fase 6.10 — bloque chains añadido
        generatedAt: new Date().toISOString(),

        events: {
          windows: {
            '24h': total24h,
            '1h':  total1h,
            '5m':  total5m,
          },
          errorsLastHour: errors1h,
        },

        executions: {
          inflight,
        },

        idempotency,

        permissions,

        expressions,

        chains,

        process: {
          lostEventsSinceBoot: getLostEventCount(),
          // Nota: este counter es per-process. En producción serverless
          // será siempre 0 o bajo. En workers long-lived refleja la
          // salud real del flush batch al DB.
        },
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'internal' }, { status: 500 });
  }
}

// ── Helpers ────────────────────────────────────────────────────────

async function countEvents(opts: { since: string; level?: string }): Promise<number> {
  let q = supabaseRLS
    .from('action_type_events')
    .select('*', { count: 'exact', head: true })
    .gte('ts', opts.since);

  if (opts.level) q = q.eq('level', opts.level);

  const { count, error } = await q;
  if (error) throw new Error(`count events: ${error.message}`);
  return count ?? 0;
}

async function countInflightExecutions(): Promise<number> {
  // Heurística: creada hace <1h, sin duration_ms (nunca se cerró).
  // Ejecuciones más viejas que 1h sin cerrar son zombies — las
  // ignoramos aquí (Fase 1 las limpia con GC explícito).
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const { count, error } = await supabaseRLS
    .from('action_type_executions')
    .select('*', { count: 'exact', head: true })
    .gte('created_at', oneHourAgo)
    .eq('duration_ms', 0);

  if (error) throw new Error(`count inflight: ${error.message}`);
  return count ?? 0;
}

// ══════════════════════════════════════════════════════════════════
//  Idempotency health block — Fase 2.7
// ══════════════════════════════════════════════════════════════════

interface IdempotencyHealth {
  window: '24h';
  armedExecutions:   number;      // ejecuciones con idempotency_key activo en la ventana
  distinctKeys:      number;      // keys únicos emitidos en la ventana
  hits:              number;      // total events idempotency.hit en la ventana
  attempts:          number;      // armedExecutions + hits (lo que el cliente intentó correr)
  dedupeRatePct:     number;      // hits / attempts * 100
  entropyPct:        number;      // distinctKeys / armedExecutions * 100 (100% = cada key es único)
  topReplayed: Array<{
    idempotencyKey:       string;
    originalExecutionId:  string | null;
    hits:                 number;
    lastHitAt:            string | null;
  }>;
}

async function computeIdempotencyHealth(opts: { since24h: string }): Promise<IdempotencyHealth> {
  // 1. Ejecuciones armadas en la ventana: distinct idempotency_keys + count.
  // Traemos las filas y agregamos en memoria (PostgREST no soporta
  // DISTINCT+GROUP nativamente sin RPC). Volumen esperado < 10k/24h en
  // régimen normal; razonable para un endpoint de diagnóstico.
  const { data: armedRows, error: armedErr } = await supabaseRLS
    .from('action_type_executions')
    .select('idempotency_key, id')
    .gte('created_at', opts.since24h)
    .not('idempotency_key', 'is', null);

  if (armedErr) throw new Error(`idempotency armed: ${armedErr.message}`);

  const armed = armedRows ?? [];
  const distinctKeySet = new Set<string>();
  const rowIdByKey = new Map<string, string>();
  for (const r of armed) {
    if (r.idempotency_key) {
      distinctKeySet.add(r.idempotency_key);
      if (!rowIdByKey.has(r.idempotency_key)) rowIdByKey.set(r.idempotency_key, r.id);
    }
  }
  const armedExecutions = armed.length;
  const distinctKeys    = distinctKeySet.size;

  // 2. Hits en la ventana: events phase='idempotency.hit'. Cada event
  // trae en payload.idempotencyKey y ts; lo agrupamos por key para el
  // ranking Top-10.
  const { data: hitRows, error: hitsErr } = await supabaseRLS
    .from('action_type_events')
    .select('payload, ts, execution_id')
    .eq('phase', 'idempotency.hit')
    .gte('ts', opts.since24h);

  if (hitsErr) throw new Error(`idempotency hits: ${hitsErr.message}`);

  const hitsByKey = new Map<string, { count: number; lastTs: string; originalExecutionId: string | null }>();
  for (const r of hitRows ?? []) {
    const payload = (r as any).payload ?? {};
    const key = typeof payload.idempotencyKey === 'string' ? payload.idempotencyKey : null;
    if (!key) continue;
    const existing = hitsByKey.get(key);
    if (!existing) {
      hitsByKey.set(key, {
        count: 1,
        lastTs: (r as any).ts,
        originalExecutionId: (r as any).execution_id ?? null,
      });
    } else {
      existing.count += 1;
      if ((r as any).ts > existing.lastTs) existing.lastTs = (r as any).ts;
    }
  }
  const hits = Array.from(hitsByKey.values()).reduce((acc, v) => acc + v.count, 0);

  // 3. Ratios.
  const attempts      = armedExecutions + hits;
  const dedupeRatePct = attempts > 0            ? Math.round((hits / attempts) * 100) : 0;
  const entropyPct    = armedExecutions > 0     ? Math.round((distinctKeys / armedExecutions) * 100) : 0;

  // 4. Top-10 keys replayados.
  const topReplayed = Array.from(hitsByKey.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 10)
    .map(([key, info]) => ({
      idempotencyKey:       key,
      originalExecutionId:  info.originalExecutionId,
      hits:                 info.count,
      lastHitAt:            info.lastTs,
    }));

  return {
    window: '24h',
    armedExecutions,
    distinctKeys,
    hits,
    attempts,
    dedupeRatePct,
    entropyPct,
    topReplayed,
  };
}

// ══════════════════════════════════════════════════════════════════
//  Permissions health block — Fase 4.8
// ══════════════════════════════════════════════════════════════════
//
// Agrega denials del último 24h:
//   · deniedCount          → total de ejecuciones rechazadas por el guard
//   · deniedRatePct        → denied / total executions * 100
//   · topDeniedReasons     → breakdown por reason canónica
//   · deniedByActionType   → top 5 action_types con más denials
//   · recentDenials        → últimos 10 para diagnóstico rápido
//
// Útil para SREs: si deniedRatePct sube bruscamente, algo cambió
// (permisos revocados, bug de cliente, misconfig de submission).

interface PermissionsHealth {
  window: '24h';
  deniedCount:        number;
  totalExecutions:    number;
  deniedRatePct:      number;
  topDeniedReasons: Array<{ reason: string; count: number }>;
  deniedByActionType: Array<{ actionTypeId: string; count: number }>;
  recentDenials: Array<{
    executionId:  string;
    actionTypeId: string;
    executedBy:   string | null;
    reason:       string | null;
    matchedRule:  string | null;
    createdAt:    string;
  }>;
}

async function computePermissionsHealth(opts: { since24h: string }): Promise<PermissionsHealth> {
  // 1. Total de ejecuciones en la ventana (para computar ratio).
  const { count: totalExecutions, error: totalErr } = await supabaseRLS
    .from('action_type_executions')
    .select('*', { count: 'exact', head: true })
    .gte('created_at', opts.since24h);

  if (totalErr) throw new Error(`permissions total: ${totalErr.message}`);

  // 2. Denial rows: solo las que nos interesan.
  const { data: denialRows, error: denialErr } = await supabaseRLS
    .from('action_type_executions')
    .select('id, action_type_id, executed_by, denial_context, created_at')
    .gte('created_at', opts.since24h)
    .eq('error_code', 'PERMISSION_DENIED')
    .order('created_at', { ascending: false });

  if (denialErr) throw new Error(`permissions denials: ${denialErr.message}`);

  const rows = denialRows ?? [];
  const deniedCount = rows.length;

  // 3. Reason breakdown (desde denial_context.reason).
  const reasonCounts = new Map<string, number>();
  for (const r of rows) {
    const reason = ((r as any).denial_context?.reason as string | undefined) ?? 'UNKNOWN';
    reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
  }
  const topDeniedReasons = Array.from(reasonCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => ({ reason, count }));

  // 4. Breakdown por action_type (top 5).
  const atCounts = new Map<string, number>();
  for (const r of rows) {
    const at = (r as any).action_type_id as string;
    atCounts.set(at, (atCounts.get(at) ?? 0) + 1);
  }
  const deniedByActionType = Array.from(atCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([actionTypeId, count]) => ({ actionTypeId, count }));

  // 5. Últimos 10 denials para diagnóstico inmediato.
  const recentDenials = rows.slice(0, 10).map(r => ({
    executionId:  (r as any).id,
    actionTypeId: (r as any).action_type_id,
    executedBy:   (r as any).executed_by ?? null,
    reason:       ((r as any).denial_context?.reason       as string | undefined) ?? null,
    matchedRule:  ((r as any).denial_context?.matchedRule as string | undefined) ?? null,
    createdAt:    (r as any).created_at,
  }));

  const totalExec = totalExecutions ?? 0;
  const deniedRatePct = totalExec > 0 ? Math.round((deniedCount / totalExec) * 100) : 0;

  return {
    window:          '24h',
    deniedCount,
    totalExecutions: totalExec,
    deniedRatePct,
    topDeniedReasons,
    deniedByActionType,
    recentDenials,
  };
}

// ══════════════════════════════════════════════════════════════════
//  Expressions health block — Fase 5.9
// ══════════════════════════════════════════════════════════════════
//
// Agrega eval de expressions JSONata del último 24h:
//   · evalCount / successCount / errorCount / timeoutCount
//   · avgMs / p50Ms / p95Ms / maxMs (aprox, sobre totalMs per-run)
//   · topSlowestRuns    — top 10 executions con mayor totalMs
//   · brokenActionTypes — count de action_types con brokenCount>0 en cache
//
// Indexes utilizados (migración 20260526):
//   · idx_action_type_executions_expression_totalms (parcial, DESC totalMs)
//   · idx_action_type_executions_expression_errors  (parcial, error>0 OR timeout>0)

interface ExpressionsHealth {
  window: '24h';
  evalCount:     number;
  successCount:  number;
  errorCount:    number;
  timeoutCount:  number;
  avgMs:         number;
  p50Ms:         number;
  p95Ms:         number;
  maxMs:         number;
  topSlowestRuns: Array<{
    executionId: string;
    actionTypeId: string;
    totalMs:     number;
    evalCount:   number;
    errorCount:  number;
    createdAt:   string;
  }>;
  brokenActionTypes: number;
}

async function computeExpressionsHealth(opts: { since24h: string }): Promise<ExpressionsHealth> {
  // 1. Runs con expression_trace en ventana 24h.
  //    Traemos filas y agregamos client-side (volumen esperado < 10k/24h).
  const { data: runs, error: runsErr } = await supabaseRLS
    .from('action_type_executions')
    .select('id, action_type_id, expression_trace, created_at')
    .gte('created_at', opts.since24h)
    .not('expression_trace', 'is', null);

  if (runsErr) throw new Error(`expressions runs: ${runsErr.message}`);

  let evalCount    = 0;
  let successCount = 0;
  let errorCount   = 0;
  let timeoutCount = 0;

  const totalMsPerRun: Array<{
    executionId: string;
    actionTypeId: string;
    totalMs:     number;
    evalCount:   number;
    errorCount:  number;
    createdAt:   string;
  }> = [];

  for (const r of runs ?? []) {
    const trace = (r as any).expression_trace as Record<string, any> | null;
    if (!trace) continue;

    const ec = Number(trace.evalCount    ?? 0);
    const sc = Number(trace.successCount ?? 0);
    const er = Number(trace.errorCount   ?? 0);
    const tc = Number(trace.timeoutCount ?? 0);
    const ms = Number(trace.totalMs      ?? 0);

    evalCount    += ec;
    successCount += sc;
    errorCount   += er;
    timeoutCount += tc;

    if (ec > 0) {
      totalMsPerRun.push({
        executionId:  (r as any).id,
        actionTypeId: (r as any).action_type_id,
        totalMs:      ms,
        evalCount:    ec,
        errorCount:   er,
        createdAt:    (r as any).created_at,
      });
    }
  }

  // 2. Percentiles aproximados (sobre totalMs per-run — NO per-eval,
  //    para mantener costo constante sin explotar el array).
  const sorted = totalMsPerRun.map(r => r.totalMs).sort((a, b) => a - b);
  const avgMs  = sorted.length > 0 ? Math.round(sorted.reduce((s, v) => s + v, 0) / sorted.length) : 0;
  const p50Ms  = percentile(sorted, 0.50);
  const p95Ms  = percentile(sorted, 0.95);
  const maxMs  = sorted.length > 0 ? sorted[sorted.length - 1] : 0;

  // 3. Top 10 slowest runs.
  const topSlowestRuns = [...totalMsPerRun]
    .sort((a, b) => b.totalMs - a.totalMs)
    .slice(0, 10);

  // 4. Broken action_types count (usa el índice parcial).
  const { count: brokenAts, error: brokenErr } = await supabaseRLS
    .from('action_types')
    .select('*', { count: 'exact', head: true })
    .not('expression_cache', 'is', null)
    .gt('expression_cache->>brokenCount', '0');

  if (brokenErr) throw new Error(`expressions broken ATs: ${brokenErr.message}`);

  return {
    window:       '24h',
    evalCount,
    successCount,
    errorCount,
    timeoutCount,
    avgMs,
    p50Ms,
    p95Ms,
    maxMs,
    topSlowestRuns,
    brokenActionTypes: brokenAts ?? 0,
  };
}

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(sortedAsc.length - 1, Math.floor(sortedAsc.length * p));
  return sortedAsc[idx];
}

// ══════════════════════════════════════════════════════════════════
//  Chains health block — Fase 6.10
// ══════════════════════════════════════════════════════════════════
//
// Señales operativas del paradigma de execution chains:
//   · totalRoots        — roots creados en 24h (depth=0)
//   · totalChainLinks   — chain links en 24h (depth>0)
//   · maxDepthObserved  — profundidad máxima real observada
//   · avgDepth          — promedio ponderado (solo sobre chain links)
//   · avgFanout         — hijos promedio por parent (sobre los que tuvieron hijos)
//   · depthHistogram    — distribución de depth
//   · loopBlocked       — cuántas veces el guard rechazó por ciclo
//   · maxDepthHits      — cuántas veces se llegó al cap de depth
//   · dispatcherMatched — cuántos events matchearon triggers
//   · dispatcherFanout  — cuántos downstream jobs se encolaron (sum)
//   · ontologyEvents    — cuántos ontology.changed events se emitieron
//   · topChainsBySize   — top 5 chains por #nodos (últimos 24h)

interface ChainsHealth {
  window: '24h';
  totalRoots:         number;
  totalChainLinks:    number;
  maxDepthObserved:   number;
  avgDepth:           number;
  avgFanout:          number;
  depthHistogram:     Record<number, number>;
  loopBlocked:        number;
  maxDepthHits:       number;
  dispatcherMatched:  number;
  dispatcherFanout:   number;
  ontologyEvents:     number;
  topChainsBySize: Array<{
    rootExecutionId: string;
    nodeCount:       number;
    maxDepth:        number;
  }>;
}

async function computeChainsHealth(opts: { since24h: string }): Promise<ChainsHealth> {
  // 1. Executions con upstream_execution_id != null ó depth > 0 → chain links.
  const { data: execs, error: execErr } = await supabaseRLS
    .from('action_type_executions')
    .select('id, root_execution_id, upstream_execution_id, depth, created_at')
    .gte('created_at', opts.since24h);

  if (execErr) throw new Error(`chains execs: ${execErr.message}`);

  const rows = execs ?? [];

  let totalRoots = 0;
  let totalChainLinks = 0;
  let maxDepthObserved = 0;
  let depthSum = 0;
  const depthHistogram: Record<number, number> = {};
  const bySize = new Map<string, { count: number; maxDepth: number }>();
  const childrenByParent = new Map<string, number>();

  for (const r of rows as any[]) {
    const d  = Number(r.depth ?? 0);
    const up = r.upstream_execution_id as string | null;
    const root = r.root_execution_id as string | null;

    if (!up || d === 0) {
      totalRoots += 1;
    } else {
      totalChainLinks += 1;
      depthSum += d;
      childrenByParent.set(up, (childrenByParent.get(up) ?? 0) + 1);
    }

    if (d > maxDepthObserved) maxDepthObserved = d;
    depthHistogram[d] = (depthHistogram[d] ?? 0) + 1;

    if (root) {
      const s = bySize.get(root) ?? { count: 0, maxDepth: 0 };
      s.count += 1;
      if (d > s.maxDepth) s.maxDepth = d;
      bySize.set(root, s);
    }
  }

  const avgDepth  = totalChainLinks > 0 ? Math.round((depthSum / totalChainLinks) * 100) / 100 : 0;
  const avgFanout = childrenByParent.size > 0
    ? Math.round((Array.from(childrenByParent.values()).reduce((a, b) => a + b, 0) / childrenByParent.size) * 100) / 100
    : 0;

  // 2. Chain-related events en ventana 24h.
  const TRACKED = [
    'chain.loop_blocked',
    'chain.max_depth',
    'dispatcher.matched',
    'dispatcher.fanout',
    'ontology.changed',
  ];
  const { data: events, error: evErr } = await supabaseRLS
    .from('action_type_events')
    .select('phase, payload')
    .gte('ts', opts.since24h)
    .in('phase', TRACKED);

  if (evErr) throw new Error(`chains events: ${evErr.message}`);

  let loopBlocked = 0;
  let maxDepthHits = 0;
  let dispatcherMatched = 0;
  let dispatcherFanout = 0;   // sumamos "enqueued" del payload
  let ontologyEvents = 0;
  for (const e of events ?? []) {
    const phase = (e as any).phase as string;
    const payload = (e as any).payload ?? {};
    switch (phase) {
      case 'chain.loop_blocked':  loopBlocked += 1; break;
      case 'chain.max_depth':     maxDepthHits += 1; break;
      case 'dispatcher.matched':  dispatcherMatched += 1; break;
      case 'dispatcher.fanout':   dispatcherFanout += Number(payload.enqueued ?? 0); break;
      case 'ontology.changed':    ontologyEvents += 1; break;
    }
  }

  // 3. Top 5 chains by size (solo las que tienen ≥2 nodos).
  const topChainsBySize = Array.from(bySize.entries())
    .filter(([_, v]) => v.count >= 2)
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 5)
    .map(([rootExecutionId, v]) => ({
      rootExecutionId,
      nodeCount: v.count,
      maxDepth:  v.maxDepth,
    }));

  return {
    window: '24h',
    totalRoots,
    totalChainLinks,
    maxDepthObserved,
    avgDepth,
    avgFanout,
    depthHistogram,
    loopBlocked,
    maxDepthHits,
    dispatcherMatched,
    dispatcherFanout,
    ontologyEvents,
    topChainsBySize,
  };
}
