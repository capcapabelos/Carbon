# Fase 3 — Hallazgos (en progreso)

> Approach: [fase-3-approach.md](fase-3-approach.md) · Arnés: [`services/edc-service/`](../../services/edc-service/)

---

## Paso 0 — Prerrequisitos ✅ (2026-07-02)

### A. Management API protegida con api-key ✅

- **Módulo:** `org.eclipse.edc:auth-tokenbased:0.17.0` añadido al launcher.
- **Config (por contexto):** en provider/consumer `.properties`:
  ```
  web.http.management.auth.type=tokenbased
  web.http.management.auth.key=dev-edc-mgmt-key
  ```
- **Cliente:** manda header `x-api-key: <key>`.
- **Verificado** (`probe-api-versions.sh`):
  | Caso | Resultado |
  |---|---|
  | sin key | **401** ✅ (protegida) |
  | key incorrecta | **401** ✅ |
  | key correcta | pasa auth → llega al handler (400 por body vacío; 200 con body válido) ✅ |
- **Regresión:** `run-cycle-s3.sh` (ya con `x-api-key`) → ciclo completo `COMPLETED` y objeto verificado en `consumer-inbox`. **La auth no rompe el flujo.**
- Dev key `dev-edc-mgmt-key` es local (no secreto); en prod viene de env/secret.

### B. Recaptura de la superficie de API → **v4** ✅

Descubrimiento contra el conector local (0.17.0):

- **EDC 0.17.0 sirve v3 (deprecada) _y_ v4 (actual)** bajo `/management/`.
- ❗ **v4 vive en `/management/v4/`**, NO en `/management/v4alpha/` (eso da 404). (La búsqueda web mencionaba "v4alpha"; en 0.17.0 el path estable es `v4`.)
- **Superficie v4 confirmada** (todos responden 400 = existen, con body inválido):
  `POST /management/v4/{assets/request, policydefinitions, contractdefinitions, catalog/request, contractnegotiations, transferprocesses}` + `GET /management/v4/{contractnegotiations,transferprocesses}/{id}` + `GET /management/v4/edrs/{id}/dataaddress`.
- No hay endpoint de descubrimiento de versiones (`/.well-known/api/version`, `/api/version`, `/management/version` → 404; el módulo `version-api` no está en `controlplane-base-bom`). Sondeo directo de paths, suficiente.

**Decisión:** el cliente de Fase 3 (`edc-client.ts`) apunta a **`/management/v4/`**.

**⚠️ Delta a verificar al implementar `startTransfer` (Paso 1):** en v4 se retiró `dataDestination` del cuerpo del transfer (release notes EDC). Confirmar la forma del `TransferRequest` v4 (probablemente el destino va referenciado de otra forma) cuando se escriba el método. El resto de payloads (assets/policy/contractdef/catalog/negotiation) mantienen la estructura JSON-LD de v3.

### Config para el cliente (dev)

```
EDC_MANAGEMENT_URL=http://localhost:19193/management   # provider local
EDC_MANAGEMENT_API_KEY=dev-edc-mgmt-key                # header x-api-key
```
(consumer local: `http://localhost:29193/management`, misma key)

---

## Estado

- **Paso 0 ✅** — Management API autenticada + superficie v4 mapeada.
- **Siguiente (Paso 1):** `lib/dataspaces/edc-client.ts` contra `/management/v4/`, con `x-api-key`, `withRetry` y `AbortSignal`. Verificar la forma del transfer v4.
