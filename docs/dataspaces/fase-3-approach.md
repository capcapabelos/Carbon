# Fase 3 — Carbon maneja el conector desde Node (integración nativa)

> **Documento padre:** [README.md](README.md) · **Base:** [fase-2-findings.md](fase-2-findings.md)
> **Estado:** approach / plan de ejecución.
> **Naturaleza:** hasta Fase 2 el conector se manejaba a mano con `curl`. En Fase 3 **Carbon (Node) maneja el conector** a través de su Management API, encajando en los patrones que la plataforma **ya tiene** — sin inventar nada nuevo. El objetivo es que el módulo *se vea nativo*: el executor nº88, credenciales, rutas, cliente HTTP, worker y resiliencia, todo con las convenciones auditadas.

---

## 1. Filosofía — qué es y qué no

**Qué es:** construir la capa de integración Node ↔ conector EDC:
- un **cliente tipado** de la Management API (`lib/dataspaces/edc-client.ts`),
- un **executor** `edc` (el nº88) para que las operaciones de dataspace sean nodos de Data Gateway / canvas,
- **rutas** `app/api/dataspaces/*` (workspace-scoped) que orquestan el ciclo con estado en Supabase,
- un **worker** que sigue los estados async (negociación/transfer),
todo reutilizando el plumbing existente (auth, credenciales, resiliencia, logging, workers).

**Qué NO es (fuera de alcance, a propósito):**
- ❌ Aterrizar el dato consumido como snapshot Iceberg → **Fase 4** (aquí sólo dejamos el transfer trackeado y el hook listo).
- ❌ Zero-copy / DataSource Lakekeeper → **Fase 5**.
- ❌ IdentityHub / DID / VC → **Fase 6** (seguimos con `iam.mock`).
- ❌ UI de la pestaña "Dataspaces" → **Fase 7** (aquí sólo las rutas API que esa UI consumirá).

**Por qué:** el valor es la **capa de control** (Carbon conduce el conector con sus propias convenciones). El movimiento de bytes ya se validó (Fase 2); el aterrizaje en el lakehouse es el siguiente escalón.

---

## 2. El encaje (el "con elegancia") — decisión central

El conector EDC **no es un SaaS por-usuario** (como Salesforce); es un **singleton por despliegue** (decisión de identidad, [§8 research](edc-connector-research.md)). El encaje elegante separa **tres planos** y mapea cada uno a un patrón que Carbon ya usa:

| Plano | Patrón Carbon existente | Para EDC |
|---|---|---|
| **Config de despliegue** | env (como `ML_RUNNER_URL`/`ML_RUNNER_TOKEN`) | `EDC_MANAGEMENT_URL` + `EDC_MANAGEMENT_API_KEY` → **NUESTRO** conector |
| **Credencial por-workspace** | `user_credentials` (service_type) · [credential-map.ts](../../lib/executors/utils/credential-map.ts) | `edc` = conexión a un **PARTNER** (`counterPartyId` + `counterPartyAddress` + `protocol`) |
| **Estado por-workspace** | tablas Supabase con `workspace_id` + RLS | `dataspace_assets`, `dataspace_transfers` (EDC id ↔ dataset) |
| **Acción (canvas/workflow)** | executor `resource:operation` · [types.ts:66](../../lib/executors/types.ts) | `edc.executor.ts` **thin** sobre el client |
| **Orquestación con estado** | `app/api/*/route.ts` + `requirePermission` | `app/api/dataspaces/*` (workspace-scoped) |
| **Cliente HTTP** | `lib/{domain}/*-client.ts` (lakehouse) | `lib/dataspaces/edc-client.ts` |
| **Seguimiento async** | worker BullMQ + `start-workers.ts` | `edc-sync-worker` (poll de estados) |
| **Resiliencia** | `withRetry` + `CircuitBreaker` · [resilience/](../../lib/executors/resilience/) | reutilizar tal cual (`serviceKey: 'edc'`) |
| **Logging** | `apiLogger` / `workerLogger` (auto-redacción) | idem, prefijo `[edc]` |

> **Elegancia = EDC entra como "el executor nº88 + un módulo `dataspaces`", reutilizando TODO el plumbing. Cero patrones nuevos.**

**Reparto de responsabilidades (clave):**
- El **executor es _stateless_** — sólo traduce `resource:operation` → llamadas al conector vía el client. (`ExecuteRequest` ni siquiera lleva `workspaceId`; lleva `userId` y `parameters`.)
- La **persistencia workspace-scoped vive en `app/api/dataspaces/*`** (que sí tienen `ctx.workspaceId` de `requirePermission`). Ahí se escribe `dataspace_assets`/`dataspace_transfers` con `workspace_id`.

---

## 3. Decisiones de arranque

| Decisión | Elección | Por qué |
|---|---|---|
| **Endpoint del conector** | env `EDC_MANAGEMENT_URL`/`EDC_MANAGEMENT_API_KEY` (patrón `ML_RUNNER_*`) | El conector es infra de despliegue, no credencial de usuario. |
| **Seguridad Management API** | **Añadir auth por API key al launcher** (extensión `api-key`/`auth-tokenbased`) | Hoy con `iam.mock` la Management API está **sin auth**. Node→conector debe ir autenticado (header `x-api-key`). Prerrequisito de Fase 3. |
| **Versión de API** | **v4** — confirmada en `/management/v4/` (Paso 0 ✅; NO es `v4alpha`) | v3 está deprecada (Fase 1). 0.17.0 sirve ambas; el client usa v4. |
| **Partner = credencial** | `user_credentials` service_type `edc`, credential_type `edcPartner` | Reutiliza el sistema de credenciales para "conectar a un partner" (counterparty). |
| **Estado = tablas nuevas** | `dataspace_assets`, `dataspace_transfers` (RLS por workspace) | Mapea EDC ids ↔ datasets Carbon; base de la UI (Fase 7) y del landing (Fase 4). |
| **Executor thin** | `edc.executor.ts` delega en `edc-client.ts` | Lógica en el client; el executor es un switch. |
| **Conector de pruebas** | el stack local de Fase 2 (`services/edc-service/`) | Node apunta a `http://localhost:19193/management` en dev. |

---

## 4. Piezas a crear (mapeadas a las convenciones auditadas)

| Pieza | Ruta nueva | Patrón/base auditada |
|---|---|---|
| Cliente Management API | `lib/dataspaces/edc-client.ts` (+ `index.ts` barrel) | molde `lib/lakehouse/*-client.ts`; `fetch` + `AbortSignal` + `withRetry` |
| Executor | `lib/executors/services/edc.executor.ts` | [_template.executor.ts:25](../../lib/executors/services/_template.executor.ts) |
| Alta en registry | editar [lib/executors/registry.ts](../../lib/executors/registry.ts) | `['edc', edcExecutor]` en `executorMap` |
| Credential mapping | editar [lib/executors/utils/credential-map.ts](../../lib/executors/utils/credential-map.ts) | `edc: { serviceType:'edc', credentialType:'edcPartner' }` |
| Migración estado | `supabase/migrations/<ts>_dataspace_tables.sql` | patrón RLS workspace de otras tablas tenant |
| Rutas API | `app/api/dataspaces/{catalog,publish,consume,transfers}/route.ts` | [execute/route.ts:27](../../app/api/integrations/execute/route.ts) (`requirePermission` + shape de respuesta) |
| Worker | `lib/workers/edc/sync-worker.ts` | [execution-worker.ts](../../lib/workers/execution-worker.ts) + alta en [start-workers.ts](../../scripts/start-workers.ts) |
| Env | `.env.local` / `.env.example` | `EDC_MANAGEMENT_URL`, `EDC_MANAGEMENT_API_KEY` (secret, sin `NEXT_PUBLIC_`) |
| Tests | `lib/executors/services/edc.executor.test.ts` | convención `*.test.ts` |

---

## 5. Contratos concretos (para escribir el código)

### 5.1 Executor `edc` (thin, stateless)
`ServiceExecutor` (firma real en [types.ts:66](../../lib/executors/types.ts)) — implementar `name`, `supportedOperations`, `execute`, `testConnection`:

```
supportedOperations:
  'catalog:browse'        params: { counterPartyAddress }         → catálogo DCAT
  'asset:publish'         params: { datasetId | dataAddress }      → { assetId }
  'policy:create'         params: { policy(ODRL) }                 → { policyId }
  'contract:define'       params: { assetId, policyId }            → { contractDefId }
  'contract:negotiate'    params: { counterPartyAddress, offerId } → { negotiationId }
  'contract:status'       params: { negotiationId }                → { state, agreementId? }
  'transfer:initiate'     params: { counterPartyAddress, agreementId, dataDestination }
                                                                   → { transferId }
  'transfer:status'       params: { transferId }                  → { state }
```
`execute()` = `switch(\`${resource}:${operation}\`)` → método del client. Devuelve `ExecuteResponse` (`{ success, data?, error?, meta? }`). Envuelve las llamadas en `withRetry({ serviceKey:'edc' })` + `CircuitBreaker`. Errores → `ClassifiedError`. `testConnection` → `GET {mgmt}/v3/version` (o el health del conector).

> Nota: el `AbortSignal` llega dentro de `parameters` (la ruta hace `parameters: withSignal`), no como campo de `ExecuteRequest`.

### 5.2 Cliente `EdcManagementClient` (`lib/dataspaces/edc-client.ts`)
Clase con config de env, `fetch` + `AbortSignal.timeout`, header `x-api-key`, y un método por endpoint de la Management API (los capturados en Fases 1-2 + recaptura v4): `createAsset`, `createPolicy`, `createContractDefinition`, `requestCatalog`, `startNegotiation`, `getNegotiation`, `startTransfer`, `getTransfer`, `getEdr`. Un solo punto que conoce paths/versiones → si v3→v4 cambia, se toca aquí.

### 5.3 Rutas `app/api/dataspaces/*` (workspace-scoped, con estado)
Patrón exacto de [execute/route.ts](../../app/api/integrations/execute/route.ts): `const ctx = await requirePermission('write'); if(!ctx.ok) return ctx.response;` → usar `ctx.workspaceId`/`ctx.userId`, escribir estado con `workspace_id`, responder `NextResponse.json({ success, data, error, meta })`.
- `GET  /api/dataspaces/catalog?partner=<credId>` → browse (partner desde credencial).
- `POST /api/dataspaces/publish` → publica un dataset como Asset+Policy+ContractDef; persiste en `dataspace_assets`.
- `POST /api/dataspaces/consume` → negocia + inicia transfer de un asset de partner; persiste `dataspace_transfers`; **encola el sync-worker**.
- `GET  /api/dataspaces/transfers` → lista los transfers del workspace.

### 5.4 Estado en Supabase (migración)
```
dataspace_assets     (id, workspace_id, dataset_id, edc_asset_id, edc_policy_id,
                      edc_contract_def_id, created_by, created_at)   -- RLS por workspace
dataspace_transfers  (id, workspace_id, direction('in'|'out'),
                      counterparty, edc_negotiation_id, edc_agreement_id,
                      edc_transfer_id, state, target_dataset_id,
                      created_by, created_at, updated_at)            -- RLS por workspace
```
Partner connection → `user_credentials` (service_type `edc`, credential_type `edcPartner`, `credentials_data: { counterPartyId, counterPartyAddress, protocol }`).

### 5.5 Worker `edc-sync-worker` (`lib/workers/edc/sync-worker.ts`)
Patrón BullMQ (audit §8): consume jobs `{ workspaceId, transferId, negotiationId }`, pollea `getTransfer`/`getNegotiation` vía el client, actualiza `dataspace_transfers.state`, re-encola mientras no sea terminal (`COMPLETED`/`TERMINATED`/`FINALIZED`). En `COMPLETED` de un consume → **deja el hook para Fase 4** (aterrizar en lakehouse). Alta en [start-workers.ts](../../scripts/start-workers.ts).

---

## 6. Runbook paso a paso

### Paso 0 — Prerrequisitos en el conector ✅ HECHO (2026-07-02 · ver [fase-3-findings.md](fase-3-findings.md))
- ✅ **Auth por API key** en la Management API: módulo `auth-tokenbased:0.17.0` + `web.http.management.auth.type=tokenbased` + `.auth.key`. Verificado: sin/incorrecta key → 401; con key → pasa. Cliente manda `x-api-key`.
- ✅ **Superficie recapturada → v4**: EDC 0.17.0 sirve v3 (deprecada) y **v4 en `/management/v4/`** (no `v4alpha`). Todos los endpoints que usamos existen en v4. Delta a verificar al implementar `startTransfer`: v4 retiró `dataDestination` del cuerpo.

### Paso 1 — `edc-client.ts`
Cliente tipado (env config, `x-api-key`, `withRetry`). Probar cada método contra el conector local (stack de Fase 2).

### Paso 2 — Credencial de partner
Entrada en `credential-map.ts` + schema de credencial `edcPartner` (counterPartyId/Address/protocol).

### Paso 3 — Executor + registry
`edc.executor.ts` (switch delegando en el client) + `['edc', edcExecutor]` en `registry.ts`. Verificar con `GET /api/integrations/execute` (discovery) que aparece.

### Paso 4 — Migración de estado
`dataspace_assets` + `dataspace_transfers` con RLS por workspace.

### Paso 5 — Rutas `app/api/dataspaces/*`
`catalog`, `publish`, `consume`, `transfers`. Auth `requirePermission`, estado scoped, encolar sync en `consume`.

### Paso 6 — `edc-sync-worker` + alta en start-workers
Poll de estados → update Supabase → hook Fase 4 en `COMPLETED`.

### Paso 7 — Prueba E2E desde Node
Contra el conector local: `publish` un dataset dummy → `catalog` (desde el "otro" conector) → `consume` → ver `dataspace_transfers` pasar a `COMPLETED` en Supabase, conducido **enteramente desde Node** (sin curl).

---

## 7. Entregables

1. `lib/dataspaces/edc-client.ts` (+ barrel) — cliente Management API v4.
2. `lib/executors/services/edc.executor.ts` + alta en registry + credential-map.
3. Migración `dataspace_assets` / `dataspace_transfers` (RLS).
4. `app/api/dataspaces/{catalog,publish,consume,transfers}/route.ts`.
5. `lib/workers/edc/sync-worker.ts` + alta en `start-workers.ts`.
6. Env documentado (`EDC_MANAGEMENT_URL`/`EDC_MANAGEMENT_API_KEY`) + auth en el launcher.
7. `docs/dataspaces/fase-3-findings.md`.

---

## 8. Definition of Done

- [ ] Management API del conector **autenticada** (x-api-key); Node se conecta con ella.
- [ ] Superficie de API **recapturada en v4** y fijada en el client.
- [ ] Executor `edc` registrado y visible en el discovery de Data Gateway.
- [ ] Desde Node (ruta/test), ciclo **browse → negotiate → transfer** contra el conector local, **sin curl**.
- [ ] Estado del transfer trackeado en `dataspace_transfers` (workspace-scoped, RLS).
- [ ] `edc-sync-worker` arranca con `start-workers` y actualiza estados.
- [ ] Credenciales/secretos fuera de git; escrituras con `workspace_id`.

---

## 9. Riesgos

| Riesgo | Mitigación |
|---|---|
| **Management API sin auth** (iam.mock) | Paso 0: añadir api-key auth antes de exponer el conector a Node. |
| **v4alpha inestable** (entidades v3/v4 colisionan; `dataDestination` fuera en transfer v4) | Recapturar y fijar en el client; un único punto de cambio. |
| **`ExecuteRequest` sin `workspaceId`** | Executor stateless; la persistencia scoped vive en `app/api/dataspaces/*`. |
| **Conector singleton vs estado multi-workspace** | Reparto de 3 planos (§2): env=conector, credencial=partner, tablas=estado. |
| **Acoplar Fase 4 antes de tiempo** | El worker sólo deja un **hook** en `COMPLETED`; el landing Iceberg es Fase 4. |
| **Secretos** | `EDC_MANAGEMENT_API_KEY` en env; nunca en git ni en logs (redacción de Pino). |

---

## 10. Qué desbloquea

- **Fase 4** (consumir → lakehouse): el `edc-sync-worker` ya detecta `COMPLETED`; sólo falta enganchar `withNativeControlPlane()` para registrar el snapshot Iceberg. (Recordar el hallazgo Fase 2: el sink S3 ignora el prefijo del `keyName` → aquí se resuelve el destino/clave.)
- **Fase 5** (zero-copy): el client y el executor ya existen; se añade el DataSource Lakekeeper y una operación `asset:publish` en modo tabla.
- **Fase 7** (UI): las rutas `app/api/dataspaces/*` son exactamente lo que consumirá la pestaña "Dataspaces".

---

## 11. Referencias de la auditoría (saltar al patrón)

| Concepto | Ruta | Líneas |
|---|---|---|
| Interfaz `ServiceExecutor` / `ExecuteRequest` / `ExecuteResponse` | `lib/executors/types.ts` | 10-165 |
| Registry (alta de executor) | `lib/executors/registry.ts` | 161-510 |
| Credential mapping | `lib/executors/utils/credential-map.ts` | 40-539 |
| Ruta execute (patrón auth+shape) | `app/api/integrations/execute/route.ts` | 27-212 |
| Auth helpers (`requirePermission`) | `lib/graphs/auth.ts` | 128-325 |
| RLS (`withRLSContext`) | `lib/db/supabase-rls.ts` | 115-200 |
| Resiliencia (`withRetry`/`CircuitBreaker`) | `lib/executors/resilience/` | — |
| Worker + arranque | `lib/workers/execution-worker.ts` · `scripts/start-workers.ts` | — |
| Template de executor | `lib/executors/services/_template.executor.ts` | 25-73 |

---

*Siguiente acción al ejecutar: Paso 0 — añadir auth por API key al launcher `services/edc-service/` y recapturar la superficie en v4.*
