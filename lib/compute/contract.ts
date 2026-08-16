// lib/compute/contract.ts
// ============================================================================
// 🪨 LA PIEDRA — el contrato de consumo del dataspace (la fuente de verdad).
// ============================================================================
//
// El lenguaje COMÚN con el que cada building block / recurso de Carbon (pipelines,
// notebooks, ontología, training studio, apps, dashboards, graph, exports, queries,
// SDK, agentes) habla con el "tridente":
//
//     R2 (bytes Parquet)  +  Lakekeeper (punteros Iceberg)  +  Postgres (metadata + gobernanza)
//
// Un consumidor ("puerto") pide un item por su IDENTIDAD LÓGICA y recibe un
// `DatasetHandle`: un descriptor AUTO-DESCRITO (schema, PK, identidad, frescura,
// gobernanza, slot de credencial) + métodos YA ENLAZADOS a la fuente/sink/snapshot
// resueltos. Nunca vuelve a orquestar a mano schema-fetch + puntero + frescura +
// seam + decode; nunca ve un path de R2 ni una llave; nunca lleva lógica de datos
// propia.
//
// ESTE FICHERO ES SOLO TIPOS — cero runtime. Todo lo demás (la facade
// `loadItemForConsumption`, el veneer de servicio, el credential vending) DERIVA de
// este contrato. Diseño: docs/architecture/dataspace-router.md · fases:
// docs/architecture/source-of-truth.md.
//
// Principio: REÚSA, no reinventa. Los tipos aquí componen estructuralmente con el
// substrato ya verificado (read-router / write-router / read-client / freshness /
// iceberg-native-write) — se re-exportan sus vocabularios para que el puerto tenga
// un ÚNICO punto de import.
// ============================================================================

// ── Vocabularios reusados del substrato (re-export para import único) ──────────
export type { FilterOp, IcebergFilter, DistinctValue, OrderBy } from '../lakehouse/read-client';
export type { Freshness } from '../lakehouse/port-registry';
export type { DatasetTier } from '@/lib/datasets/tier';

import type { IcebergFilter, DistinctValue, OrderBy } from '../lakehouse/read-client';
import type { Freshness } from '../lakehouse/port-registry';
import type { DatasetTier } from '@/lib/datasets/tier';

// ── Versión del contrato de la puerta (congelado — A2) ──────────────────────────
/** La versión del contrato de la puerta (Junction). `v1.3` (P·1): **la paginación
 *  es del RESULTADO** — `offset`/`limit` sobre un orden declarado y anclado a un
 *  snapshot, en vez del keyset sobre `__row_index` estampado en la fila. Sobre
 *  `v1.2` (2ª entrada `runQuery` + `GovernanceContext` + ejes `Substrate`/`Engine`)
 *  y `v1.1` (branchId Lazy-COW). Todo cambio de FORMA de la puerta sube esta
 *  versión. Ancla runtime: `DOOR_CONTRACT_VERSION` en `lib/compute/junction.ts`.
 *  Ver docs/architecture/junction.md · docs/architecture/p1-pagination-of-the-result.md. */
export type ContractVersion = 'v1.3';

// ── Fila / valor ──────────────────────────────────────────────────────────────
/** Una fila de negocio. D-4: son exactamente las columnas del esquema — ya no hay
 *  columnas de identidad reservadas que estampar ni que retirar. */
export type Row = Record<string, unknown>;

/** Modo de escritura (alineado con lib/lakehouse/iceberg-native-write). */
export type WriteMode = 'replace' | 'upsert' | 'append';

/** Intención declarada por el puerto — el catálogo/router actúa como el único
 *  Policy Decision + Enforcement Point sobre (identity, intent, principal). */
export type Intent = 'read' | 'write' | 'stream';

// ── Los DOS EJES ORTOGONALES: substrato ⊥ motor (F2) ──────────────────────────
// Hasta F2 un solo enum (`'postgres'|'iceberg'`) hacía DOBLE trabajo: nombraba a la
// vez DÓNDE viven los bytes y QUIÉN los computa — y en cuanto DuckDB lee/escribe
// Iceberg, `iceberg` deja de nombrar un ejecutor y el discriminante MIENTE. F2 los
// separa: el router resuelve el SUBSTRATO; el motor es una decisión aparte (política
// del gateway, no propiedad del catálogo). Ver docs/architecture/junction.md §4.

/** Dónde viven los bytes (formato/substrato) — ORTOGONAL al motor.
 *  `pg` = JSONB en `dataset_rows` (legacy, en retiro) · `iceberg` = Parquet en R2
 *  bajo Lakekeeper. Es lo que resuelven read-router/write-router. */
export type Substrate = 'pg' | 'iceberg';

/** Quién computa — el eje MOTOR. La PLURALIDAD vive en el substrato `iceberg`: los
 *  tres motores (`mlrunner` pyiceberg-bulk, `duckdb` interactivo+DML, `karma` read
 *  nativo) hablan la MISMA cintura (Lakekeeper + FQN física), así que añadir un motor
 *  es un adaptador, no tocar cada call-site. `pg` es el motor del substrato legacy
 *  (la query JSONB del caller). Contrato: `lib/compute/engine-adapter.ts`. */
export type Engine = 'duckdb' | 'karma' | 'mlrunner' | 'pg' | 'spark';

// ── Schema del item (SSOT = datasets.schema; compatible con NativeWriteColumns /
//    DatasetColumn por tipado estructural) ─────────────────────────────────────
export interface ItemSchemaColumn {
  name: string;
  /** BASE_TYPE canónico o tipo SQL crudo (normalizeDbType resuelve ambos). */
  type?: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
}

// ── Identidad LÓGICA del item (nunca un path físico) ───────────────────────────
/** Referencia a un item por identidad lógica. El router posee la resolución
 *  identidad → `namespace.ds_{id}` → metadata.json → bytes.
 *
 *  `branchId` (v1.1) direcciona una VERSIÓN del item — una branch (Lazy-COW). Es
 *  identidad lógica, no un path: el equivalente a `table@branch` de Iceberg/Nessie.
 *  El router resuelve el overlay: si la branch tiene override committed para este
 *  dataset lee su capa (`dataset_branch_rows`, plano PG); si no, hereda la base
 *  (resolución normal Iceberg/PG). Ausente/undefined = branch por defecto (base). */
export type ItemRef =
  | { datasetId: string; namespace?: string; branchId?: string }
  | { workspaceId: string; nameOrId: string; namespace?: string; branchId?: string };

// ── Quién consume (para gate de política/modo/frescura) ────────────────────────
/** Los registries de reader (port-registry) y writer (port-registry) son namespaces
 *  DISJUNTOS. Un puerto de solo-lectura da `readerId` (o `portId`); uno de
 *  solo-escritura da `writerId` (o `portId`); uno read+write da ambos. `portId` es
 *  la conveniencia cuando el mismo id sirve para su intención. */
export interface Principal {
  /** Id por defecto para reader y writer cuando el puerto usa el mismo. */
  portId?: string;
  /** Id del reader (port-registry) — resuelve la fuente de lectura. Default: portId. */
  readerId?: string;
  /** Id del writer (port-registry) — resuelve el sink. Default: portId. */
  writerId?: string;
  workspaceId?: string | null;
  userId?: string | null;
  /** Propósito de acceso (para gobernanza purpose-based / auditoría). */
  purpose?: string;
}

// ── Contrato de consistencia EXPLÍCITO (espejo de DatasetRowSource) ────────────
export interface FreshnessVerdict {
  /** El SUBSTRATO resuelto para ESTE acceso tras el gate de modo + frescura. */
  source: Substrate;
  /** STRICT (read-your-writes) o EVENTUAL (lag-tolerant). */
  policy: Freshness;
  /** Un snapshot succeeded cubre la última txn committed → STRICT puede servir Iceberg. */
  caughtUp: boolean;
  /** Existe algún snapshot succeeded → EVENTUAL puede servir Iceberg. */
  hasSnapshot: boolean;
  snapshotId: number | null;
  /** Por qué se resolvió así (observabilidad/canary). */
  reason: string;
}

// ── Procedencia + gobernanza adherida al item (carrier = project_files.metadata) ─
/** Procedencia del item. Los campos gobernados conocidos tienen slot explícito;
 *  el resto es libre (project_files.metadata es JSONB). Se PROPAGA en derivación:
 *  un output hereda la unión de la procedencia de sus `sourceRefs`. */
export interface ProvenanceBlock {
  /** Origen ('edc_consumer', 'pipeline_output', 'model_predictions', 'sync', …). */
  origin?: string;
  /** Ids de los datasets fuente inmediatos de una derivación. */
  sourceDatasetIds?: string[];
  // ── frontera del dataspace (cuando el item entró vía conector EDC) ──
  counterparty?: string;
  edcTransferId?: string;
  agreementId?: string;
  /** Cualquier otra clave que el carrier ya lleve. */
  [k: string]: unknown;
}

export interface GovernanceBlock {
  /** datasets.service — discriminador de tipo/origen del item. */
  service?: string;
  tags?: string[];
  classification?: string;
  provenance?: ProvenanceBlock;
  /** Id de versión de schema (dataset_schema_versions), para reproducibilidad. */
  schemaVersionId?: string;
}

// ── Credencial (delegación de acceso; hoy 'proxied', futuro 'remote-signing') ───
/** Slot de credencial reservado desde el día 1. Hoy los puertos internos usan un
 *  handle 'proxied' (ninguna llave se filtra al cómputo). El target para la cara
 *  abierta sobre R2 es 'remote-signing' (Lakekeeper firma cada request con creds
 *  plenas, incl. multipart) — NO vended-credentials, que se probó ROTO sobre R2
 *  (2026-07-09: las temp-creds R2 no conceden multipart; lakekeeper#1630). Ver
 *  docs/INFRA.md. Hoy el slot es INERTE (ningún consumidor lo lee): es la reserva
 *  del contrato para cuando aterrice remote-signing en la cara abierta de compute. */
export interface CredentialSlot {
  kind: 'proxied' | 'remote-signing';
  /** Endpoint del firmador (Lakekeeper) — sólo en 'remote-signing'. */
  signerUri?: string;
  scopePath?: string;
}

// ── Descriptor: el item auto-descrito (sin tocar bytes) ────────────────────────
export interface DatasetDescriptor {
  datasetId: string;
  workspaceId?: string | null;
  name?: string;
  /** 'dataset' | 'media_set' | 'unstructured_dataset' | … (project_files.type). */
  kind?: string;
  /** Tier medallion de CALIDAD/MADUREZ (datasets.tier): bronze/silver/gold.
   *  Ortogonal a `kind` (forma). Se transporta para que el consumo/gobernanza
   *  lo conozca (p.ej. ML solo consume gold). SSOT: lib/datasets/tier.ts. */
  tier?: DatasetTier;
  /** Namespace del catálogo (Lakekeeper). Resuelto por el router. */
  namespace: string;
  /** datasets.schema (SSOT), incl. isPrimaryKey. El puerto nunca re-deriva schema. */
  schema: ItemSchemaColumn[];
  /** Nº de filas del item para ESTE acceso (v1.1): datasets.row_count en la base, o
   *  el conteo del overlay cuando se resuelve una branch. El puerto no lo re-cuenta. */
  rowCount?: number;
  /** Transacción committed a la que apunta este acceso (v1.1): datasets.current_
   *  transaction_id en la base, o la última committed del overlay en una branch.
   *  null si el item nunca se escribió. */
  currentTransactionId?: string | null;
  /** Branch resuelta para este acceso (v1.1): el id si se direccionó una branch (con
   *  overlay o heredando base), null/undefined = base/por-defecto. Auto-descripción. */
  branchId?: string | null;
  /** Veredicto de consistencia explícito para este acceso. */
  freshness: FreshnessVerdict;
  /** Gobernanza/procedencia hidratada de project_files.metadata (propagada). */
  governance: GovernanceBlock;
  /** Slot opcional; vacío hasta que aterrice remote-signing (cara abierta de compute). */
  credential?: CredentialSlot;
}

// ── Formas de lectura/escritura (una sola forma para TODOS los puertos) ─────────
// P·1 · LA PAGINACIÓN ES DEL RESULTADO, no de la fila. Hasta v1.2 la página era un
// atributo de la FILA: el escritor estampaba `__row_index` monótono y el lector hacía
// keyset sobre él. Eso obligaba a emular en el object store un contador que sólo
// Postgres da gratis, y cerraba 6 de los 10 verbos para proteger su monotonía. Desde
// v1.3 la página es una VENTANA (`offset`/`limit`) de un RESULTADO ORDENADO
// (`orderBy`) anclado a un SNAPSHOT — las tres piezas son de la consulta, ninguna
// necesita que el escritor estampe nada. Ver docs/architecture/p1-pagination-of-the-result.md.

/** Una ventana de un resultado ordenado (espejo de IcebergPage). `OrderBy` se
 *  reusa del substrato (re-exportado arriba) — una sola clave de ordenación. */
export interface Page {
  rows: Row[];
  /** Offset de la página siguiente (`offset + rows.length`), o null si no hay más
   *  — se sabe porque la página vino incompleta respecto al `limit` pedido. */
  nextOffset: number | null;
  /** Snapshot contra el que se sirvió esta página. Devolverlo en el `PageQuery`
   *  siguiente ancla el hojeo a un resultado ESTABLE (aislamiento por snapshot de
   *  Iceberg). null en el substrato PG, que no tiene snapshots. */
  snapshotId?: number | null;
  /** Orden efectivamente aplicado — auto-descripción: el llamante distingue un
   *  orden DETERMINISTA (PK / explícito) de un mero orden de scan. Vacío ⇒ el
   *  resultado va en orden de scan y la paginación es best-effort. */
  orderBy?: OrderBy[];
}

export interface PageQuery {
  /** Proyectar un subconjunto de columnas (defecto: todas). */
  columns?: string[];
  /** Pushdown de predicados (ANDed). Solo predicados de columna estructurados. */
  filters?: IcebergFilter[];
  /** Posición de inicio DENTRO DEL RESULTADO ordenado (0-based, defecto 0). */
  offset?: number;
  /** Cap de filas (tamaño de página). */
  limit?: number;
  /** Orden del resultado. Ausente ⇒ la puerta lo DERIVA: las columnas con
   *  `isPrimaryKey` del descriptor si las hay (determinismo real), y si no, orden
   *  de scan (best-effort, anclado por `snapshotId`). Sin orden declarado la
   *  paginación es indefinida — eso no es una limitación nuestra, es lo que dicen
   *  todos los motores; por eso la puerta siempre declara el mejor que tiene. */
  orderBy?: OrderBy[];
  /** Anclar la lectura a un snapshot concreto (el que devolvió la página previa),
   *  para que hojear sea coherente aunque alguien escriba entre página y página. */
  snapshotId?: number | null;
  signal?: AbortSignal;
}

export interface StreamQuery {
  columns?: string[];
  filters?: IcebergFilter[];
  signal?: AbortSignal;
}

/** Agregación faceted de valores distintos de UNA columna (espejo de AggregateOptions). */
export interface AggQuery {
  column: string;
  /** Narrow substring case-insensitive (la `q` tecleada). */
  contains?: string;
  /** Top-N por count desc (value asc como desempate). */
  limit?: number;
  signal?: AbortSignal;
}
export type AggResult = DistinctValue[];

/** Petición de escritura. `sourceRefs` es la clave de la PROPAGACIÓN de gobernanza:
 *  la facade mergea la procedencia de esos items fuente en el output derivado. */
export type WriteRequest =
  | {
      kind: 'rows';
      columns: ItemSchemaColumn[];
      rows: AsyncIterable<Row>;
      writeMode?: WriteMode;
      /** FK opaco (JSON) — undefined preserva, [] limpia, [...] sobrescribe. */
      foreignKeys?: Array<Record<string, unknown>>;
      /** Metadata/gobernanza a estampar (además de la propagada de sourceRefs). */
      metadata?: Record<string, unknown>;
      /** Items fuente de una derivación → su gobernanza se propaga al output. */
      sourceRefs?: ItemRef[];
    }
  | {
      kind: 'parquet';
      columns: ItemSchemaColumn[];
      /** Path R2 de un Parquet ya materializado (p.ej. un objeto consumido por EDC). */
      sourcePath: string;
      writeMode?: 'replace' | 'append';
      metadata?: Record<string, unknown>;
      sourceRefs?: ItemRef[];
    };

export interface CommitResult {
  /** El SUBSTRATO en el que aterrizó la escritura. */
  sink: Substrate;
  rows: number;
  transactionId?: string;
  snapshotId?: number | null;
  sizeBytes?: number;
  identifier?: string;
}

// ── EL HANDLE: descriptor + métodos ya enlazados (la única puerta) ─────────────
export interface DatasetHandle extends DatasetDescriptor {
  /** Lectura keyset/paginada (wraps readDatasetPage). */
  read(q?: PageQuery): Promise<Page>;
  /** Lectura streaming memory-bounded (wraps readDatasetFromIcebergStream). */
  stream(q?: StreamQuery): AsyncIterable<Row>;
  /** Valores distintos faceted (wraps /lakehouse/aggregate). */
  aggregate(a: AggQuery): Promise<AggResult>;
  /** Escritura gobernada por el control plane (resolveDatasetRowSink →
   *  withNativeControlPlane); fail-loud, sin fallback PG (anti-split-brain). */
  write(w: WriteRequest): Promise<CommitResult>;
  /** El descriptor sin tocar bytes (para puertos schema_only / freshness). */
  schemaOnly(): DatasetDescriptor;
}

// ── Opciones de carga + la firma de la entrada (impl = Paso 2, otra derivación) ─
export interface LoadOpts {
  /** Override de la política de frescura del registry para esta llamada (raro). */
  freshness?: Freshness;
  /** Modo de escritura por defecto para write() sin writeMode. */
  writeMode?: WriteMode;
  /** Namespace del catálogo (defecto: env LAKEHOUSE_NAMESPACE / 'datasets'). */
  namespace?: string;
  /** Scope de workspace para resolver flags (overrides workspace-scoped). */
  workspaceId?: string | null;
  signal?: AbortSignal;
}

/**
 * LA ENTRADA — la única puerta. Resuelve identidad + puntero + modo + frescura +
 * gobernanza desde el tridente y devuelve un handle listo para consumir. La
 * IMPLEMENTACIÓN (composer puro sobre los seams existentes) es el Paso 2; este
 * fichero solo fija su FIRMA para que todo lo demás derive de ella.
 */
export type LoadItemForConsumption = (
  ref: ItemRef,
  intent: Intent,
  principal: Principal,
  opts?: LoadOpts,
) => Promise<DatasetHandle>;

// ════════════════════════════════════════════════════════════════════════════
// JUNCTION v1.2 — la 2ª entrada `runQuery` (live-SQL) + los ejes substrato/motor
// ════════════════════════════════════════════════════════════════════════════
// Junction = la facade EVOLUCIONADA (docs/architecture/junction.md). La puerta gana
// una SEGUNDA forma de entrada, `runQuery`, para el SQL de usuario (sql-editor,
// dashboards, jupyter): una query toca N tablas sin un `ItemRef` primario, así que
// es PEER de `loadItemForConsumption`, NO un método del `DatasetHandle`
// item-céntrico (que fugaría la gobernanza de las demás tablas). Ambas comparten el
// core (resolución + gobernanza + selección de motor). `Intent` NO gana `'query'`:
// una query ES read o write, DERIVADO del clasificador (F4.2 `classify_statement`).

// Los ejes `Substrate` / `Engine` se declaran arriba (vocabulario núcleo del
// contrato desde F2 — ya NO son un apéndice de v1.2: los routers hablan `Substrate`
// y el registry de motores habla `Engine`).

/** Contexto de gobernanza UNIFICADO: el objeto único que cruza la puerta y llega
 *  CERRADO a cada motor (que queda ciego). Agrega lo hoy disperso — `Principal` +
 *  frescura + procedencia + credencial + tier + write-target. Ver junction.md §5. */
export interface GovernanceContext {
  principal: Principal;
  freshness?: FreshnessVerdict;
  provenance?: ProvenanceBlock;
  credential?: CredentialSlot;
  tier?: DatasetTier | null;
  /** Destino de escritura AUTORIZADO fuera-de-banda (deny-by-default de tenencia,
   *  F4.2) — el motor solo puede escribir esta tabla. */
  writeTarget?: string;
  /**
   * ⭐ El namespace de RESOLUCIÓN del inquilino — qué significa un nombre PELADO.
   *
   * Lo resuelve **la puerta** (que es quien conoce Index) y viaja cerrado hasta el
   * motor, igual que `writeTarget`. El adaptador no lo consulta ni lo deduce: sigue
   * ciego, que es la propiedad que hace intercambiables los motores.
   *
   * ⚠️ **No** es dónde se COLOCA un dataset sin coordenada (eso es
   * `LAKEHOUSE_NAMESPACE`): son dos defaults distintos, y Databricks también los
   * separa. Ver `warehouse/query/workspace-namespace.ts`.
   */
  defaultNamespace?: string;
}

/** Una tabla referenciada por una query, resuelta a su coordenada física + su
 *  veredicto de frescura. Que CADA tabla lleve el suyo es lo que hace `runQuery`
 *  gobernable POR TABLA (la query se autoriza sii TODAS lo están). */
export interface CatalogBindingEntry {
  /** El token tal como aparece en el SQL del usuario. */
  token: string;
  /** FQN física: `lake."<ns>"."ds_<id>"`. */
  fqn: string;
  datasetId: string;
  schema?: ItemSchemaColumn[];
  freshness?: FreshnessVerdict;
}
export interface CatalogBinding {
  entries: CatalogBindingEntry[];
  substrate: Substrate;
}

/** La query como ENVELOPE TIPADO (NO Substrait — la capa-1 como PATRÓN, no un IR
 *  serializado; junction.md §10). Es la forma que Junction pasa al `EngineAdapter`
 *  tras resolver el binding + la gobernanza. */
export interface QueryRequest {
  sql: string;
  /** M2c · El mismo SQL con los nombres **LÓGICOS**, tal como lo escribió el usuario.
   *
   *  `sql` va YA cualificado (la puerta sustituyó los nombres). Para medir si el AST
   *  del motor puede sustituir a esa sustitución hace falta darle lo de ANTES: si sólo
   *  ve lo de después, la reescritura es un no-op y la comparación sale idéntica
   *  siempre — midiendo fidelidad del round-trip, no equivalencia de resolución.
   *  Opcional: sólo lo consume la sombra de M2c. */
  logicalSql?: string;
  catalog: CatalogBinding;
  session: GovernanceContext;
  /** read | write, derivado del clasificador (no un `Intent` nuevo). */
  op: Extract<Intent, 'read' | 'write'>;
  maxRows?: number;
}

/** Qué nombre lógico resolvió a qué item — lo que la superficie necesita para
 *  decirle al usuario "tu `ventas` es este dataset". Deriva del `CatalogBinding`
 *  que la puerta ya construye, así que transportarlo no cuesta nada. */
export interface ResolvedTable {
  /** El token tal como el usuario lo tecleó. */
  token: string;
  datasetId: string;
  datasetName?: string;
}

/** Diagnóstico ESTRUCTURADO de un fallo de ejecución. No es adorno: el editor
 *  ancla el marker de error a `line`, así que una puerta que solo devolviera un
 *  string haría perder el subrayado — regresión de producto, no de arquitectura. */
export interface QueryDiagnostic {
  message: string;
  /** Clase de error reportada por el motor (p.ej. 'Parser'/'Binder'/'Catalog'). */
  errorType?: string;
  /** Línea del SQL a la que anclar el marker; null si el motor no la da. */
  line?: number | null;
  detail?: string;
}

/** Resultado de una query: filas tipadas (read) o el commit (write). */
export interface QueryResult {
  columns: ItemSchemaColumn[];
  rows: Row[];
  totalRows: number;
  /** Presente en un write (CTAS/INSERT/UPDATE/DELETE/MERGE): filas afectadas +
   *  snapshot. */
  commit?: CommitResult;
  /** Motor que ejecutó (observabilidad). */
  engine?: Engine;
  /** Qué resolvió cada nombre tecleado (deriva del `CatalogBinding`). */
  bindings?: ResolvedTable[];
  /** true si la query fue un EXPLAIN (el resultado es un plan, no filas de negocio). */
  explain?: boolean;
  /**
   * ⭐ P·4 · El destino de escritura que se USÓ, ya resuelto.
   *
   * Existe porque desde P·3 el destino puede **no venir del llamante**: si no lo
   * declara, lo da el plan del motor. Sin devolverlo, la ruta no tendría qué enseñar
   * en su respuesta y el usuario vería un `target` vacío justo en los verbos nuevos —
   * que es donde más falta hace saber sobre qué se escribió.
   */
  writeTarget?: string;
}

export interface RunQueryOpts {
  workspaceId?: string | null;
  namespace?: string;
  maxRows?: number;
  /** Destino autorizado fuera-de-banda (writes). */
  writeTarget?: string;
  /**
   * ⭐⭐ C·5 · Relaciones que viven en la SESIÓN DEL MOTOR, no en el Warehouse (hoy:
   * la vista JDBC temporal de una copia). Mismo patrón que `writeTarget` — un hecho
   * que el plan no puede deducir del texto, así que se DECLARA. No concede acceso a
   * nada gobernable: sólo evita que el plan trate un nombre de sesión como una tabla
   * que falta.
   */
  fuentesDeMotor?: readonly string[];
  signal?: AbortSignal;
}

/** Motivos por los que la puerta RECHAZA una query ANTES de llegar al motor. Son
 *  fallos de GOBERNANZA/RESOLUCIÓN, no de ejecución — el motor nunca los ve. */
export type QueryRejection =
  | 'unresolved-table'      // un nombre no existe en el catálogo del principal
  | 'not-readable'          // M5·N3 · el principal lo VE (BROWSE) pero no puede LEERLO (SELECT)
  | 'no-tables'             // no se identificó ninguna tabla del Warehouse
  | 'cross-workspace'       // la query toca >1 workspace (tenencia indeterminable)
  | 'no-workspace'          // no se pudo resolver workspace para las tablas
  | 'write-not-enabled'     // DML sin `writeTarget` declarado, o destino con el sink en `pg`
  | 'verb-not-allowed'      // D·2 · verbo que no preserva la identidad de fila (INSERT/UPDATE/CREATE)
  // ⭐ F·2·0·② · falta un PRIVILEGIO. Separado de `not-readable` a propósito: aquél
  // dice «no lo ves», y éste «lo ves y no puedes» — son dos respuestas distintas y
  // la acción del usuario también (pedir acceso vs. pedir un rol).
  | 'not-authorized'
  | 'plan-failed';          // el binding no se pudo construir (vista cíclica, etc.)

/** LA 2ª ENTRADA — peer de `LoadItemForConsumption`. Toma SQL crudo; Junction
 *  clasifica read/write, resuelve el `CatalogBinding` de las N tablas (gobernanza
 *  por tabla), arma el `GovernanceContext`, selecciona motor y despacha por el
 *  `EngineAdapter`. Su write-path ES la capa Node de F4.2 (el ejecutor DML
 *  gobernado). Impl (composer) en `lib/compute/junction.ts`; F1 fija la FIRMA. */
export type RunQuery = (
  sql: string,
  principal: Principal,
  opts?: RunQueryOpts,
) => Promise<QueryResult>;
