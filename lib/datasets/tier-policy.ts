// ─────────────────────────────────────────────────────────────────
// lib/datasets/tier-policy.ts
// ─────────────────────────────────────────────────────────────────
// La CONFIGURACIÓN POR SERVICIO del medallion — declarativa, en un solo
// sitio. Cada servicio de la plataforma declara qué tier de dataset
// espera consumir; los pickers/consumidores preguntan aquí en vez de
// reinventar la regla. Construido sobre el SSOT del tipo (tier.ts).
//
// Filosofía "prefer, don't brick": al introducir el paradigma TODO nace
// bronze, así que un 'require gold' duro bloquearía la app entera el día
// 1. Por eso el modo por defecto de los consumidores exigentes (ML, BI)
// es 'prefer' (avisa, no bloquea). Endurecer a 'require' es un cambio de
// UNA línea aquí cuando el workspace tenga datos gold — sin tocar UI.
// ─────────────────────────────────────────────────────────────────
import { tierOrNull, tierRank, tierRankOrBase, TIER_META, type DatasetTier } from './tier';

/** Servicios/consumidores de datos de la plataforma. */
export type TierConsumer =
  | 'ml'         // training studio / features / predict
  | 'dashboard'  // dashboards / BI
  | 'sql'        // SQL editor
  | 'notebook'   // jupyter / notebooks
  | 'map'        // geo / map
  | 'pipeline'   // pipeline builder (transform/join/split)
  | 'generic';   // picker sin opinión de tier

export type TierPolicyMode =
  | 'off'      // sin gating — cualquier tier vale, no se avisa
  | 'prefer'   // todos seleccionables; por DEBAJO del tier deseado → aviso (caution)
  | 'require'; // por DEBAJO del tier deseado → NO seleccionable

export interface TierPolicy {
  mode: TierPolicyMode;
  /** Tier "deseado" contra el que se compara (el mínimo recomendado/exigido). */
  tier: DatasetTier;
}

/** La tabla de configuración — el único sitio que edita quién quiere qué. */
const POLICY: Record<TierConsumer, TierPolicy> = {
  ml:        { mode: 'prefer', tier: 'gold' },
  dashboard: { mode: 'prefer', tier: 'gold' },
  sql:       { mode: 'off',    tier: 'bronze' },
  notebook:  { mode: 'off',    tier: 'bronze' },
  map:       { mode: 'prefer', tier: 'silver' },
  pipeline:  { mode: 'off',    tier: 'bronze' },
  generic:   { mode: 'off',    tier: 'bronze' },
};

export function tierPolicy(consumer: TierConsumer | undefined): TierPolicy {
  return POLICY[consumer ?? 'generic'] ?? POLICY.generic;
}

/** ¿Puede ESTE consumidor seleccionar un dataset de este tier? Solo 'require'
 *  llega a bloquear; 'off'/'prefer' siempre permiten (prefer solo avisa). */
export function isDatasetAllowed(consumer: TierConsumer | undefined, tier: DatasetTier | string | null | undefined): boolean {
  const p = tierPolicy(consumer);
  if (p.mode !== 'require') return true;
  // Untiered/normal ordena por debajo de bronze → no cumple un 'require'.
  return tierRankOrBase(tierOrNull(tier)) >= tierRank(p.tier);
}

export type TierNoticeLevel = 'block' | 'caution';
export interface TierNotice {
  level: TierNoticeLevel;
  /** Texto corto para tooltip / chip. */
  message: string;
}

/** El aviso a mostrar para un dataset de este tier ante este consumidor, o
 *  null si no hay nada que decir (tier suficiente, o política 'off'). */
export function tierNotice(consumer: TierConsumer | undefined, tier: DatasetTier | string | null | undefined): TierNotice | null {
  const p = tierPolicy(consumer);
  if (p.mode === 'off') return null;
  const t = tierOrNull(tier);
  if (tierRankOrBase(t) >= tierRank(p.tier)) return null; // tier suficiente
  const want = TIER_META[p.tier].label;
  const have = t ? TIER_META[t].label : 'Normal'; // untiered = "Normal"
  if (p.mode === 'require') {
    return { level: 'block', message: `Requiere ${want} — este dataset es ${have}` };
  }
  return { level: 'caution', message: `Se recomienda ${want} — este dataset es ${have}` };
}
