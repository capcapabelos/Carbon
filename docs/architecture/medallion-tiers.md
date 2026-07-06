# 🥉🥈🥇 Medallion — Tiers de calidad del dataset (Visión + Approach)

> **Documento vivo.** Fija el norte y el approach de fases; el detalle de cada fase se refina cuando se aborde.
>
> **La tesis:** introducir un segundo eje de clasificación del dataset — el **tier medallion** (`bronze` / `silver` / `gold`) — que denota **calidad/madurez**, ortogonal al `WarehouseKind` (forma) que ya existe. Todo lo que entra de un source nace **bronze**; mediante limpieza y conformado se **promociona** a silver y gold; las apps, ML y features consumen preferentemente **gold**.
>
> Se monta ENCIMA del Warehouse ([warehouse-reorg.md](warehouse-reorg.md)) y consume la facade ([dataspace-router.md](dataspace-router.md)). Grounded en el substrato verificado (2026-07-06).

---

## 1. La visión en una frase

**El tier no reorganiza el storage; es un atributo de primera clase del dataset que denota su calidad.**

Bronze = crudo del origen, append-only, reproducible. Silver = limpio, validado, conformado. Gold = curado, listo para consumo. La **promoción** entre tiers es un **pipeline** (con quality gates), no un flag manual arbitrario.

---

## 2. El insight: un segundo eje ortogonal

Carbon ya tiene el patrón a copiar. [`lib/datasets/warehouse-kind.ts`](../../lib/datasets/warehouse-kind.ts) es el **SSOT de un eje de clasificación** (`table` / `volume` / `unstructured`), derivado de la *forma* del dato, con color en la UI. El tier es **un segundo eje**:

| Eje | Pregunta | Naturaleza | Fuente | Color en UI |
|---|---|---|---|---|
| **`kind`** (existe) | ¿Qué *forma* tiene? | Derivado del shape — **inmutable** | `warehouse-kind.ts` | hoy: verde/púrpura/gris |
| **`tier`** (nuevo) | ¿Qué *calidad/madurez*? | **Estado mutable** — se promociona | columna `datasets.tier` | bronce/plata/oro (solo `table`) |

La distinción de fondo:

- `kind` se **deriva** (no se guarda) porque no cambia jamás.
- `tier` se **guarda** (columna) porque es **estado mutable** — la promoción bronze→silver→gold **es** el cambio de ese campo.

Esto evita el antipatrón nº1 del canon Databricks ("tratar medallion como jerarquía de storage y no como contrato"): el tier es un atributo del dataset, no una reorganización física de catálogos.

---

## 3. La pieza central — el tipo global `lib/datasets/tier.ts` (a construir)

**Un solo módulo** SSOT del tipo + su identidad visual (color) + su semántica. Espeja `warehouse-kind.ts`. Todo lo demás importa de aquí.

```typescript
// lib/datasets/tier.ts
export type DatasetTier = 'bronze' | 'silver' | 'gold';

export const TIER_META: Record<DatasetTier, {
  label: string; color: string; rank: number; description: string;
}> = {
  bronze: { label: 'Bronze', color: '#B87333', rank: 0,
    description: 'Datos crudos del origen, sin limpiar. Append-only, reproducibles.' },
  silver: { label: 'Silver', color: '#AAB4BE', rank: 1,
    description: 'Limpio, validado, conformado. Vista empresarial de la entidad.' },
  gold:   { label: 'Gold',   color: '#D4AF37', rank: 2,
    description: 'Curado y listo para consumo: apps, ML, BI.' },
};

export const DEFAULT_TIER: DatasetTier = 'bronze';

export function canPromote(from: DatasetTier, to: DatasetTier): boolean {
  return TIER_META[to].rank === TIER_META[from].rank + 1; // solo +1 escalón
}
```

Un color se cambia en un sitio. Un cuarto tier futuro (`platinum`) se añade en un sitio. **Esto es lo que desbloquea las configs por servicio**: cada servicio pregunta a este módulo, no reinventa el enum.

> Colores: valores de marca provisionales (bronce/plata/oro). Se afinan contra el [dark surface canon](../../) (contraste sobre `--ws-canvas`) al implementar la UI.

---

## 4. Persistencia — `tier` como columna de primera clase

```sql
-- supabase/migrations/2026xxxx_dataset_tier.sql
ALTER TABLE datasets
  ADD COLUMN tier text NOT NULL DEFAULT 'bronze'
  CHECK (tier IN ('bronze','silver','gold'));

CREATE INDEX idx_datasets_tier ON datasets (workspace_id, tier);
```

- **Ingesta de source** ([app/api/datasets/ingest/route.ts](../../app/api/datasets/ingest/route.ts)) → cae en `bronze` por el DEFAULT, sin tocar nada. ("todo lo de sources entra como bronze".)
- **Derivados** (pipeline transform/join/split, deploy) → el output declara su tier. Herencia por defecto: `max(rank de inputs)` o explícito en la config del building block. Aquí cuelgan luego las quality gates (silver→gold condicionado a validación).
- **Indexable / RLS-friendly** — no es un string perdido en un JSONB de governance. Un simple `.select(...,'tier')` lo trae.

**Descartadas:** (B) reusar `status` — confunde lifecycle con calidad; (C) `governance.classification` en JSONB — no es SSOT, no indexable.

---

## 5. Identidad visual — el tier colorea la tabla

Hoy el color en [WarehouseTab.tsx:20-23](../../components/workspace/tabs/warehouse/WarehouseTab.tsx) codifica el `kind` (verde tabla / púrpura volumen / gris unstructured). La frase del norte *"bronze dataset — th color bronze"* (`th` = icono de tabla) resuelve la tensión:

- **Datasets `kind='table'`** (los que fluyen por el medallion): el icono `th` se pinta con **el color del tier** → bronce / plata / oro. El icono dice *"soy tabla"*; el color dice *"soy bronze"*.
- **Volumes y unstructured**: mantienen su color de kind (no participan del tiering tabular).

Componente reutilizable `<TierBadge tier=... />` tirando de `TIER_META[tier]`, importado por el árbol del Warehouse y las cabeceras de detalle (SourceDetailView, DatasetDetailView, DataAssetView).

---

## 6. Approach por fases

> Cada fase es **shippable e independiente**. F1 es puramente aditiva (nada rompe). F2 y F3 construyen encima sin retocar F1. Orden estricto: **el tipo global (F1) es prerequisito de todo lo demás.**

---

### 🥉 F1 — El tipo global existe y se ve *(fundacional, aditivo)*

**Objetivo:** que `DatasetTier` sea un ciudadano de primera clase — definido una vez, persistido, y visible en el Warehouse. Al terminar, todo dataset tiene tier (todo lo existente = bronze) y el árbol lo pinta.

| Paso | Qué | Dónde | Notas |
|---|---|---|---|
| **F1.1** | Crear el SSOT `tier.ts` | `lib/datasets/tier.ts` (nuevo) | `DatasetTier` + `TIER_META` (color/label/rank/description) + `DEFAULT_TIER` + `canPromote`. Espeja `warehouse-kind.ts`. **Sin dependencias — primer commit.** |
| **F1.2** | Migración de la columna | `supabase/migrations/2026xxxx_dataset_tier.sql` (nuevo) | `tier text NOT NULL DEFAULT 'bronze' CHECK(...)` + índice `(workspace_id, tier)`. Backfill implícito por el DEFAULT. |
| **F1.3** | Exponer tier en la lectura | [`app/api/dataspace/catalog/route.ts:39`](../../app/api/dataspace/catalog/route.ts) | Añadir `tier` al `.select(...)` de `datasets`. |
| **F1.4** | Propagar al tipo UI | [`WarehouseTab.tsx:33-51`](../../components/workspace/tabs/warehouse/WarehouseTab.tsx) (`DsItem`) | Añadir `tier?: DatasetTier` a `DsItem`. |
| **F1.5** | Componente `<TierBadge>` | `components/workspace/shared/TierBadge.tsx` (nuevo) | Chip que lee `TIER_META[tier]`. Reutilizable en árbol + detalles. |
| **F1.6** | Colorear el icono de tabla por tier | [`WarehouseTab.tsx:20-23, 433`](../../components/workspace/tabs/warehouse/WarehouseTab.tsx) | Para `kind='table'`: color del icono `th` = `TIER_META[tier].color`. Volumes/unstructured intactos. Añadir `<TierBadge>` junto al nombre. |
| **F1.7** | Threading al contrato de consumo | [`consumption-contract.ts`](../../lib/lakehouse/consumption-contract.ts) (`DatasetDescriptor` / `GovernanceBlock`) | Añadir `tier` para que el consumo lo conozca (no lo usa aún; solo lo transporta). |

**Criterio de aceptación F1:** abro el Warehouse → cada tabla muestra su color de tier + badge; todo lo existente aparece como Bronze; typecheck/lint verdes; nada de lo actual cambia de comportamiento.

---

### 🥈 F2 — Promoción *(el tier se vuelve mutable con intención)*

**Objetivo:** poder mover un dataset de tier, y que los derivados hereden tier correctamente. Aquí el medallion empieza a "fluir".

| Paso | Qué | Dónde | Notas |
|---|---|---|---|
| **F2.1** | Endpoint de promoción | `app/api/datasets/[id]/tier/route.ts` (nuevo) | `PATCH { tier }`. Valida con `canPromote` (solo +1 escalón, o permitir demote explícito). RLS por workspace. |
| **F2.2** | Acción en UI | Cabeceras de detalle: `DatasetDetailView`, `SourceDetailView`, `DataAssetView` | Botón "Promover a Silver/Gold" con confirm. Optimistic update del badge. |
| **F2.3** | Herencia en outputs de pipeline | [`dataset-output-materialiser.ts`](../../lib/workers/pipelines/dataset-output-materialiser.ts) + `WriteRequest.sourceRefs` | El output derivado hereda `tier = max(rank de inputs)` por defecto; override explícito en la config del building block. |
| **F2.4** | Quality gates silver→gold | motor de pipeline / expectations | La promoción a gold **condicionada** a que pasen las expectations de calidad. Empieza como advisory; endurece a gate duro después. |

**Criterio de aceptación F2:** promuevo un bronze a silver desde la UI y persiste; un pipeline sobre un silver produce un output silver por defecto; intentar saltar bronze→gold se bloquea (o avisa).

---

### 🥇 F3 — Configs por servicio *(cosechar el tipo global)*

**Objetivo:** que cada servicio de la app tenga una política declarativa contra `DatasetTier`. Trivial porque todos importan el mismo módulo.

| Servicio | Política | Dónde |
|---|---|---|
| **ML / features** | Consumir **solo `gold`** (o avisar fuerte si no). | pickers de `predict`/model manager |
| **Dashboards / BI** | Preferir `gold`; badge de aviso sobre `bronze`. | [`DataSourcePanel.tsx`](../../components/workspace/tabs/dashboards/data/DataSourcePanel.tsx) |
| **SQL editor / Jupyter / Map** | Filtrar/agrupar el picker "add data" por tier. | pickers respectivos (ver [[warehouse-picker-propagation]]) |
| **Governance / Lineage** | Espejar `tier` → table-property `layer` de la Iceberg para checks programáticos. | write path (diferido, ver §7) |

Patrón: una sola función de política por servicio, p.ej. `allowedTiers(service): DatasetTier[]`, viviendo cerca de `tier.ts` o inline. **Ningún servicio redefine el enum.**

**Criterio de aceptación F3:** el picker de ML solo ofrece (o prioriza) gold; los demás pickers muestran el tier y filtran; cero duplicación del enum en la codebase.

---

### Resumen de orden

```
F1 (tipo global + columna + UI)  ─── aditivo, no rompe nada ─── PRIMERO
   └─ F2 (promoción + herencia + gates)      ─── requiere F1
        └─ F3 (config por servicio)          ─── requiere F1 (y F2 para gates)
```

---

## 7. Decisión: columna ahora, schema-per-layer diferido

El canon Databricks/Unity Catalog es **schema-por-capa** (`catalog.bronze.tabla`). Pero en Carbon los `schemas` hoy están **alineados por proyecto** (`legacy_project_id`), no por capa. Forzar schemas bronze/silver/gold ahora colisiona con esa realidad.

**Decisión:** `tier` como **columna de primera clase** ahora (ortogonal al schema-por-proyecto), y *más adelante* espejarlo en un table-property `layer` de la Iceberg para lineage/governance programático. **Reversible:** si algún día se quiere la organización física schema-por-capa, la columna se convierte en el tag y no se pierde nada.

---

## 8. Reglas heredadas del canon (para no reimplementar mitos)

- **Bronze append-only e inmutable** = fuente de reproceso. No se limpia ni deduplica en bronze.
- **Nunca escribir directo a silver** — siempre pasa por bronze primero (reprocesabilidad).
- **Silver no agrega** — debe tener ≥1 representación validada y NO agregada de cada registro. Los KPIs/agregados van a gold (evita "semantic sprawl").
- **Idempotencia** en silver/gold (merge por clave, no append ciego).
- **Retention/lifecycle** explícito en bronze (o crece sin control).

Fuentes: [Databricks medallion](https://docs.databricks.com/aws/en/lakehouse/medallion), [Unity Catalog + medallion](https://unitycatalog.io/blogs/building-the-medallion-architecture-with-unity-catalog/).

---

## Estado

- **2026-07-06** — Reconocimiento hecho (naturaleza del dataset/Warehouse + canon Databricks). Approach fijado.
  - ✅ **F1.1** — `lib/datasets/tier.ts` (SSOT: `DatasetTier`, `TIER_META`, `canPromote`, `inheritedTier`, `asTier`).
  - ✅ **F1.2** — `supabase/migrations/20261241_datasets_tier_column.sql` (`tier` NOT NULL DEFAULT 'bronze' CHECK + índice `(workspace_id,tier)`).
  - ✅ **F1.3** — `tier` añadido al SELECT de `catalog/route.ts` (fluye al árbol sin más — las filas pasan tal cual).
  - ✅ **F1.4** — `DsItem` lleva `tier` en `WarehouseTab.tsx`.
  - ✅ **F1.5** — `components/workspace/shared/TierBadge.tsx` (pill + modo `dot`, lee `TIER_META`).
  - ✅ **F1.6** — árbol: icono `th` coloreado por tier + tooltip `Dataset · <Tier>`; cabecera de detalle: icono grande por tier + `<TierBadge>` (solo `kind='table'`).
  - ✅ **F1.7** — `tier` en `DatasetDescriptor` (top-level, ortogonal a `kind`) + hidratado en `item-consumption.ts` (`resolveIdentity` select + `ResolvedItem` + descriptor, vía `asTier`).
  - **Typecheck project-wide: 0 errores.** **F1 CERRADA (código).**

> ⚠️ **Prerequisito de runtime:** la migración `20261241` debe estar aplicada a la BD del entorno antes de servir — el catálogo e item-consumption ya hacen `SELECT ... tier ...`. Sin aplicar, esas rutas dan `column datasets.tier does not exist`. En deploy se aplica con el resto de migraciones.

- **2026-07-06 (F2)** — Promoción. Typecheck project-wide 0 errores.
  - ✅ **F2.1** — endpoint: extendido `PATCH /api/dataspace/datasets/[id]` para aceptar `{ tier }`. Regla: SUBIR solo +1 escalón (`canPromote`, bloquea bronze→gold con 409); BAJAR/igual permitido (corrección). Gate de tenencia por `workspace_id`.
  - ✅ **F2.2** — UI: callback `promoteItem` (optimistic) + botón "Promover a <Tier>" en la cabecera de detalle (solo `kind='table'` y si hay tier superior).
  - ✅ **F2.3** — herencia: el output de pipeline hereda el tier del source vía `inheritedTier` (chokepoint `createDatasetArtifact` → columna `tier` en el INSERT con `COALESCE(...,'bronze')`; `loadSourceDataset` ahora SELECT `tier`). Evita que un source silver/gold se degrade a bronze en la derivación.
  - ⏳ **F2.4** — quality gates silver→gold: **diferido (advisory)**. La ejecución de expectations está marcada no-funcional (diferida a Karma); montar un gate que siempre pasa sería peor. El gate ESTRUCTURAL (promoción de un solo escalón) sí está aplicado. **F2 CERRADA (código), F2.4 pendiente de infra de calidad.**

- **2026-07-06 (F3)** — Config por servicio. Typecheck project-wide 0 errores.
  - ✅ **F3.1** — SSOT de política: `lib/datasets/tier-policy.ts`. Mapa declarativo `TierConsumer → { mode: off|prefer|require, tier }` + helpers `tierPolicy`, `isDatasetAllowed`, `tierNotice`. Filosofía **"prefer, don't brick"**: todo nace bronze, así que ML/BI arrancan en `prefer gold` (avisa, no bloquea); endurecer a `require` es 1 línea aquí.
  - ✅ **F3.2** — cableado en el **linchpin**: `WarehousePickerModal` (el picker compartido de TODOS los building blocks). Nuevo prop `consumer`; pinta el **dot de tier** en cada tabla; aplica la política (`require`→deshabilita + '⛔', `prefer`→seleccionable + '⚠'). `tier` añadido a `WhLeaf` + `WarehousePick`. Como default=`generic`(off), los 10 pickers ya muestran el dot gratis.
  - ✅ **F3.3** — consumidores ML etiquetados `consumer="ml"`: `DataSourceSelector` (training data) + `MLModelWizard`. El resto hereda el dot vía default; se etiquetan cuando tengan política propia.
  - **F3 CERRADA (código).** Pendiente opcional: etiquetar dashboards/map/otros con su `consumer`; mirror `tier→layer` en Iceberg table-property (governance, diferido).

---

## Estado global

**F1 + F2 + F3 cerradas a nivel de código, typecheck project-wide 0 errores.** El paradigma medallion es un ciudadano de primera clase: tipo global (`tier.ts`) + política por servicio (`tier-policy.ts`) + persistencia + UI (badge, color, promoción) + herencia en derivación + gating en el picker compartido. **Sin verificar en navegador** (requiere migración `20261241` aplicada + auth + datos).
