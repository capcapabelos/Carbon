# PROJECT BRAIN — Node / storely-ai

> **Permanent onboarding doc** for humans and AI agents. Generated from deep repo analysis.
> Last updated: 2026-05-21. When docs disagree with code, trust **code + OpenAPI + migrations**.

---

## What This Is

Enterprise **data + automation platform** (not a vanilla Next.js app):

- **Ontology** (object types, objects, links) over **datasets**
- **Pipelines** (visual SQL transforms)
- **Canvas workflows** (n8n-style nodes + BullMQ execution)
- **Action types** (governed integrations: permissions, JSONata, idempotency, resilience)
- **Notebooks** (JupyterHub + kernel SDK)
- **ML** (training registry + ml-runner Python service)
- **Graphs** (Kuzu/PG queries + Neo4j digital twin)

**Scale:** ~2000+ source files, **372** API routes, **136** Supabase migrations, **15+** BullMQ queues.

---

## Tech Stack

| Layer | Tech |
|-------|------|
| Frontend | Next.js 16, React 19, Tailwind 4, @xyflow/react |
| State | Zustand (canvas), TanStack Query (Jupyter ML panels), mostly useState elsewhere |
| Auth | Clerk (orgs) + Supabase RLS (JWT template `supabase`) |
| DB | Supabase Postgres + Storage |
| Queue | BullMQ + Redis (Upstash prod) |
| Integrations | ~105 node defs + executors (n8n-workflow compatible) |
| ML | Python FastAPI `services/ml-runner` |
| Notebooks | JupyterHub (Railway) + `services/jupyterhub/node-sdk` |
| Graphs | `services/kuzu-service` or in-process Kuzu; Neo4j for twin analytics |
| Observability | Prometheus, Grafana, Sentry, Bull Board, `/api/metrics` |

---

## Repo Map

| Path | Role |
|------|------|
| `app/` | Next.js App Router — pages + `app/api/*` |
| `components/` | UI: `dashboard/canvas`, `workspace/tabs`, landing |
| `lib/` | **Core business logic** — start here for any backend change |
| `services/` | ml-runner, jupyterhub, kuzu-service (excluded from root tsconfig) |
| `supabase/migrations/` | Schema + RLS evolution |
| `docs/` | Contracts, runbooks (some stale — see Drift section) |
| `scripts/` | Workers launcher, DLQ, smoke tests, drift checks |
| `monitoring/` | Prometheus/Grafana config |

---

## Architecture Diagram

```mermaid
flowchart TB
  subgraph UI["Browser"]
    WS[WorkspaceShell tabs]
    Canvas[CanvasBody]
    Jupyter[JupyterEmbed]
  end
  subgraph Monolith["Node Monolith"]
    API["app/api/*"]
    Lib["lib/*"]
    Workers["scripts/start-workers.ts"]
    Q[BullMQ]
  end
  subgraph Data["Data Plane"]
    SB[(Supabase)]
    RD[(Redis)]
  end
  subgraph Svc["Microservices"]
    ML[ml-runner :8000]
    JH[JupyterHub]
    KZ[kuzu-service :3002]
  end
  UI --> API --> Lib --> SB
  Workers --> Q --> RD --> Workers
  Workers --> ML
  API --> ML
  UI --> JH
  API --> JH
  API --> KZ
```

---

## Data Spine (Most Important Mental Model)

```
Credential / Data Source
  → Dataset (dataset_rows, transactions, schema_versions)
    → Object Type (properties, backing datasets)
      → Objects (primary_key, property_overrides, source_dataset_ids)
        → Links (link_types, object_links)
```

Almost every product surface hangs off this chain: dashboards, action types, lineage, sync, notebooks.

### Multi-dataset object types (`docs/MULTIPLE_DATASETS.md`)

- `primary_key_column` required before linking extra datasets
- Sync on link: up to 10k rows; existing PK → enrich; new PK → create object
- Property exclusivity: one dataset per property name (PK exempt)
- Unique constraint: `(object_type_id, user_id, primary_key)`

---

## Tenancy & Auth

### Model

- **Tenant key:** `workspace_id` (UUID) on nearly all tables
- **Clerk:** `userId` = `auth.jwt() ->> 'sub'`; active org = `auth().orgId` ↔ `workspaces.clerk_org_id`
- **Membership:** `workspace_members(workspace_id, user_id, role)`
- **RLS:** `workspace_id IN (SELECT user_workspace_ids())` — helper is `SECURITY DEFINER`
- **Roles:** owner, admin, editor, viewer, guest — matrix in `lib/graphs/auth.ts`

### Key files

| File | Role |
|------|------|
| `proxy.ts` | Clerk middleware, public routes, host-aware routing |
| `app/(app)/[slug]/layout.tsx` | Slug ↔ org guard |
| `lib/graphs/auth.ts` | `requireWorkspace()`, `requirePermission()` — canonical API auth |
| `lib/db/supabase-rls.ts` | Clerk JWT → Supabase RLS client |
| `lib/db/client.ts` | `supabaseAdmin` (service role, bypasses RLS) |
| `app/api/clerk-webhook/route.ts` | Syncs workspaces + workspace_members |
| `lib/sdk/auth.ts` | Kernel JWT + platform token (notebooks, not Clerk) |

### Auth patterns by route class

| Pattern | Routes | Mechanism |
|---------|--------|-----------|
| Clerk + permission | Most `/api/*` | `requirePermission()` + `supabaseRLS` |
| Kernel JWT | `/api/sdk/v1/*` | `authenticateSdkRequest` — **no Clerk session** |
| Platform token | `/api/sdk/internal/*` | `authenticateSdkPlatformRequest` |
| Service role | webhooks, parts of SDK writes | `supabaseAdmin` |
| Public | `/api/health`, `/api/webhook/[path]` | Signature or open |

### UI tenancy

- Routes: `/{slug}/dashboard`, `/{slug}/canvas/{id}`, etc.
- `WorkspaceFetchProvider` injects `x-workspace-slug` on all `/api/*` fetches
- Most product UX is **in-shell tabs** via `WorkspaceShell` (no URL change)

---

## Three Execution Paths

### 1. Canvas workflow (async, BullMQ)

```
activate → schedule-manager.ts → CANVAS_WORKFLOW_EXECUTION queue
  → canvas-execution-worker.ts (BFS) → getExecutor() → services/*.executor.ts
  → realtime/emitter.ts (SSE) → canvas_workflows.meta.last_execution
```

Key files: `lib/workers/canvas-execution-worker.ts`, `lib/executors/registry.ts`, `lib/canvas/serialization.ts`

Alternate enqueue: `lib/triggers/polling-worker.ts`, manual API runs.

### 2. Action type (sync or background queue)

```
POST /api/actiontypes/[id]/run
  → action-type-guard.ts → actiontype wrapper
  → transformations/ (JSONata) → delegate.ts (retry/CB/timeout)
  → executor → ot-sync.ts → action_type_executions + events
```

Large datasets: `ACTION_TYPE_EXECUTION` queue → `action-type-execution-worker.ts`
Chains: `CHAIN_DISPATCH` queue via `lib/chains`

Observability bible: `lib/observability/README.md`

### 3. Pipeline transform (sync, no queue)

```
POST /api/pipelines/[id]/transforms/run
  → lib/pipelines/runtime.ts → sqlCompiler.ts → Postgres dataset_rows
```

Errors: stable `ProblemCode` in `lib/pipelines/problems.ts` — **never rename shipped codes**.

---

## lib/ Domain Guide

| Domain | Purpose | Entry points |
|--------|---------|--------------|
| `lib/nodes/` | Node **definitions** (UI metadata) | `index.ts`, `*/\*.node.ts` |
| `lib/executors/` | Node **runtime** execution | `registry.ts`, `services/*.executor.ts`, `actiontype/` |
| `lib/canvas/` | Workflow graph model | `serialization.ts`, `registry/NodeRegistry.ts` |
| `lib/pipelines/` | SQL transform compiler | `runtime.ts`, `sqlCompiler.ts`, `compilers/` |
| `lib/datasets/` | Schema, deps, reconcilers | `resolveDatasetId.ts`, `reconcileSchemaImpact.ts` |
| `lib/transformations/` | JSONata for action types | `compiler.ts`, `engine.ts` |
| `lib/handshake/` | Connector contracts | `adapters/`, `schemas.ts` |
| `lib/triggers/` | Webhook/polling → canvas queue | `registry.ts`, `polling-worker.ts` |
| `lib/workers/` | BullMQ consumers | `canvas-execution-worker.ts`, `action-type-execution-worker.ts`, `ml/` |
| `lib/queues/` | Queue definitions | `definitions.ts`, `redis.ts` |
| `lib/graphs/` | Chip-based graph queries | `ir-executor.ts`, `kuzu-client.ts` |
| `lib/neo4j/` | Digital twin analytics | `graph-compute.ts`, `twin-intelligence.ts` |
| `lib/ml/` | Training runs, registry, predict | `runs/create.ts`, `runner/`, `registry/` |
| `lib/notebooks/` | Jupyter lifecycle | `jupyterContents.ts`, `queries.ts` |
| `lib/sdk/` | Kernel API helpers | `auth.ts`, `issueKernelToken.ts` |
| `lib/workspace/` | Tenancy helpers | `tenant-check.ts`, `slug.ts` |

### Adding a new integration

1. `lib/nodes/<svc>/<Svc>.node.ts` — INodeTypeDescription
2. Register in `lib/nodes/index.ts`
3. `lib/executors/services/<svc>.executor.ts` — ServiceExecutor
4. Register in `lib/executors/registry.ts`
5. Optional: `lib/triggers/adapters/<svc>.adapter.ts`, `lib/handshake/adapters/<svc>.ts`
6. Optional: credential in `lib/nodes/credentials/<svc>/`

---

## BullMQ Queues (`lib/queues/definitions.ts`)

| Queue | Purpose |
|-------|---------|
| `canvas-workflow-execution` | Canvas BFS runs |
| `action-type-execution` | Large action type batches |
| `chain-dispatch` | Action type chains |
| `ml-training` | ML training jobs |
| `data-ingestion` | Pattern discovery |
| `graph-import` | Graph catalog import |
| `outlook-webhooks` | Outlook webhook processing |
| `hubspot-polling` | HubSpot dataset sync |
| `neo4j-sync` / `digital-twin` | Graph twin analytics |
| `studio-digest` / `studio-training-*` | LLM fine-tuning studio |
| `workflow-execution` | Legacy workflow path |
| `persistence-low-priority` | Async persistence |
| `profile-sync` | Business profile sync |

Workers launcher: `scripts/start-workers.ts` (v12+ — Shopify webhook removed v6.0).

---

## API Surface (372 routes — grouped)

| Domain | ~Routes | Notes |
|--------|---------|-------|
| `integrations/orquestador/*` | 101 | Canvas node executors |
| `sdk/v1/*` | 38 | Kernel JWT; datasets, ontology, ML |
| `services/*` | 37 | Schema discovery (MySQL, Salesforce, etc.) |
| `notebooks/*` | 32 | JupyterHub lifecycle, envs, branches, PRs |
| `actiontypes/*` | 17 | Run, versions, expressions, chains |
| `graphs/*` | 16 | Explorer, Cypher, import |
| `model/*` | 12 | Ontology CRUD spine |
| `ml/*` | 12 | Registry, runs, predict |
| `pipelines/*` | 10 | Transforms, problems, health |
| `canvas-workflows/*` | 8 | CRUD, activate, SSE, agent |
| `datasets/*` | 7+ | Rows, parse, ingest, schema |
| Smaller | ~50 | org, credentials, handshake, dashboards, health |

### Top 10 critical endpoints

1. `POST /api/clerk-webhook` — tenancy sync
2. `POST /api/actiontypes/[id]/run` — action execution
3. `POST /api/sdk/internal/mint-kernel-token` — notebook access gate
4. `POST /api/sdk/v1/datasets/.../commit` — kernel dataset writes
5. `GET/POST/PATCH /api/model` — ontology spine
6. `GET/POST /api/datasets` + `/rows` — tabular data
7. `POST /api/graphs/explorer/cypher` — graph analytics
8. `/api/canvas-workflows` + `execution-stream` — workflow automation
9. `GET /api/health` — LB health
10. `POST /api/webhook/[path]` — inbound triggers (unauthenticated)

---

## Microservices

### ml-runner (`services/ml-runner`)

- FastAPI: `/health`, `/materialize`, `/train`, `/predict`, `/predict/alias`
- Auth: `Authorization: Bearer ${ML_RUNNER_TOKEN}`
- Node mints signed Storage URLs; runner never holds Supabase creds
- Bridge: `lib/ml/runner/python/python-runner.ts` via SSE
- Deploy order: SQL migration → ml-runner → Next.js

### JupyterHub (`services/jupyterhub`)

- Named server per notebook UUID
- Dual auth: `JUPYTERHUB_PLATFORM_TOKEN` (server) + Clerk JWT in iframe `?token=`
- pre_spawn → `POST /api/sdk/internal/mint-kernel-token`
- Python SDK: `services/jupyterhub/node-sdk` → `node.transforms`

### kuzu-service (`services/kuzu-service`)

- HMAC auth: `KUZU_AUTH_SECRET`
- Remote graph queries when `KUZU_SERVICE_URL` set; else in-process `lib/graphs/kuzu-engine.ts`
- Cache invalidation via Redis `graph:invalidate`

---

## SDK v1 Contract

**Source of truth:** `docs/sdk-v1.openapi.yaml` (not narrative `docs/sdk-v1-contract.md`)

- Auth: kernel JWT `{sub, ws, nb, br?, iat, exp}` — 24h TTL
- Writes: transactional replace only; reads filter `current_transaction_id`
- Workspace isolation: token `ws` must match dataset workspace
- Drift check: `npm run check:sdk-spec`
- **Gap:** OpenAPI has ~17 paths; ~38 route files exist (ML, ontology routes not fully in spec)

---

## UI Navigation

### URL routes

- `/{slug}/dashboard` — home
- `/{slug}/canvas`, `/canvas/list`, `/canvas/{workflowId}` — full-screen workflow editor
- `/{slug}/integraciones` — integrations deep links + OAuth return
- `/w/{slug}` — org activator → dashboard

### In-shell tabs (`WorkspaceShell` — `TabType`)

| Tab | Component | Launcher ID |
|-----|-----------|-------------|
| integrations | IntegrationsTab | data-connection |
| datasets | DatasetTab | datasets-studio |
| jupyter | JupyterTab | jupyter |
| workflows | WorkflowsTab | canvas |
| model | ModelTab | model-manager |
| twin/graph | GraphsTab / NodeTab | twin / node-graph |
| studio | StudioTab | training-studio |
| pipelines | PipelinesTab | pipelines |

**Two canvas surfaces:** WorkflowsTab (in-shell) vs `/{slug}/canvas/{id}` (full-page).

---

## Local Dev

```bash
npm run dev              # Next.js :3000
npm run dev:full         # Next + workers + bull-board + redis
npm run workers          # All BullMQ consumers
npm run bull-board       # Queue UI :3001
npm run docker:up        # workers + ml-runner + prometheus + grafana
npm run check:sdk-spec   # OpenAPI ↔ SDK drift
npm run check:pipeline-drift
npm run dlq:list         # Failed job inspection
npm test                 # vitest
```

Key env (`.env.example`): Supabase, Redis, Clerk, `ML_RUNNER_TOKEN`, `JUPYTERHUB_PLATFORM_TOKEN`, `KUZU_SERVICE_URL` + `KUZU_AUTH_SECRET`.

---

## Doc Truth Hierarchy & Drift

1. **Code + migrations** (highest)
2. **`docs/sdk-v1.openapi.yaml`**
3. **Narrative docs** (may be stale)

| Doc | Status | Reality |
|-----|--------|---------|
| `docs/EVENT_SCHEMA.md` | STALE | Shopify/Slack removed v6.0; only outlook-webhooks |
| `monitoring/README.md` | STALE | Missing guide files; wrong queue list |
| `docs/sdk-v1-contract.md` | Partial | Missing ML/ontology/branch routes |
| `services/ml-runner/README.md` | STALE | Full materialize/train/predict implemented |
| `docs/DATA_LINEAGE.md` | Path drift | Implemented as `/api/data-lineage` |
| `docs/notebook-envs-phase-0-decisions.md` | Phase stale | Implementation at Phases 1–7 partial |

---

## Tech Debt & Risks

| P | Issue |
|---|-------|
| P0 | Stale webhook/monitoring docs → wrong debugging |
| P0 | SDK OpenAPI incomplete vs implemented routes |
| P1 | Stale kernel JWT after notebook branch change → 403 |
| P1 | ~330 n8n nodes still pending (`NODOS_CREDENCIALES_PENDIENTES.md`) |
| P2 | React Query not adopted app-wide |
| P2 | kuzu-service not in docker-compose |

---

## Cheat Sheet

| Task | Where to start |
|------|----------------|
| Fix canvas execution | `canvas-execution-worker.ts` → `executors/registry.ts` |
| Fix pipeline error | `pipelines/runtime.ts` → `problems.ts` → `pipeline_run_problems` table |
| Fix action type run | `executors/actiontype/` + `observability/README.md` |
| Add API route | `app/api/` + `requirePermission()` + `withRLSContext()` |
| DB schema change | `supabase/migrations/` + RLS policy |
| Debug failed jobs | `npm run dlq:list`, Bull Board :3001 |
| Notebook SDK issue | `lib/sdk/auth.ts`, kernel JWT claims, re-spawn server |
| ML training issue | `lib/ml/runs/create.ts` → `ml-training` queue → ml-runner logs |

---

## Glossary

| Term | Meaning |
|------|---------|
| Workspace | Tenant (Clerk org ↔ slug ↔ workspace_id) |
| Dataset | Row container with schema + transactions |
| Object Type | Ontology schema backed by dataset(s) |
| Action Type | Versioned integration action with permissions + JSONata |
| Canvas | Visual n8n-style workflow |
| Pipeline | SQL transform stack (not canvas) |
| Handshake | Declarative connector contract |
| Kernel JWT | Notebook SDK token (not Clerk) |
| ProblemCode | Stable pipeline error enum |
| Lineage | Derived DAG from FKs (no dedicated table) |

---

## End-to-End Traces (Reference)

### Notebook dataset write

```
JupyterHub pre_spawn → mint-kernel-token → kernel JWT
  → node.transforms.Dataset.get().write_table()
  → POST /api/sdk/v1/datasets/{name}/transactions → rows → commit
  → dataset_rows (current_transaction_id)
```

### ML training

```
UI/API → lib/ml/runs/create.ts → ML_TRAINING queue
  → process-training-run.ts → PythonRunner SSE
  → ml-runner /materialize + /train → Storage artifacts → registry in Supabase
```

### Integration → dataset sync

```
IntegrationsTab → credential stored → polling worker (HubSpot/Postgres/etc.)
  → base-polling-worker.ts → dataset_rows (SNAPSHOT/UPSERT)
  → optional object sync via primary_key mapping
```
