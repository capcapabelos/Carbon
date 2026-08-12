#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/g3-future-grants.ts
//
// ⭐⭐ F·2·0·③ — **«QUE UN DATASET NAZCA CON SUS PERMISOS»**, contestado antes de
// construirlo.
// Approach: docs/architecture/plano-gobernado-approach.md §7·septies·④
//
// ── LA PREGUNTA, PLANTEADA COMO MANDA EL §2·4 ──────────────────────
//
//   *«¿Qué problema NUESTRO resuelve, medido?»* — no «qué hace bien Snowflake».
//
// Snowflake necesita `GRANT … ON FUTURE TABLES IN SCHEMA` por una razón concreta
// de SU modelo: allí un grant sobre un esquema **no alcanza a sus tablas**, así
// que cada tabla nueva nace sin permisos y hace falta una declaración aparte que
// diga qué recibirán las que aún no existen.
//
// **Nuestro modelo hereda por la cadena** (`decidePrivilege` recorre workspace →
// catalog → schema → dataset). Si eso es cierto, un dataset nuevo en un
// contenedor ya concedido **nace cubierto por construcción** y el mecanismo
// entero sobra. Si es falso, hay que construirlo.
//
// ⚠️ Es una afirmación, y por tanto se mide. Tres cosas, y las tres tienen que
// ser verdad a la vez:
//   ① **todo** dataset tiene una cadena que EMPIEZA en su workspace;
//   ② los grants derivados están en el CONTENEDOR, no en datasets sueltos;
//   ③ la decisión que permite leer llega **heredada**, no por un grant propio.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g3-future-grants.ts
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { resolveDatasetSecurableChain } from '../../lib/governance/policy-queries';
import { loadGrantsForPrincipal } from '../../lib/governance/privilege-queries';
import { decidePrivilege } from '../../lib/governance/privilege';
import { PRINCIPAL_ROLES_DERIVADOS } from '../../lib/governance/membership-grants';

let pass = 0, fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

async function main() {
  console.log('═══ F·2·0·③ · ¿HACEN FALTA LOS FUTURE GRANTS? ═══\n');

  // ── ① La cadena de TODO dataset empieza en su workspace ────────
  //
  // Es la pieza que convierte un grant de contenedor en cobertura universal: si
  // hubiera un solo dataset cuya cadena no empezara en su inquilino, ése sería
  // exactamente el que un future grant tendría que cubrir.
  console.log('① ¿Toda cadena empieza en el workspace del dataset?\n');
  const { data: ds, error } = await supabaseAdmin.from('datasets').select('id, workspace_id');
  if (error) throw new Error(`datasets: ${error.message}`);

  let rotas = 0, mal = 0;
  const muestra: string[] = [];
  for (const d of ds ?? []) {
    let cadena;
    try {
      cadena = await resolveDatasetSecurableChain(d.id as string);
    } catch (e) {
      rotas++;
      if (muestra.length < 3) muestra.push(`${d.id}: ${(e as Error).message.slice(0, 60)}`);
      continue;
    }
    const raiz = cadena[0];
    if (!raiz || raiz.kind !== 'workspace' || raiz.id !== d.workspace_id) {
      mal++;
      if (muestra.length < 3) muestra.push(`${d.id}: raíz=${raiz?.kind}/${raiz?.id}`);
    }
  }
  const total = (ds ?? []).length;
  mal === 0 && rotas === 0
    ? ok(`${total} datasets · todas las cadenas nacen en su workspace`)
    : ko(`${total} datasets · ${mal} con raíz equivocada · ${rotas} sin cadena`, muestra.join(' | '));

  // ── ② Los grants derivados, ¿están en el contenedor? ───────────
  //
  // ⭐ **Éste es el invariante que sustituye al mecanismo.** Mientras los grants
  // derivados vivan en `workspace`/`catalog`/`schema`, lo que nazca dentro queda
  // cubierto. El día que uno se conceda sobre un `dataset` concreto, ese rol deja
  // de cubrir lo futuro **en silencio** — y ahí sí haría falta un future grant.
  console.log('\n② ¿Los grants derivados están en CONTENEDORES?\n');
  const { data: rolesDerivados } = await supabaseAdmin
    .from('principal_roles').select('id, name, workspace_id')
    .in('name', PRINCIPAL_ROLES_DERIVADOS as string[]);

  const idsPr = (rolesDerivados ?? []).map((r) => r.id as string);
  const { data: bindings } = idsPr.length
    ? await supabaseAdmin.from('catalog_role_bindings').select('catalog_role_id, principal_role_id').in('principal_role_id', idsPr)
    : { data: [] as { catalog_role_id: string }[] };
  const idsCr = [...new Set((bindings ?? []).map((b) => b.catalog_role_id as string))];

  const { data: grants } = idsCr.length
    ? await supabaseAdmin.from('privilege_grants').select('privilege, securable_kind, catalog_role_id').in('catalog_role_id', idsCr)
    : { data: [] as { privilege: string; securable_kind: string }[] };

  const porNivel = new Map<string, number>();
  for (const g of grants ?? []) porNivel.set(g.securable_kind as string, (porNivel.get(g.securable_kind as string) ?? 0) + 1);
  for (const [k, v] of porNivel) console.log(`   ${k.padEnd(10)} ${v} grants`);

  const sobreDataset = porNivel.get('dataset') ?? 0;
  sobreDataset === 0
    ? ok(`${grants?.length ?? 0} grants alcanzables desde los roles derivados · NINGUNO sobre un dataset suelto`)
    : ko(`${sobreDataset} grants sobre datasets sueltos`, 'esos roles NO cubren lo que nazca después');

  // ── ③ ¿La decisión llega HEREDADA? ─────────────────────────────
  //
  // Que el grant esté en el contenedor y que la decisión lo USE son dos cosas.
  // Aquí se pregunta por un dataset real y se mira **de dónde vino el permiso**.
  console.log('\n③ ¿El permiso de lectura llega HEREDADO del contenedor?\n');
  const { data: unDataset } = await supabaseAdmin.from('datasets').select('id, workspace_id').limit(1).maybeSingle();
  if (!unDataset) {
    console.log('   (no hay datasets: nada que comprobar)');
  } else {
    const wsId = unDataset.workspace_id as string;
    const { data: miembros } = await supabaseAdmin
      .from('workspace_members').select('user_id, role').eq('workspace_id', wsId);
    const cadena = await resolveDatasetSecurableChain(unDataset.id as string);
    console.log(`   cadena: ${cadena.map((c) => c.kind).join(' → ')}`);

    for (const m of (miembros ?? []).slice(0, 3)) {
      const g = await loadGrantsForPrincipal({ kind: 'user', id: m.user_id as string }, wsId);
      const d = decidePrivilege(cadena, g, 'TABLE_READ_DATA');
      if (!d.allowed) { ko(`${m.role} no puede leer`, 'la derivación no llegó'); continue; }
      d.inherited && d.grantedBy?.securable.kind !== 'dataset'
        ? ok(`${String(m.role).padEnd(7)} lee por HERENCIA desde '${d.grantedBy?.securable.kind}' (vía ${d.grantedBy?.viaCatalogRole})`)
        : ko(`${m.role} lee por un grant PROPIO del dataset`, 'un dataset nuevo NO quedaría cubierto');
    }
  }

  // ── El veredicto ───────────────────────────────────────────────
  console.log('\n═══ VEREDICTO ═══');
  if (fail === 0) {
    console.log('   ⭐ Los future grants de Snowflake **no hacen falta en nuestro sustrato**:');
    console.log('      la herencia por la cadena YA es el future grant. Un dataset ingerido');
    console.log('      en un contenedor concedido nace cubierto, sin paso manual.');
    console.log('   ⚠️ Y lo que SÍ hace falta es el invariante que lo sostiene: **los grants');
    console.log('      derivados se conceden sobre CONTENEDORES**. Es lo que mide ②, y es lo');
    console.log('      que hay que volver a correr cuando alguien conceda sobre un dataset.');
  } else {
    console.log('   ⛔ La herencia NO cubre lo futuro. Hay que construir el mecanismo.');
  }
  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(`\n❌ ${(e as Error).message}`); process.exit(1); });
