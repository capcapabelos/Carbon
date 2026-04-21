# Observability — Fase 0 (cerrada)

Subsistema de trazabilidad atómica para action types. W3C Trace Context-compatible, workspace-scoped, append-only.

## Arquitectura en 30 segundos

```
┌─────────────┐    __obsContext     ┌─────────────┐   BullMQ job     ┌─────────────┐
│   Canvas    │ ───────────────────▶│ ActionType  │ ───────────────▶ │   Worker    │
│   Worker    │  (serializeContext) │   Wrapper   │ (serializeCtx)   │ (Tier 3 BG) │
└─────────────┘                     └─────────────┘                  └─────────────┘
       │                                   │                                │
       │ (no emite, sólo root)             │ logEvent(ctx, phase, ...)      │ logEvent(ctx, ...)
       │                                   ▼                                ▼
       │                            ┌────────────────────────────────────────────┐
       │                            │           action_type_events               │
       └──────────── mismo rootTraceId ──▶  (append-only, particionado mensual)  │
                                    └────────────────────────────────────────────┘
```

## Los 3 tipos de IDs que importan

| Campo | Longitud | Rol |
|---|---|---|
| `traceId` | 32 hex | Identifica UNA ejecución end-to-end |
| `spanId` | 16 hex | Identifica UN span (fase) dentro de la ejecución |
| `rootTraceId` | 32 hex | Identifica UNA CADENA: canvas + N action types + M sub-ejecuciones futuras comparten éste |

Regla mental: `traceId = rootTraceId` en ejecución raíz. En chained (Fase 6 expandida), `traceId` es distinto por ejecución, `rootTraceId` une la cadena.

## Cómo leer un trace

**Todos los eventos de UNA ejecución:**
```sql
SELECT ts, phase, level, duration_ms, payload
FROM action_type_events
WHERE execution_id = '<uuid>'
ORDER BY ts ASC;
```

**Toda la cadena (canvas con N action types):**
```sql
SELECT e.execution_id, e.phase, e.ts, e.level, a.service, a.operation
FROM action_type_events e
JOIN action_type_executions a ON a.id = e.execution_id
WHERE e.root_trace_id = '<root_hex>'
ORDER BY e.ts ASC;
```

**Errores recientes:**
```sql
SELECT ts, phase, payload->>'error' AS error, action_type_id
FROM action_type_events
WHERE level = 'error' AND ts > now() - interval '1 hour'
ORDER BY ts DESC;
```

**UI equivalente**: `GET /api/actiontypes/executions/[id]/timeline` (waterfall pre-computado).

## Cómo emitir eventos (código nuevo)

```typescript
import { logEvent, measureSpan, childSpan } from '@/lib/observability';

// 1. Evento puntual
await logEvent(ctx, 'my_phase', 'info', { itemCount: 42 });

// 2. Span medido (emite .started + .completed/.failed con duration_ms)
const result = await measureSpan(ctx, 'my_operation', async (child) => {
  return doWork(child);
});

// 3. Span manual con child context
const child = childSpan(ctx);
await logEvent(child, 'my_phase.started');
// ...
await logEvent(child, 'my_phase.completed', 'info', {}, Date.now() - t0);
```

## Reglas de oro

1. **`execution.started` y `execution.completed/failed` son CRÍTICOS** — flush síncrono, nunca los omitas al principio/final del pipeline.
2. **`await flushPending()` antes de return** en API routes serverless. En workers long-lived el timer basta, pero llamarlo al final del job es best practice.
3. **Nunca throws al caller**. El logger tiene `try/catch` en toda función pública + fallback a pino. Si `logEvent` falla, tu ejecución sigue.
4. **Workspace scope**. El `ExecutionContext` lleva `workspaceId`, y la tabla lo enforce por RLS. Nunca cruces workspaces.
5. **Payload < 64 KB por evento**. Es JSONB; payloads enormes rompen el toast_tuple_target. Samplea.

## Propagación cross-proceso

- **Canvas → Action Type**: `canvasCtx` se serializa en `__obsContext` de los `parameters`. El wrapper hace `adoptParentContext`.
- **Action Type → Worker (Tier 3)**: `serializedContext` en `ActionTypeJobData`. Worker hace `deserializeOrCreateRoot`.
- **Fallback**: si serialización falla, se crea un root nuevo con fallback seed y el primer evento lleva `reconstructed: true` + `reconError`. Diagnóstico queda auditado, no se pierde ejecución.

## Taxonomía canónica de phases

Ver [types.ts `CANONICAL_PHASES`](./types.ts). Convención: `{dominio}.{verbo}` con verbos `started | completed | failed | skipped`. Adapters pueden emitir phases custom (ej. `stripe.rate_limited`).

## Retención

- **Hot**: 90 días en Postgres (particionado mensual).
- **Cold**: S3 compressed (Fase posterior).
- **Particiones**: crear una al mes vía `SELECT ensure_action_type_events_partition(date)`. Hay 4 pre-creadas al instalar; un cron mensual mantendrá el horizonte.

## Endpoints Fase 0

- `GET /api/actiontypes/executions/[id]/events` — stream crudo filtrable
- `GET /api/actiontypes/executions/[id]/timeline` — waterfall pre-computado
- `GET /api/actiontypes/traces/[traceId]?scope=chain` — cadena completa
- `GET /api/observability/health` — métricas de salud del subsistema

## Fase 1 (cerrada) — Versionado inmutable

Cada edición "execution-affecting" del action_type crea un snapshot en `action_type_versions`. Ejecuciones se atan a `action_type_version_id`.

- **Hash canónico** vía SQL function `compute_action_type_config_hash(config, submission)`. Determinístico, SHA-256 hex.
- **Loader** acepta `opts.versionId` para reproducir runs históricas; por defecto usa `action_types.current_version_id`.
- **ExecutionContext** propaga `actionTypeVersionId` W3C-style (field `avid` en serialized).
- **Tier-3 snapshotea** la versión al enqueue → inmunidad a ediciones durante la cola.
- **UI** tab `Versions` con timeline, KPIs, y diff side-by-side por versión.

## Fase 2 (cerrada) — Idempotencia Stripe-style

Dos ejecuciones con el mismo key son la MISMA ejecución lógica: replay idéntico de la respuesta original, nunca re-escritura a la ontología.

### Composición del key

```
idempotency_key = sha256(
  action_type_version_id +
  canonical(rawParams) +
  canonical(__upstreamItem) +
  optional_user_key  // header Idempotency-Key
)
```

**Excluidos del hash**: contextuales (`current_user`, `current_date`, `current_workspace`) — son auditoría, no intent.

**SQL function**: `compute_idempotency_key(version_id, raw_params, upstream, user_key)`. Single source of truth.

### 3 niveles complementarios de dedupe

1. **BullMQ queue** — `jobId = idempotencyKey` evita doble-enqueue mientras el job está activo.
2. **DB UNIQUE parcial** — `(workspace_id, idempotency_key) WHERE NOT NULL` en `action_type_executions`. Bloquea doble-insert.
3. **`objects.source_idempotency_key`** — cada row en la ontología lleva el key que lo escribió.

### Hit behavior (Stripe-style)

Al detectar `unique_violation` (Postgres 23505):
1. `beginExecution` hace fetch de la fila original → retorna `IdempotencyReplay`.
2. Wrapper corto-circuita: emite `idempotency.hit` event bajo el `execution_id` ORIGINAL (observabilidad: la fila original acumula los hits).
3. Response: `{ success, meta: { idempotent: true, replayOf, originalTraceId, report } }`.
4. **NO ejecuta nada** — no reintenta, no re-sincroniza. La ontología está intacta.

### Header opt-in

El caller puede pasar `__idempotencyUserKey` en `parameters` para diferenciar runs con mismo payload (p.ej. "este retry es una nueva intención, no el mismo trabajo").

### TTL

Default **24h** desde `created_at`. Configurable por action_type vía `config.idempotencyTtlSeconds` (clamp [60s, 30d]). Cleanup del TTL expired = fase posterior; por ahora el UNIQUE es permanente.

### Queries SQL de diagnóstico

```sql
-- Ver los replays que recibió una ejecución
SELECT payload->>'idempotencyKey' AS key, ts, payload
FROM action_type_events
WHERE execution_id = $1 AND phase = 'idempotency.hit'
ORDER BY ts ASC;

-- Top 10 keys más replayados en 24h
SELECT payload->>'idempotencyKey' AS key, count(*) AS hits
FROM action_type_events
WHERE phase = 'idempotency.hit' AND ts > now() - interval '24 hours'
GROUP BY payload->>'idempotencyKey'
ORDER BY hits DESC
LIMIT 10;

-- Rows de la ontología escritos bajo un mismo key
SELECT id, name, primary_key, updated_at
FROM objects
WHERE source_idempotency_key = $1;
```

### Health endpoint

`GET /api/observability/health` expone en `observability.idempotency`:
- `dedupeRatePct` — **10-30% sano**; >50% huele a retries agresivos.
- `entropyPct` — **≈100% sano**; <50% indica action types hot dominando.
- `topReplayed[]` — top 10 keys con hits (diagnóstico directo de retry loops).

## Fase 3 (cerrada) — Resiliencia operativa

Fallos transitorios no rompen ejecuciones; servicios caídos no tumban workers.

### 5 capas componibles

Módulo: `lib/executors/resilience/`. Cada capa es pura y aislada:

1. **`classify(err, { serviceKey })`** → `ClassifiedError` con `code` canónico (RATE_LIMIT, TRANSIENT, TIMEOUT, INVALID_CREDENTIALS, NOT_FOUND, VALIDATION, PERMANENT, UNKNOWN), `retryable`, `statusCode`, `retryAfterMs`. Heurística de 3 capas (status → runtime code → message regex). **Zero cambios en 52 adapters.**
2. **`withRetry(fn, opts)`** — exponential backoff 2s→4s→8s→16s + full jitter (0.5×–1.5×). Respeta `retryAfterMs` del servicio sobre backoff calculado. Default 4 attempts. Cancelable via `AbortSignal`.
3. **`withTimeout(fn, ms)`** — `AbortController` wrapper. Traduce timeout a `ClassifiedError(TIMEOUT, retryable=true)`.
4. **`CircuitBreaker`** — Redis-backed, workspace-scoped. Lua scripts atómicos. Default: 10 fallos consecutivos en 60s → abre 30s. `half-open` implícito (probe tras TTL expira). **Fail-open** si Redis no responde en 100ms.
5. **`RateLimiter`** — token bucket Redis. Default: 60 tokens, 1/seg refill. Override per action_type via `config.rateLimitTokensPerSecond` + `config.rateLimitCapacity`. Fail-open igual que CB.

### Composición en `delegateToService`

```
rateLimiter.assertAllowed()         ← fail fast local (~1ms)
  → circuitBreaker.assertClosed()    ← fail fast local (~1ms)
    → withRetry( withTimeout( executor.execute() ) )
      → on success: cb.recordSuccess()
      → on failure: cb.recordFailure() + emit delegate.exhausted
```

### 2 niveles de retry complementarios

| Nivel | Alcance | Config | Ventaja |
|---|---|---|---|
| **Delegate (Fase 3.6)** | UNA llamada al service externo | `withRetry` 4 attempts | Transient recovery sin re-enqueuar job |
| **BullMQ job (Fase 3.7)** | TODO el job (load → delegate → sync) | `attempts: 4, backoff: exp 2s` | CB cerrado entre attempts → recovery tras outage del servicio |

### Idempotencia × retries

Los retries son seguros gracias a Fase 2: mismo payload → mismo `idempotency_key` → si el 1er attempt escribió, el 2º hace replay short-circuit vía `beginExecution` UNIQUE. **Zero doble-efecto en la ontología**.

### Env vars

```
DELEGATE_ATTEMPT_TIMEOUT_MS  default 30000  — timeout por attempt en delegate
```

### Config overrides per action_type

```jsonc
{
  "rateLimitCapacity":        120,  // override default 60
  "rateLimitTokensPerSecond": 2     // override default 1
}
```

### Nuevos events (Fase 3)

```
delegate.retry_attempt       { attempt, backoffMs, code, statusCode, retryAfterMs }
delegate.exhausted           { code, retryable, ... }
rate_limit.exceeded          { service, workspaceId, retryAfterMs }
circuit_breaker.blocked      { service, workspaceId, retryAfterMs }
circuit_breaker.state_changed{ service, to: 'open', failures, openDurationMs }
worker.retry_attempt         { attemptsMade, totalAttempts, failedReason }
worker.retry_recovered       { attemptsMade, totalMs }
```

### Queries SQL de diagnóstico

```sql
-- Top services con retries en 24h
SELECT payload->>'code' AS code, count(*)
FROM action_type_events
WHERE phase = 'delegate.retry_attempt' AND ts > now() - interval '24 hours'
GROUP BY payload->>'code'
ORDER BY count DESC;

-- Ejecuciones que necesitaron recovery
SELECT e.execution_id, a.service, a.resource
FROM action_type_events e
JOIN action_type_executions a ON a.id = e.execution_id
WHERE e.phase = 'worker.retry_recovered'
  AND e.ts > now() - interval '24 hours';

-- Circuits abiertos recientemente
SELECT payload->>'service' AS service,
       payload->>'workspaceId' AS ws,
       ts
FROM action_type_events
WHERE phase = 'circuit_breaker.state_changed'
  AND ts > now() - interval '1 hour'
ORDER BY ts DESC;
```

### Redis keys (debugging)

```
cb:{service}:{workspaceId}:state       → 'open' (con PTTL)
cb:{service}:{workspaceId}:failures    → contador (con PEXPIRE 60s)
cb:{service}:{workspaceId}:opened_at   → timestamp ms
rl:{service}:{workspaceId}:tokens      → float (string)
rl:{service}:{workspaceId}:refill_at   → ms (string)
```

Consultar estado:
```bash
redis-cli GET "cb:airtable:ws_abc:state"
redis-cli PTTL "cb:airtable:ws_abc:state"
redis-cli GET "rl:airtable:ws_abc:tokens"
```

### UI

- `ResilienceBadge` chips por row: `retried N×` / `recovered` / `cb blocked` / `rate limited` / `exhausted`.
- Markers en TimelineView con paleta específica: rate_limit teal profundo, circuit_breaker magenta, retries ámbar, exhausted rojo.

## Fase 4 (cerrada) — Submission permissions reales

El guard que convierte `submission` de decorativo a enforced. Toda ejecución de action_type ahora pasa por `canExecuteActionType()` antes de `validate`. Deny = execution row con `error_code='PERMISSION_DENIED'` + `denial_context` estructurado + evento `permission.denied`.

### Migraciones

- **20260522** — `action_types.submission` shape extendido con `conditions[]` + `requireApproval`. Default cambiado a `mode='roles' roles=[]` (admin-only efectivo). CHECK constraints en `action_types` + `action_type_versions`. Backfill aditivo no destructivo.
- **20260523** — `action_type_executions.error_code` (canonical UPPER_SNAKE) + `denial_context` (jsonb). Índices parciales `(workspace_id, error_code, created_at DESC)` + `(workspace_id, executed_by, created_at DESC)`.
- **20260524** — SQL function `public.can_execute_action_type(p_user_id, p_user_workspace_role, p_submission) → jsonb` como single source of truth. Retorna `{allowed, reason, matchedRule, details}`.

### Taxonomía canónica de reasons

| Reason | Tipo | Origen |
|--------|------|--------|
| `ADMIN_BYPASS` | allow | owner/admin siempre pasan |
| `ORGANIZATION_MEMBER` | allow | mode=organization + user miembro |
| `ROLE_MATCH` | allow | role del user en `submission.roles` |
| `USER_LISTED` | allow | userId del user en `submission.userIds` |
| `NO_SUBMISSION_CONFIG` | deny | submission null/vacía → default-deny |
| `ROLE_MISMATCH` | deny | mode=roles + role no en lista |
| `USER_NOT_LISTED` | deny | mode=users + userId no en lista |
| `NOT_WORKSPACE_MEMBER` | deny | sin membresía en workspace |
| `UNKNOWN_MODE` | deny | fallback defensivo (CHECK lo previene) |
| `USER_NOT_A_MEMBER` | deny | TS-level: workspace_members lookup miss |
| `ACTION_TYPE_NOT_FOUND` | deny | TS-level: action_type no visible |
| `GUARD_INTERNAL_ERROR` | deny | TS-level: DB/RPC error |

### Integración en el pipeline

El gate está en el wrapper (`lib/executors/actiontype/index.ts`) entre `execution.started` y `validate`. Replays idempotentes cortocircuitan arriba del gate (Stripe semantics: el original fue guard-approved). El background worker no re-chequea — el enqueue ya fue post-autorizado en foreground.

### Defense in depth

1. **UI** — `GET /api/actiontypes/:id/can-execute` preflight deshabilita botones antes del click.
2. **HTTP** — `PUT /api/actiontypes` bloquea 403 si un editor intenta modificar `submission`.
3. **Pipeline** — wrapper lanza `ExecutionDeniedError` antes de cualquier side-effect.
4. **DB** — SQL function canónica + RLS por workspace.

### Eventos nuevos

- `permission.granted` (info) — el guard permitió la ejecución.
- `permission.denied` (warn) — rechazada; payload lleva `reason`, `matchedRule`, `userRole`, `subjectUserId`.

### Columnas nuevas en `action_type_executions`

- `error_code` — `PERMISSION_DENIED`, `VALIDATION_FAILED`, `TIMEOUT`, `RATE_LIMIT`, `TRANSIENT`, `PERMANENT`...
- `denial_context` — `{reason, matchedRule, userRole, subjectUserId, requiredRoles?}`

### Queries SQL de diagnóstico

```sql
-- Denials últimas 24h por reason
SELECT denial_context->>'reason' AS reason, COUNT(*)
FROM action_type_executions
WHERE error_code = 'PERMISSION_DENIED'
  AND created_at > NOW() - INTERVAL '24 hours'
GROUP BY 1 ORDER BY 2 DESC;

-- Top users con denials
SELECT executed_by, COUNT(*)
FROM action_type_executions
WHERE error_code = 'PERMISSION_DENIED'
  AND created_at > NOW() - INTERVAL '24 hours'
GROUP BY 1 ORDER BY 2 DESC LIMIT 10;

-- Action_types más bloqueados (misconfig?)
SELECT action_type_id, COUNT(*)
FROM action_type_executions
WHERE error_code = 'PERMISSION_DENIED'
GROUP BY 1 ORDER BY 2 DESC LIMIT 10;
```

### Health endpoint — bloque `permissions`

`GET /api/observability/health` → `permissions: {deniedCount, totalExecutions, deniedRatePct, topDeniedReasons, deniedByActionType, recentDenials}` — ventana 24h.

### UI entregada

- **Submission tab** en `ActionTypeDetailView` — editor completo (DNA del wizard) + Permission preview en vivo (eval client-side) + Advanced (stubs de conditions/approval).
- **`DenialBadge`** en History rows reemplaza el chip "Failed" cuando es `PERMISSION_DENIED` — razón canónica en tooltip.
- **KPI "Denied" condicional** en el KPI strip de History — solo aparece si hay denials, con breakdown de reasons en tooltip.

### Endpoints nuevos

- `GET /api/actiontypes/:id/can-execute` — preflight, opcional `?subjectUserId=X` (admin-only).

## Fase 5 (cerrada) — Motor de transformaciones JSONata sandboxed

`computed` y `conditions[]` dejan de ser teatro. Ver [lib/transformations/README.md](../transformations/README.md) para arquitectura completa.

### Migraciones

- **20260525** — `action_types.expression_cache` (JSONB) + índice parcial `brokenCount>0` + GIN.
- **20260526** — `action_type_executions.expression_trace` (JSONB) + 2 índices parciales (errors/timeouts + totalMs DESC).

### Canonical phases nuevas

- `expression.validated`         (save-time OK, posiblemente con warnings)
- `expression.validation_failed` (save-time rejected → config no persiste)
- `expression.evaluated`         (runtime success — emitido UNO agregado per-run)
- `expression.failed`            (runtime tuvo errors o timeouts — UNO agregado per-run)

### Integración en el pipeline

- Save: POST/PUT → `validateActionTypeExpressions()` → 400 con `brokenExpressions[]` si algo no parsea. Si OK, persiste `expression_cache`.
- Runtime (wrapper): `createExpressionCollector()` al inicio, pasado por referencia a `canExecuteActionType(expressionCollector, runtimeContext)` + `applyInputMapping({collector})` + `applyOutputMapping({collector})`. Finalize al return → `expression_trace` JSONB persiste en execution row.
- Conditions eval integrado en el guard post-RPC: si `rpcAllowed && conditions.length > 0 && reason !== 'ADMIN_BYPASS'` → eval cada JSONata. Primera falsy/error → `reason='CONDITION_FAILED'` con `failedIndex`/`failedExpression`/`failedError`.

### Defensas en capas (JSONata es pure DSL, no necesitamos vm2)

| Capa | Cap | Enforcement |
|------|-----|-------------|
| Save-time parse | 500 AST nodos | `MAX_COMPLEXITY` en compile |
| Save-time HTTP | 10KB expression, 256KB context | `/validate` y `/preview` routes |
| Runtime input | 1MB | `assertInputSize` |
| Runtime timeout | 100ms (runtime) / 1000ms (preview) | `runWithTimeout` |
| Runtime output | 256KB | `assertOutputSize` |

### Endpoints nuevos

- `GET  /api/actiontypes/broken-expressions`         — report workspace-wide.
- `POST /api/actiontypes/expressions/rebuild-cache`  — admin-only backfill legacy.
- `POST /api/actiontypes/expressions/validate`       — server-of-record validator.
- `POST /api/actiontypes/expressions/preview`        — eval sandboxed contra sample.

### UI entregada

- **ExpressionEditor** (Monaco-based, lazy chunk): tokenizer JSONata + 2 temas `storely-jsonata-dark/light` + completion provider (40+ built-ins + namespaces + fields) + validación live debounced via `compile()` client-side + status bar `inferred / target / N nodes` + warnings list.
- **`computed` strategy expuesta en `ConnectorMapping`** — tercera opción junto a `OT Property` y `Static value`. Submenu de 460px renderiza el editor cuando se elige.
- **ExpressionHealthBanner** en `ActionTypeDetailView` — condicional, red palette, lista top 5 broken con CTA "Fix in mapping/submission".
- **KPI "Expressions"** condicional en History strip — grid dinámico 4↔5↔6 cols según haya denied / expressions. Tooltip con breakdown success/error/timeout.

### Health endpoint — bloque `expressions` (v4)

```json
{
  "observability": {
    "version": 4,
    "expressions": {
      "window": "24h",
      "evalCount":        N,
      "successCount":     N,
      "errorCount":       N,
      "timeoutCount":     N,
      "avgMs":            N,
      "p50Ms":            N,
      "p95Ms":            N,
      "maxMs":            N,
      "topSlowestRuns":   [...10],
      "brokenActionTypes": N
    }
  }
}
```

### Stubs cerrados en Fase 5

- ✅ `computed` strategy runtime (Fase 5.5)
- ✅ `submission.conditions[]` eval (Fase 5.5 — cerró el stub de Fase 4)

### Queries SQL (complementarias)

```sql
-- Top action_types con más evals en 24h
SELECT action_type_id, SUM((expression_trace->>'evalCount')::int) AS evals
FROM action_type_executions
WHERE expression_trace IS NOT NULL
  AND created_at > NOW() - INTERVAL '24 hours'
GROUP BY 1 ORDER BY evals DESC LIMIT 10;

-- Runs con timeouts en la última hora
SELECT id, action_type_id,
       (expression_trace->>'timeoutCount')::int AS timeouts,
       (expression_trace->>'totalMs')::int     AS total_ms
FROM action_type_executions
WHERE (expression_trace->>'timeoutCount')::int > 0
  AND created_at > NOW() - INTERVAL '1 hour';
```

## Qué NO hace Fase 5 (pertenecen a fases posteriores)

- **Approval flows async** (`requireApproval` stub) → Fase 6.
- **Execution chains coordinados** (multi-action trigger) → Fase 6.
- **UI rica para editar `conditions[]`** → hoy via API bruta; follow-up menor.
- **Streaming tier (Tier 2) expression tracking** → hoy solo Tier 1 inline registra `expression_trace`; extensión trivial post-5.
- **TTL cleanup cron** de idempotency keys → fase de retention.
- **Dashboard global cross-workspace** de denials / exprs → futuro.
- **Streaming retry wrapped** (Tier 2) → ahora sólo Tier 1 inline tiene retries; streaming/background heredan el retry del worker BullMQ (Fase 3.7).

## Debugging rápido

| Síntoma | Dónde mirar |
|---|---|
| "No hay eventos de mi ejecución" | `action_type_events WHERE execution_id = ...`; si vacío, chequea stdout por `[observability] permanent DB insert failure` |
| "Traces no se correlacionan cross-worker" | En `execution.started` payload buscar `reconstructed: true` + `reconError` — el context no viajó |
| "Lost events counter sube" | `GET /api/observability/health` → `process.lostEventsSinceBoot`. Diagnóstico en stdout de pino |
| "Partition doesn't exist para X fecha" | `SELECT ensure_action_type_events_partition('YYYY-MM-01')` manual |
