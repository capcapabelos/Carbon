// lib/semantic/types.ts
// ═══════════════════════════════════════════════════════════════════
// Semantic Context Graph — el CONTRATO. Espejo 1:1 de las primitivas de
// OpenMetadata (decisión D1 de docs/architecture/semantic-context-graph.md).
//
// Dos reglas duras:
//   1. Cero imports de lib/ontology/* — esto NO es la ontología legacy.
//   2. Cero dependencias del cliente de OM. Este fichero describe la forma
//      del grafo tal y como vive en el INDEX (PG), que es la verdad (D2).
//      El adaptador de proyección traduce de aquí a la API de OM, no al revés.
//
// Los nombres de campo siguen a OM donde OM tiene un nombre (`synonyms`,
// `relatedTerms`, `entityStatus`, `extension`) — el espejo se paga en
// legibilidad ahí, y se cobra en que el sincronizador de S2 es un mapeo
// directo sin traducción.
// ═══════════════════════════════════════════════════════════════════

// ── Estado de aprobación ────────────────────────────────────────────
// Espejo de `EntityStatus` de OM. OM incluye además `Unprocessed`, que es un
// estado de su pipeline de ingestión: como aquí la autoría es nuestra, un
// término nunca nace sin procesar, y por eso no está en la unión.
export const TERM_STATUSES = ['draft', 'in_review', 'approved', 'deprecated', 'rejected'] as const;
export type TermStatus = (typeof TERM_STATUSES)[number];

/** Sólo `approved` es contexto de primera calidad para un agente. El filtro
 *  es del serving (S2/S3), no del modelo — aquí conviven todos los estados. */
export const AGENT_CONSUMABLE_STATUSES: readonly TermStatus[] = ['approved'];

export const TERM_STATUS_META: Record<TermStatus, { label: string; color: string }> = {
  draft:      { label: 'Draft',      color: '#8b949e' },
  in_review:  { label: 'In review',  color: '#d29922' },
  approved:   { label: 'Approved',   color: '#2D8659' },
  deprecated: { label: 'Deprecated', color: '#a0522d' },
  rejected:   { label: 'Rejected',   color: '#cf222e' },
};

// ── Estado de proyección hacia OpenMetadata ─────────────────────────
// Se LEE de la fila; nunca se infiere del control-flow (lección B1/B2 de
// Junction). `pending` = hay cambios locales sin empujar.
export const SYNC_STATES = ['local', 'pending', 'synced', 'failed'] as const;
export type SyncState = (typeof SYNC_STATES)[number];

export interface ProjectionState {
  /** id de la entidad en OM (UUID de OM). null = nunca proyectada. */
  omId: string | null;
  /** fullyQualifiedName con el que OM la conoce. */
  omFqn: string | null;
  /** `version` de OM en el último push OK — detecta edición ajena (R4). */
  omVersion: number | null;
  syncState: SyncState;
  syncedAt: string | null;
  syncError: string | null;
}

// ── Referencias ─────────────────────────────────────────────────────
/** Espejo de `EntityReference` de OM, reducido a lo que la UI necesita. */
export interface EntityRef {
  id: string;
  type: 'glossary' | 'glossaryTerm' | 'classification' | 'tag' | 'dataset' | 'column';
  name: string;
  fqn?: string;
  displayName?: string | null;
}

/** Espejo de `TermReference` — enlaces externos de un término (norma, wiki, ticket). */
export interface TermReference {
  name: string;
  endpoint: string;
}

// ── Glossary ────────────────────────────────────────────────────────
export interface Glossary {
  id: string;
  name: string;
  displayName: string | null;
  /** Markdown. En OM es obligatoria; aquí también lo es al crear. */
  description: string;
  /** FQN de OM = el propio `name` para un glosario raíz. */
  fqn: string;
  /** `mutuallyExclusive` de OM: dos términos de este glosario no pueden
   *  aplicarse al mismo asset. Se proyecta tal cual. */
  mutuallyExclusive: boolean;
  owners: EntityRef[];
  reviewers: EntityRef[];
  termCount: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  projection: ProjectionState;
}

// ── GlossaryTerm — el NODO del grafo ────────────────────────────────
export interface GlossaryTerm {
  id: string;
  glossaryId: string;
  /** Jerarquía. null = término de primer nivel dentro del glosario. */
  parentId: string | null;

  name: string;
  displayName: string | null;
  /** Markdown. La definición de negocio: es LO que consume el agente. */
  description: string;
  /** `glossary.parent.child` — materializado, mantenido por trigger. */
  fqn: string;

  /** Espejo de `synonyms`. Lo que hace que «revenue», «ingresos» y «facturación»
   *  resuelvan al mismo concepto cuando un agente pregunta en lenguaje natural. */
  synonyms: string[];
  references: TermReference[];
  status: TermStatus;

  owners: EntityRef[];
  reviewers: EntityRef[];
  /** Tags aplicados (espejo de `TagLabel[]`) — clasificación, PII, etc. */
  tags: EntityRef[];

  /** Custom properties de OM. La puerta de S4 (métricas) sin tocar el modelo. */
  extension: Record<string, unknown>;

  childCount: number;
  bindingCount: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  projection: ProjectionState;
}

// ── Aristas ─────────────────────────────────────────────────────────
/** `relatedTerms` de OM. Simétrica: se guarda UNA fila y se proyecta en los
 *  dos sentidos. `kind` es nuestro matiz sobre la arista plana de OM y viaja
 *  en `extension` al proyectar — OM sólo entiende «related». */
export const RELATION_KINDS = ['related', 'broader', 'narrower', 'synonym_of'] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

export interface TermRelation {
  id: string;
  fromTermId: string;
  toTermId: string;
  kind: RelationKind;
  description: string | null;
  createdAt: string;
}

/** El binding concepto → asset físico del Warehouse. Es la arista que convierte
 *  un glosario en una CAPA SEMÁNTICA: sin ella el grafo es un diccionario.
 *  `columnName` null = el binding es a la tabla entera. */
export interface AssetBinding {
  id: string;
  termId: string;
  /** `datasets.id` del Warehouse — el asset gobernado por el Index. */
  datasetId: string;
  columnName: string | null;
  /** Denormalizado para pintar el árbol sin un segundo viaje. */
  datasetName: string | null;
  catalogName: string | null;
  schemaName: string | null;
  createdBy: string | null;
  createdAt: string;
  projection: ProjectionState;
}

// ── Classification / Tag ────────────────────────────────────────────
export interface Classification {
  id: string;
  name: string;
  description: string;
  fqn: string;
  mutuallyExclusive: boolean;
  tags: Tag[];
  createdAt: string;
  updatedAt: string;
  projection: ProjectionState;
}

export interface Tag {
  id: string;
  classificationId: string;
  name: string;
  description: string;
  /** `Classification.Tag` — p. ej. `PII.Sensitive`. */
  fqn: string;
  color: string | null;
  createdAt: string;
  projection: ProjectionState;
}

// ── El grafo servido ────────────────────────────────────────────────
/** Lo que devuelve `GET /api/semantic/graph`: el grafo entero de un workspace.
 *  Un grafo semántico curado es de cientos de nodos, no de millones — cabe en
 *  una respuesta y evita un protocolo de expansión incremental que no hace
 *  falta todavía. Si algún día no cabe, el corte natural es por glosario. */
export interface SemanticGraph {
  glossaries: Glossary[];
  terms: GlossaryTerm[];
  relations: TermRelation[];
  bindings: AssetBinding[];
  classifications: Classification[];
}

export const EMPTY_GRAPH: SemanticGraph = {
  glossaries: [], terms: [], relations: [], bindings: [], classifications: [],
};

// ── Payloads de escritura ───────────────────────────────────────────
export interface GlossaryCreate {
  name: string;
  description: string;
  displayName?: string | null;
  mutuallyExclusive?: boolean;
}

export interface TermCreate {
  glossaryId: string;
  parentId?: string | null;
  name: string;
  description: string;
  displayName?: string | null;
  synonyms?: string[];
  references?: TermReference[];
  status?: TermStatus;
}

export type TermPatch = Partial<Omit<TermCreate, 'glossaryId'>> & {
  extension?: Record<string, unknown>;
};

export interface BindingCreate {
  termId: string;
  datasetId: string;
  columnName?: string | null;
}

// ── Helpers puros ───────────────────────────────────────────────────

/** Construye el FQN de OM. Se calcula también en PG (trigger) — ésta es la
 *  versión de cliente para previsualizar un rename antes de guardarlo. */
export function buildTermFqn(glossaryName: string, ancestorNames: string[], termName: string): string {
  return [glossaryName, ...ancestorNames, termName].map(escapeFqnPart).join('.');
}

/** OM cita entre comillas las partes de un FQN que contienen un punto. */
export function escapeFqnPart(part: string): string {
  return part.includes('.') ? `"${part}"` : part;
}

/** Un nombre de entidad de OM: sin puntos, 1..128, sin espacios al borde.
 *  Devuelve el motivo del rechazo, o null si es válido. */
export function validateEntityName(name: string): string | null {
  const n = name.trim();
  if (!n) return 'El nombre es obligatorio';
  if (n.length > 128) return 'Máximo 128 caracteres';
  if (n !== name) return 'Sin espacios al principio ni al final';
  if (n.includes('.')) return 'El punto separa niveles del FQN — no puede formar parte del nombre';
  return null;
}

/** ¿Es este término consumible por un agente? Un solo sitio donde vive la
 *  regla, para que la UI y el serving no puedan divergir. */
export function isAgentConsumable(term: Pick<GlossaryTerm, 'status'>): boolean {
  return AGENT_CONSUMABLE_STATUSES.includes(term.status);
}
