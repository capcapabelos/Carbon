// ═══════════════════════════════════════════════════════════════════
// lib/governance/policy-queries.ts
//
// C1 · La lectura de políticas efectivas — lo ÚNICO de este módulo que habla
// con Postgres. La decisión (qué gana, qué se hereda, qué enmascara) vive en
// `policy.ts`, que es puro y está probado sin infraestructura.
//
// Camino: objetivo → CADENA de securables → adjuntos de esa cadena → resolver.
// La cadena se RESUELVE contra la BD; no se deriva de nombres ni se asume.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import {
  resolveEffectivePolicies,
  isPolicyType,
  type AttachedPolicy,
  type EffectivePolicy,
  type PolicyRecord,
  type SecurableRef,
} from './policy';

/** La cadena de gobierno de un dataset, del menos al más específico. */
export async function resolveDatasetSecurableChain(datasetId: string): Promise<SecurableRef[]> {
  const { data: ds, error } = await supabaseAdmin
    .from('datasets')
    .select('id, workspace_id, schema_id')
    .eq('id', datasetId)
    .maybeSingle();
  // ⚠️ supabase-js NO LANZA: devuelve `{error}`. Omitir esta comprobación es el
  // bug B1 — dar por buena una lectura que no ocurrió.
  if (error) throw new Error(`policy chain: datasets ${datasetId}: ${error.message}`);
  if (!ds) throw new Error(`policy chain: el dataset ${datasetId} no existe`);

  const chain: SecurableRef[] = [{ kind: 'workspace', id: ds.workspace_id as string }];

  if (ds.schema_id) {
    const { data: sch, error: schErr } = await supabaseAdmin
      .from('schemas')
      .select('id, catalog_id')
      .eq('id', ds.schema_id)
      .maybeSingle();
    if (schErr) throw new Error(`policy chain: schemas ${ds.schema_id}: ${schErr.message}`);
    if (sch) {
      if (sch.catalog_id) chain.push({ kind: 'catalog', id: sch.catalog_id as string });
      chain.push({ kind: 'schema', id: sch.id as string });
    }
  }

  chain.push({ kind: 'dataset', id: ds.id as string });
  return chain;
}

/** Los adjuntos que caen en una cadena, con su política ya hidratada. */
export async function loadAttachedPolicies(chain: readonly SecurableRef[]): Promise<AttachedPolicy[]> {
  if (chain.length === 0) return [];

  // Dos consultas en vez de un embed de PostgREST: el embed depende del nombre
  // de la relación en el cache del esquema, que es estado remoto y se puede
  // quedar rancio. Dos lecturas explícitas no dependen de nada de eso.
  const { data: rows, error } = await supabaseAdmin
    .from('policy_attachments')
    .select('policy_id, securable_kind, securable_id')
    .in('securable_id', chain.map((s) => s.id));
  if (error) throw new Error(`policy attachments: ${error.message}`);
  if (!rows || rows.length === 0) return [];

  // `securable_id` es un uuid global, pero el par (kind,id) es la clave real.
  // Filtrar por el PAR evita que un id repetido entre tablas cuele un adjunto.
  const inChain = new Set(chain.map((s) => `${s.kind}:${s.id}`));
  const relevant = rows.filter((r) => inChain.has(`${r.securable_kind}:${r.securable_id}`));
  if (relevant.length === 0) return [];

  const { data: pols, error: polErr } = await supabaseAdmin
    .from('policies')
    .select('id, workspace_id, name, description, type, content, enabled')
    .in('id', [...new Set(relevant.map((r) => r.policy_id as string))]);
  if (polErr) throw new Error(`policies: ${polErr.message}`);

  const byId = new Map<string, PolicyRecord>();
  for (const p of pols ?? []) {
    if (!isPolicyType(p.type)) continue; // un tipo que TS no conoce → se ignora, no se adivina
    byId.set(p.id as string, {
      id: p.id as string,
      workspaceId: p.workspace_id as string,
      name: p.name as string,
      description: (p.description as string) ?? '',
      type: p.type,
      content: (p.content as Record<string, unknown>) ?? {},
      enabled: p.enabled as boolean,
    });
  }

  const out: AttachedPolicy[] = [];
  for (const r of relevant) {
    const policy = byId.get(r.policy_id as string);
    if (!policy) continue;
    out.push({
      policy,
      securable: { kind: r.securable_kind as SecurableRef['kind'], id: r.securable_id as string },
    });
  }
  return out;
}

/** Las políticas efectivas de un dataset — la pregunta que hace un consumidor. */
export async function loadEffectivePoliciesForDataset(datasetId: string): Promise<EffectivePolicy[]> {
  const chain = await resolveDatasetSecurableChain(datasetId);
  const attached = await loadAttachedPolicies(chain);
  return resolveEffectivePolicies(chain, attached);
}

/** Igual, para cualquier cadena ya resuelta (catálogo, schema, workspace). */
export async function loadEffectivePoliciesForChain(chain: readonly SecurableRef[]): Promise<EffectivePolicy[]> {
  return resolveEffectivePolicies(chain, await loadAttachedPolicies(chain));
}
