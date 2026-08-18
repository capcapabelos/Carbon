// ═══════════════════════════════════════════════════════════════════
// lib/governance/policy.ts
//
// C1 · La entidad POLICY del Index Catalog — tipada, adjuntable, HEREDABLE.
// Doc: docs/architecture/index-catalog-sota.md §6·C1. Tabla: 20261266.
//
// Qué colapsa: hoy la "política" está esparcida en cinco superficies que no
// comparten forma, no se heredan y no aplican nada — `retention_policies`(0),
// `egress_policies`(0), `credential_egress_policies`(0), `file_access_grants`
// (2, y su propia cabecera dice que no aplica) y `tier-policy.ts` (una
// constante en un fichero que sólo lee un componente de UI). La forma de
// Apache Polaris las colapsa en UNA primitiva: política tipada + adjunto a un
// securable + resolución que hereda.
//
// ── ESTE MÓDULO ES PURO ────────────────────────────────────────────
// No toca la base de datos, no importa el cliente, no hace I/O. El resolvedor
// es una función de (cadena de securables, adjuntos) → políticas efectivas, y
// por eso se puede probar exhaustivamente sin infraestructura. La lectura vive
// en `policy-queries.ts`, que es lo único que habla con Postgres.
// ═══════════════════════════════════════════════════════════════════

import { z } from 'zod';
import { TIER_ORDER, type DatasetTier } from '@/lib/datasets/tier';

// ── Securables ─────────────────────────────────────────────────────

/** Los cuatro niveles a los que se puede adjuntar una política, del MENOS
 *  específico al MÁS específico. El orden de este array ES la jerarquía. */
/**
 * La cadena de DATOS. Es lineal y ordenada: cada nivel contiene al siguiente, y la
 * herencia de grants va hacia abajo por ella.
 */
export const SECURABLE_HIERARCHY = ['workspace', 'catalog', 'schema', 'dataset'] as const;

/**
 * ⭐ C·1 · Securables que cuelgan del WORKSPACE **sin estar en la cadena de datos**.
 *
 * Una CONEXIÓN a un sistema externo no vive bajo un catálogo ni bajo un schema: es
 * hermana del catálogo, no descendiente. Meterla en `SECURABLE_HIERARCHY` habría dicho
 * que está *debajo de dataset*, que es falso y habría contaminado la única cosa que ese
 * array significa: **el orden de contención**.
 *
 * Su cadena es siempre `[workspace, connection]`, y eso basta: `buscaGrant` empareja por
 * POSICIÓN EN LA CADENA —no por profundidad—, así que hereda del workspace igual que un
 * catálogo, y `TRAVESIA_DE` no la menciona porque **una hoja no se atraviesa**.
 *
 * ⚠️ Que esta lista exista no la abre a cualquier cosa: un securable lateral sólo tiene
 * sentido si de verdad cuelga del inquilino y de nada más.
 */
/**
 * ⭐⭐ FD·1 · Y `foreign_database` amplía el concepto: la rama lateral tiene **dos
 * niveles**, no uno.
 *
 * Una base foránea no cuelga del workspace: cuelga de la CONEXIÓN que la sirve. Su
 * cadena es `[workspace, connection, foreign_database]`, y eso es exactamente lo que
 * SQL/MED separa —el `SERVER` y la base que ese server sirve— y lo que hoy está fundido
 * en una fila de `connections` (que lleva `host`+`port`+`database` juntos).
 *
 * ⚠️ Sigue SIN entrar en `SECURABLE_HIERARCHY`, y por el mismo motivo que la conexión:
 * ese array significa **orden de contención de la cadena de DATOS**, y una base foránea
 * no está debajo de un dataset. `buscaGrant` empareja por POSICIÓN EN LA CADENA, así que
 * hereda de la conexión igual que un schema hereda de su catálogo.
 */
export const SECURABLES_LATERALES = ['connection', 'foreign_database'] as const;

/** Todo el vocabulario de securables — lo que se puede nombrar en un grant. */
export const SECURABLE_KINDS = [...SECURABLE_HIERARCHY, ...SECURABLES_LATERALES] as const;

export type SecurableKind = (typeof SECURABLE_KINDS)[number];

export interface SecurableRef {
  kind: SecurableKind;
  id: string;
}

/**
 * Profundidad de un nivel (0 = workspace, 3 = dataset). Mayor = más específico.
 *
 * ⚠️ Un securable LATERAL devuelve la profundidad de su contenedor + 1 (o sea, la del
 * catálogo): cuelga del workspace, igual que él. No es comparable con la cadena de datos
 * —una conexión no es «más o menos profunda» que un schema—, y por eso esta función casi
 * no se usa: la decisión de privilegio va por posición en la cadena, no por este número.
 */
export function securableDepth(kind: SecurableKind): number {
  const i = (SECURABLE_HIERARCHY as readonly string[]).indexOf(kind);
  return i >= 0 ? i : 1;
}

// ── Tipos de política ──────────────────────────────────────────────

export type PolicyType =
  | 'retention'
  | 'snapshot_expiry'
  | 'compaction'
  | 'orphan_cleanup'
  | 'egress'
  | 'tier_expectation'
  // ⭐⭐ F·2 · los dos primeros tipos de ACCESO A CELDA. Los siete de arriba gobiernan
  // el CICLO DE VIDA y la SALIDA del dato; ninguno decide qué ve un principal dentro
  // de una tabla. Estos dos sí, y son el vocabulario que usa la industria (UC, Ranger,
  // Snowflake): un predicado que restringe FILAS y una máscara que tapa COLUMNAS.
  //
  // ⚠️ **Requieren migración**: `policies_type_check` sella los siete valores viejos en
  // la BD, así que insertar uno de éstos falla en RUNTIME hasta ampliarlo. Ver
  // `supabase/migrations/*_policy_celda.sql`.
  | 'row_filter'
  | 'column_mask'
  | 'custom';

/**
 * Cómo se combinan los candidatos de un mismo tipo a lo largo de la cadena.
 *
 * · `override` — gana el MÁS ESPECÍFICO. Es la semántica de una regla que sólo
 *   puede tener un valor: no existen dos ventanas de retención vigentes a la vez.
 * · `union` — se ACUMULAN todos los niveles, del menos al más específico. Es la
 *   semántica de una lista de permisos: lo que el catálogo permite y además lo
 *   que este schema permite.
 *
 * ⚠️ La unión es ENTRE NIVELES, nunca dentro de uno: la base de datos sella
 * «un tipo, un securable, una política» (`policy_attachments_one_per_type`).
 */
export type ResolutionStrategy = 'override' | 'union';

const nonNegInt = z.number().int().nonnegative();
const posInt = z.number().int().positive();

/** Los tres tiers como enum de zod, derivado del SSOT — no re-escrito. */
const tierEnum = z.enum(TIER_ORDER as unknown as [DatasetTier, ...DatasetTier[]]);

export const POLICY_TYPE_SPECS = {
  retention: {
    strategy: 'override',
    label: 'Retención',
    schema: z.object({
      softDeleteDays: nonNegInt,
      hardDeleteDays: posInt.optional(),
    }).strict(),
  },
  snapshot_expiry: {
    strategy: 'override',
    label: 'Expiración de snapshots',
    schema: z.object({
      keepLastN: posInt.optional(),
      maxAgeDays: posInt.optional(),
    }).strict().refine(
      (v) => v.keepLastN !== undefined || v.maxAgeDays !== undefined,
      { message: 'snapshot_expiry necesita keepLastN o maxAgeDays' },
    ),
  },
  compaction: {
    strategy: 'override',
    label: 'Compactación',
    schema: z.object({
      everyNSnapshots: posInt.optional(),
      targetFileSizeMb: posInt.optional(),
    }).strict(),
  },
  orphan_cleanup: {
    strategy: 'override',
    label: 'Limpieza de huérfanos',
    schema: z.object({ olderThanDays: posInt }).strict(),
  },
  egress: {
    // UNION: cada nivel APORTA destinos. Un catálogo abre la UE, un schema
    // añade un socio concreto — y la efectiva es la suma, no la más específica.
    strategy: 'union',
    label: 'Salida de datos',
    schema: z.object({
      mode: z.enum(['audit', 'enforce']),
      allow: z.array(z.object({
        kind: z.enum(['host', 'region', 'dataspace']),
        value: z.string().min(1),
      })).min(1),
    }).strict(),
  },
  tier_expectation: {
    // La forma es DELIBERADAMENTE la de `lib/datasets/tier-policy.ts`, para que
    // migrar esa constante a datos sea un movimiento de filas y no un rediseño.
    strategy: 'override',
    label: 'Tier esperado',
    schema: z.object({
      consumer: z.enum(['ml', 'dashboard', 'sql', 'notebook', 'map', 'pipeline', 'generic']),
      mode: z.enum(['off', 'prefer', 'require']),
      tier: tierEnum,
    }).strict(),
  },
  row_filter: {
    // ⭐⭐⭐ `union`, y NO `override` — es una decisión de SEGURIDAD, no de estilo.
    //
    // Con `override` gana el más específico, así que adjuntar un filtro laxo en el
    // dataset **anularía** el del workspace: un permiso escrito como política. Con
    // `union` los predicados se ACUMULAN con `AND`, y entonces un nivel más específico
    // sólo puede **restringir más**. La diferencia entre una política y un agujero.
    //
    // ⚠️ Queda una vía de escape, heredada del modelo: `enabled:false` omite ese
    // adjunto. Es deliberado (permite excepciones auditables) pero **en un filtro de
    // fila desactivar es ABRIR**, así que esa acción merece su propio privilegio el día
    // que haya superficie de cliente (F·5).
    strategy: 'union',
    label: 'Filtro de fila',
    schema: z.object({
      /** Expresión booleana del dialecto (Carbon SQL = Spark SQL ANSI). Es lo que se
       *  inyecta cuando la política se aplica EN EL MOTOR (reescribiendo la consulta). */
      predicate: z.string().min(1),
      /**
       * ⭐⭐ S·3 · La MISMA condición, en **expresión Iceberg** — la que entiende el
       * `PlanTableScanRequest` y por tanto la que hace que el filtro viaje al plan.
       *
       * Son dos formas del mismo predicado porque hay **dos puntos de aplicación**, y no
       * se traduce de una a otra: traducir SQL a expresión Iceberg es un parser, y un
       * parser a medias en un camino de seguridad es peor que no tenerlo. Se declaran las
       * dos y cada punto usa la suya.
       *
       * ⚠️ **Sin `expression`, la política NO se puede aplicar en el plan** — y entonces
       * el plan se DENIEGA en vez de servirse sin filtrar. Ver `scan-policy.ts`.
       *
       * Forma: `{"type":"eq","term":"region","value":"ES"}` · `and` / `or` / `not` con
       * `left`/`right`. Es el JSON del `rest-catalog-open-api.yaml`.
       */
      expression: z.record(z.unknown()).optional(),
      /** Roles que NO lo sufren. Vacío o ausente = lo sufre todo el mundo. */
      exceptRoles: z.array(z.string().min(1)).optional(),
    }).strict(),
  },
  column_mask: {
    // `union` por el mismo motivo, y además porque cada nivel puede tapar columnas
    // DISTINTAS: la unión es la semántica natural de «tapa esto, y además esto».
    strategy: 'union',
    label: 'Máscara de columna',
    schema: z.object({
      column: z.string().min(1),
      /** `expression` es la puerta de escape; las otras tres no admiten SQL del usuario. */
      masking: z.enum(['null', 'redact', 'hash', 'expression']),
      expression: z.string().min(1).optional(),
      exceptRoles: z.array(z.string().min(1)).optional(),
    }).strict().refine(
      (v) => v.masking !== 'expression' || Boolean(v.expression),
      { message: "column_mask con masking 'expression' necesita `expression`" },
    ),
  },
  custom: {
    strategy: 'union',
    label: 'Personalizada',
    schema: z.record(z.unknown()),
  },
} as const satisfies Record<PolicyType, { strategy: ResolutionStrategy; label: string; schema: z.ZodTypeAny }>;

export const POLICY_TYPES = Object.keys(POLICY_TYPE_SPECS) as PolicyType[];

export function policyStrategy(type: PolicyType): ResolutionStrategy {
  return POLICY_TYPE_SPECS[type].strategy;
}

export function isPolicyType(v: unknown): v is PolicyType {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(POLICY_TYPE_SPECS, v);
}

// ── Registros ──────────────────────────────────────────────────────

export interface PolicyRecord {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  type: PolicyType;
  content: Record<string, unknown>;
  /** `false` = «aquí NO rige ninguna política de este tipo». Ver la tabla de
   *  verdad de {@link resolveEffectivePolicies}: en `override` ENMASCARA lo
   *  heredado; no es papelera. */
  enabled: boolean;
}

/** Una política y el securable donde está clavada. */
export interface AttachedPolicy {
  policy: PolicyRecord;
  securable: SecurableRef;
}

/** El resultado de la resolución, con la PROCEDENCIA de la decisión —
 *  qué nivel la impuso. Sin eso, «por qué esta tabla expira a los 7 días»
 *  no tiene respuesta, y esa pregunta es media trazabilidad. */
export interface EffectivePolicy {
  type: PolicyType;
  strategy: ResolutionStrategy;
  policy: PolicyRecord;
  /** El securable donde estaba adjunta. */
  source: SecurableRef;
  /** `true` si vino de un nivel por encima del objetivo de la resolución. */
  inherited: boolean;
}

// ── El resolvedor ──────────────────────────────────────────────────

/**
 * Resuelve las políticas efectivas de un objetivo, dada su CADENA de securables
 * y los adjuntos encontrados en ella.
 *
 * @param chain  del MENOS específico al MÁS específico, terminando en el
 *               objetivo. P.ej. `[workspace, catalog, schema, dataset]`.
 * @param attached adjuntos de cualquier nivel; los que no estén en la cadena se
 *               ignoran (defensivo: la consulta ya filtra, pero el resolvedor no
 *               depende de que lo haya hecho).
 *
 * ── TABLA DE VERDAD ────────────────────────────────────────────────
 * | estrategia | candidatos                        | efectiva                    |
 * |------------|-----------------------------------|-----------------------------|
 * | override   | ninguno                           | (ninguna)                   |
 * | override   | varios                            | el MÁS ESPECÍFICO           |
 * | override   | el más específico `enabled:false` | **(ninguna)** ← enmascara   |
 * | union      | varios                            | todos los `enabled`, orden  |
 * |            |                                   | menos→más específico        |
 * | union      | alguno `enabled:false`            | ése se omite; el resto rige |
 *
 * El enmascarado de `override` es la vía de escape que hoy no existe en ninguna
 * de las cinco superficies: poder decir «este dataset NO hereda la retención de
 * su catálogo» sin tener que borrar la del catálogo.
 */
export function resolveEffectivePolicies(
  chain: readonly SecurableRef[],
  attached: readonly AttachedPolicy[],
): EffectivePolicy[] {
  if (chain.length === 0) return [];
  const target = chain[chain.length - 1]!;

  // Posición en la cadena = especificidad. Se usa la CADENA RECIBIDA como
  // autoridad, no `securableDepth`, para que una cadena parcial (p.ej. sólo
  // workspace→catalog) resuelva igual de bien.
  const rank = new Map<string, number>();
  chain.forEach((s, i) => rank.set(key(s), i));

  const byType = new Map<PolicyType, Array<{ at: AttachedPolicy; rank: number }>>();
  for (const at of attached) {
    const r = rank.get(key(at.securable));
    if (r === undefined) continue; // fuera de la cadena → no aplica
    const list = byType.get(at.policy.type) ?? [];
    list.push({ at, rank: r });
    byType.set(at.policy.type, list);
  }

  const out: EffectivePolicy[] = [];
  for (const [type, listRaw] of byType) {
    // Orden menos → más específico. El desempate por `id` no debería hacer
    // falta nunca —`policy_attachments_one_per_type` lo sella en la BD— pero
    // sin él el resultado dependería del orden de llegada de las filas, y un
    // resolvedor no determinista es peor que uno equivocado: no se puede probar.
    const list = [...listRaw].sort(
      (a, b) => a.rank - b.rank || a.at.policy.id.localeCompare(b.at.policy.id),
    );
    const strategy = policyStrategy(type);

    if (strategy === 'override') {
      const winner = list[list.length - 1]!;
      if (!winner.at.policy.enabled) continue; // enmascara la herencia
      out.push(effective(type, strategy, winner.at, target));
    } else {
      for (const c of list) {
        if (!c.at.policy.enabled) continue;
        out.push(effective(type, strategy, c.at, target));
      }
    }
  }

  // Salida estable: por tipo, y dentro del tipo por especificidad.
  return out.sort(
    (a, b) => a.type.localeCompare(b.type)
      || (rank.get(key(a.source))! - rank.get(key(b.source))!),
  );
}

/** La política efectiva de un tipo `override`, o `null`. Atajo del caso común. */
export function effectivePolicyOfType(
  effectives: readonly EffectivePolicy[],
  type: PolicyType,
): EffectivePolicy | null {
  if (policyStrategy(type) !== 'override') {
    throw new Error(`effectivePolicyOfType: '${type}' es 'union' — usa effectivePoliciesOfType`);
  }
  return effectives.find((e) => e.type === type) ?? null;
}

/** Todas las políticas efectivas de un tipo (sirve para `union` y `override`). */
export function effectivePoliciesOfType(
  effectives: readonly EffectivePolicy[],
  type: PolicyType,
): EffectivePolicy[] {
  return effectives.filter((e) => e.type === type);
}

// ── Validación de contenido ────────────────────────────────────────

export type PolicyValidation =
  | { ok: true; content: Record<string, unknown> }
  | { ok: false; error: string };

/** Valida `content` contra el esquema de su tipo. Es la puerta de ESCRITURA de
 *  la entidad: la migración deja `content` como `jsonb` libre a propósito —
 *  duplicar la forma en SQL sería el mismo conocimiento en dos lenguajes. */
export function validatePolicyContent(type: PolicyType, content: unknown): PolicyValidation {
  const spec = POLICY_TYPE_SPECS[type];
  if (!spec) return { ok: false, error: `tipo de política desconocido: '${String(type)}'` };
  const r = spec.schema.safeParse(content);
  if (!r.success) {
    const msg = r.error.issues
      .map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`)
      .join(' · ');
    return { ok: false, error: `content inválido para '${type}' — ${msg}` };
  }
  return { ok: true, content: r.data as Record<string, unknown> };
}

// ── interno ────────────────────────────────────────────────────────

const key = (s: SecurableRef): string => `${s.kind}:${s.id}`;

function effective(
  type: PolicyType,
  strategy: ResolutionStrategy,
  at: AttachedPolicy,
  target: SecurableRef,
): EffectivePolicy {
  return {
    type,
    strategy,
    policy: at.policy,
    source: at.securable,
    inherited: key(at.securable) !== key(target),
  };
}
