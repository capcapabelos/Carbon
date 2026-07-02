# Fase 3 — Roadmap de iteración (integración Node del conector)

> **Documento padre:** [fase-3-approach.md](fase-3-approach.md) · **Base:** [fase-3-findings.md](fase-3-findings.md) (Paso 0+1 ✅, deltas v4)
> **Qué es:** el plan de ejecución de lo que queda de Fase 3, reorganizado en **iteraciones shippables**. Los antiguos "Paso 2 (credencial)" y "Paso 3 (executor)" se **ensamblan en una sola iteración** (van acoplados: el executor resuelve credenciales, no tiene sentido probar uno sin el otro).

---

## Estado de partida

- **Paso 0 ✅** — Management API con api-key (`x-api-key`) + superficie **v4** (`/management/v4/`).
- **Paso 1 ✅** — `lib/dataspaces/edc-client.ts` validado end-to-end contra v4 en vivo.
- **Formas v4 canónicas** (de [fase-3-findings.md](fase-3-findings.md)) que las iteraciones DEBEN usar al construir payloads:
  - entidades exigen `@type` (`Asset`+`DataAddress`, `PolicyDefinition`, `ContractDefinition`, `CatalogRequest`, `TransferRequest`);
  - respuestas JSON-LD **limpio** (catálogo: `dataset`/`hasPolicy`, offer id en `dataset[].hasPolicy[].@id`);
  - transfer `@type=TransferRequest` con `dataDestination` (sigue válido en 0.17.0);
  - estados: neg `…→FINALIZED`, transfer `…→COMPLETED`.

## Principio de iteración

Cada iteración = **una rebanada vertical shippable con su propia verificación**. No se pasa a la siguiente sin verde. El cliente (`edc-client.ts`) es transporte; **quien arma el payload v4 (con `@type`) es el caller** (executor/rutas).

---

## Iteración 1 — Executor `edc` (nº88) + credencial de partner ⭐ (ex Pasos 2+3)

**Objetivo:** que EDC sea un conector de primera clase del Data Gateway: operaciones `resource:operation` ejecutables vía el executor registry, resolviendo la conexión a un partner por credencial y al **nuestro** conector por env.

**Piezas:**

1. **Credencial de partner** — entrada en [credential-map.ts](../../lib/executors/utils/credential-map.ts):
   ```ts
   edc: { serviceType: 'edc', credentialType: 'edcPartner' },
   ```
   Schema `edcPartner` (en `user_credentials.credentials_data`):
   ```
   { counterPartyId: string, counterPartyAddress: string,   // DSP del partner
     protocol?: string }                                     // default dataspace-protocol-http:2025-1
   ```
   > El endpoint de **nuestro** conector NO es credencial: viene de env `EDC_MANAGEMENT_URL`/`_API_KEY` (ver `getEdcClientFromEnv`).

2. **Executor** — `lib/executors/services/edc.executor.ts`, `ServiceExecutor` ([types.ts:66](../../lib/executors/types.ts)), **thin y stateless** sobre `EdcManagementClient`. Construye payloads **v4** (`@type`). Operaciones:

   | `resource:operation` | lado | params | usa cred partner | payload v4 |
   |---|---|---|---|---|
   | `catalog:browse` | consumer | `{}` (partner de la credencial) | sí | `{@type:CatalogRequest, counterPartyId, counterPartyAddress, protocol}` |
   | `asset:publish` | provider | `{assetId, dataAddress}` | no (env) | `{@type:Asset, @id, properties, dataAddress:{@type:DataAddress,…}}` |
   | `policy:create` | provider | `{policyId, policy}` | no | `{@type:PolicyDefinition,@id,policy}` |
   | `contract:define` | provider | `{id, accessPolicyId, contractPolicyId, assetsSelector}` | no | `{@type:ContractDefinition,…}` |
   | `contract:negotiate` | consumer | `{offerId, assetId}` | sí | `{@type:ContractRequest, counterParty…, policy:{@id:offerId,@type:Offer,assigner,target}}` |
   | `contract:status` | consumer | `{negotiationId}` | no | GET → `{state, contractAgreementId?}` |
   | `transfer:initiate` | consumer | `{agreementId, dataDestination}` | sí | `{@type:TransferRequest, contractId, transferType, dataDestination:{@type:DataAddress,…}}` |
   | `transfer:status` | consumer | `{transferId}` | no | GET → `{state}` |

   - `execute()` = `switch(\`${resource}:${operation}\`)` → método del client; devuelve `ExecuteResponse` `{success,data,error,meta}`.
   - Envolver en `withRetry({serviceKey:'edc'})` (ya lo hace el client) y **mapear `ClassifiedError` → `{success:false,error}`** (nunca lanzar en el executor).
   - `testConnection(creds)` → `client.testConnection()`.
   - Declarar `supportedOperations` (las de arriba) + `supportedContracts` (`['outbound','inbound','governed']` según provider/consumer).

3. **Alta en registry** — [registry.ts](../../lib/executors/registry.ts): `import { edcExecutor }` + `['edc', edcExecutor]` en `executorMap`.

**Verificación Iteración 1:**
- `GET /api/integrations/execute` (discovery) lista `edc` con sus operaciones.
- Smoke del executor (extender `scripts/dataspaces/edc-smoke.ts` o uno nuevo): llamar `edcExecutor.execute({resource:'catalog',operation:'browse',…})` contra el conector local y ver `{success:true, data:<catálogo>}`.

---

## Iteración 2 — Estado + Rutas `app/api/dataspaces/*`

**Objetivo:** la capa workspace-scoped con estado (lo que la UI de Fase 7 consumirá).

**Piezas:**
1. **Migración** `supabase/migrations/<ts>_dataspace_tables.sql` (RLS por workspace):
   - `dataspace_assets(id, workspace_id, dataset_id, edc_asset_id, edc_policy_id, edc_contract_def_id, created_by, created_at)`
   - `dataspace_transfers(id, workspace_id, direction, counterparty, edc_negotiation_id, edc_agreement_id, edc_transfer_id, state, target_dataset_id, created_by, created_at, updated_at)`
2. **Rutas** (patrón [execute/route.ts:27](../../app/api/integrations/execute/route.ts): `requirePermission` + `{success,data,error,meta}`; escrituras con `workspace_id`):
   - `GET  /api/dataspaces/catalog?partner=<credId>` → browse (partner de la credencial).
   - `POST /api/dataspaces/publish` → publica dataset como Asset+Policy+ContractDef; persiste `dataspace_assets`.
   - `POST /api/dataspaces/consume` → negocia + inicia transfer; persiste `dataspace_transfers`; **encola el sync-worker** (Iteración 3).
   - `GET  /api/dataspaces/transfers` → lista del workspace.

**Verificación:** desde una route (o test), publicar y luego consumir contra el conector local, y ver filas en `dataspace_transfers` (RLS).

---

## Iteración 3 — Worker de sincronización

**Objetivo:** seguir los estados async y dejar el **hook para Fase 4** (aterrizaje Iceberg).

**Piezas:** `lib/workers/edc/sync-worker.ts` (BullMQ, patrón [execution-worker.ts](../../lib/workers/execution-worker.ts)):
- consume `{workspaceId, transferId, negotiationId}`; pollea `getTransfer`/`getNegotiation` vía el client; actualiza `dataspace_transfers.state`; re-encola mientras no sea terminal.
- en `COMPLETED` de un `consume` → **hook Fase 4** (registrar snapshot Iceberg con `withNativeControlPlane()`; recordar el hallazgo Fase 2: el sink S3 ignora el prefijo del keyName → resolver clave/destino aquí).
- alta en [start-workers.ts](../../scripts/start-workers.ts).

**Verificación:** `consume` → el worker lleva el transfer a `COMPLETED` y lo refleja en Supabase.

---

## Iteración 4 — E2E desde Node + cierre Fase 3

**Objetivo:** el ciclo completo conducido por Carbon, sin curl, y cerrar la DoD de Fase 3.
- Test/route: `publish` → `catalog` → `consume` → `transfers` refleja `COMPLETED`.
- `fase-3-findings.md` actualizado; `.env.local` con `EDC_*`.

---

## Contratos de datos (resumen)

- **Credencial `edcPartner`** (`user_credentials`): `{counterPartyId, counterPartyAddress, protocol}`.
- **Env (conector propio):** `EDC_MANAGEMENT_URL`, `EDC_MANAGEMENT_API_KEY`.
- **Tablas:** `dataspace_assets`, `dataspace_transfers` (RLS workspace).
- **Payloads:** v4 con `@type` (tabla Iteración 1).

---

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Payloads v4 mal formados (`@type`, JSON-LD limpio) | Usar las formas capturadas en Paso 1; centralizar constructores en el executor. |
| `ExecuteRequest` sin `workspaceId` | Executor stateless; persistencia en `app/api/dataspaces/*` (que sí tienen `ctx.workspaceId`). |
| Ops provider-side no necesitan credencial | Ruta con `skipCredentials`/`noCredentialsNeeded` para `asset:publish`/`policy:create`/`contract:define`. |
| Acoplar Fase 4 | Iteración 3 sólo deja un **hook** en `COMPLETED`; el landing Iceberg es Fase 4. |
| Secretos | Endpoint/key del conector en env; credenciales partner en `user_credentials` (cifrado + RLS); nunca en git/logs. |

## Definition of Done (Fase 3)

- [ ] Executor `edc` registrado y en el discovery de Data Gateway.
- [ ] Credencial `edcPartner` resoluble; ops provider-side sin credencial.
- [ ] `dataspace_assets`/`dataspace_transfers` con RLS por workspace.
- [ ] `app/api/dataspaces/{catalog,publish,consume,transfers}` operativas (auth + estado).
- [ ] `edc-sync-worker` arranca con `start-workers` y refleja estados; hook Fase 4 listo.
- [ ] Ciclo E2E desde Node (publish→catalog→consume→COMPLETED) sin curl.

---

*Siguiente acción al ejecutar: Iteración 1 — `edc.executor.ts` + credencial de partner + alta en registry, verificado por discovery + smoke del executor.*
