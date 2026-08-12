#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/g1-derivar-grants-de-usuario.ts
//
// ⭐⭐ F·2·0 · pasos ① y ② — **DERIVAR los grants de usuario, y COMPROBAR que
// deciden**, con control negativo.
// Approach: docs/architecture/plano-gobernado-approach.md §7·sexies
// Módulo: lib/governance/membership-grants.ts
//
// ── LA DIFERENCIA CON `c5-grants-seed.ts` ──────────────────────────
// Aquél DECLARA a mano las identidades de servicio, porque un servicio no está
// escrito en ninguna otra parte. Éste **no declara a nadie**: proyecta
// `workspace_members`, que es lo que Clerk ya mantiene. Si mañana entra alguien
// nuevo, el permiso sale de correr esto otra vez — no de acordarse.
//
// ── ⚠️ LO QUE ESTE SCRIPT NO HACE, Y ES LA MITAD DEL TRABAJO ───────
// **No mueve el punto de aplicación.** Al terminar, los usuarios TIENEN grants y
// la puerta sigue autorizando por pertenencia al workspace. Eso no es quedarse a
// medias: es el orden que impone el propio problema — encender la comprobación
// antes de sembrar denegaría a los 12 usuarios que hay. Sembrar es lo que hace
// que encender sea posible; encender es F·2·0·②·b.
//
// Y por eso la verificación de aquí abajo es **la que importa**: no comprueba que
// las filas estén, comprueba que `decidePrivilege` **decida distinto** para un
// `viewer` y para un `admin`. Filas que no cambian ninguna decisión son
// decoración, que es exactamente contra lo que avisa `privilege.ts`.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g1-derivar-grants-de-usuario.ts
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g1-derivar-grants-de-usuario.ts --apply
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { derivarGrantsDeMembresia } from '../../lib/governance/membership-grants-queries';
import { ROL_DE_MEMBRESIA, WORKSPACE_ROLES } from '../../lib/governance/membership-grants';
import { canOnChain, canOnDataset } from '../../lib/governance/privilege-queries';
import type { Privilege } from '../../lib/governance/privilege';

const APPLY = process.argv.includes('--apply');

let pass = 0, fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

async function main() {
  console.log('═══ F·2·0 · ① DERIVAR LOS GRANTS DE USUARIO ═══\n');
  console.log('El mapeo vigente (membresía → paquetes que ya existen):');
  for (const r of WORKSPACE_ROLES) {
    const def = ROL_DE_MEMBRESIA[r];
    console.log(`   ${r.padEnd(7)} → ${def.principalRole.padEnd(10)} presta [${def.catalogRoles.join(', ')}]`);
  }
  if (!APPLY) console.log('\n— MODO PLAN — no se escribe nada. Añade `--apply` para derivar.');

  const { data: ws, error } = await supabaseAdmin
    .from('workspaces').select('id, name').is('deleted_at', null);
  if (error) throw new Error(`workspaces: ${error.message}`);

  let totalAlta = 0, totalBaja = 0;
  for (const w of ws ?? []) {
    const r = await derivarGrantsDeMembresia(w.id as string, { apply: APPLY });
    if (r.membresias === 0 && r.plan.baja.length === 0) continue;   // nada que proyectar
    totalAlta += r.plan.alta.length;
    totalBaja += r.plan.baja.length;

    console.log(`\n══ ${w.name} ══  ${r.membresias} membresías`);
    for (const a of r.plan.alta) console.log(`   + ${a.principalRole.padEnd(10)} ${a.userId}`);
    for (const b of r.plan.baja) console.log(`   − ${b.principalRole.padEnd(10)} ${b.userId}   (retirado)`);
    if (r.plan.estables.length) console.log(`   = ${r.plan.estables.length} ya correctas`);
    // ⛔ Un paquete ausente deja el rol derivado SIN permisos: existe y no concede.
    if (r.paquetesAusentes.length) {
      ko(`paquetes que la plantilla no ha sembrado: ${r.paquetesAusentes.join(', ')}`,
         'corre `reseed-tenant-grants.ts` primero');
    }
  }
  console.log(`\nΣ  ${totalAlta} altas · ${totalBaja} bajas`);

  if (!APPLY) {
    console.log('\n(plan — no se ha escrito nada)');
    return;
  }

  // ── ② La verificación: que los grants DECIDAN ──────────────────
  //
  // Se hace sobre el workspace que tiene datos: preguntar por permisos donde no
  // hay nada que gobernar es la debilidad «se declara y no se aplica» escrita a
  // mano.
  console.log('\n═══ ② LA COMPROBACIÓN — con control negativo ═══');

  // ⚠️ **Y se recorren los workspaces por sus MIEMBROS, no por sus datasets.**
  //
  // La primera versión iteraba los workspaces con datos, y por eso midió de menos
  // sin avisar: el único inquilino con datasets tiene `owner` y `admin`, así que
  // el caso `viewer` —el control negativo que de verdad interesa, «lee y NO
  // escribe»— no se comprobó nunca y el resultado salió verde igual.
  //
  // ⇒ Donde hay dataset se pregunta por la CADENA REAL (workspace→catálogo→
  // schema→dataset), que es lo que responde la puerta. Donde no lo hay, se
  // pregunta por la cadena del workspace, que es la misma decisión un nivel más
  // arriba — y se DICE cuál se usó, para que nadie confunda las dos.
  const { data: conDatos } = await supabaseAdmin
    .from('datasets').select('id, workspace_id').limit(1000);
  const datasetDeWs = new Map<string, string>();
  for (const d of conDatos ?? []) {
    if (!datasetDeWs.has(d.workspace_id as string)) datasetDeWs.set(d.workspace_id as string, d.id as string);
  }

  for (const w of ws ?? []) {
    const wsId = w.id as string;
    const { data: miembros } = await supabaseAdmin
      .from('workspace_members').select('user_id, role').eq('workspace_id', wsId);
    if (!miembros?.length) continue;

    const datasetId = datasetDeWs.get(wsId);
    console.log(`\n══ ${w.name} · ${datasetId ? `cadena real hasta el dataset ${datasetId.slice(0, 8)}…` : 'cadena del workspace (sin datasets)'} ══`);

    const puede = async (userId: string, p: Privilege) =>
      datasetId
        ? (await canOnDataset({ kind: 'user', id: userId }, wsId, datasetId, p)).allowed
        : (await canOnChain({ kind: 'user', id: userId }, wsId, [{ kind: 'workspace', id: wsId }], p)).allowed;

    const esperar = async (etiqueta: string, userId: string, p: Privilege, esperado: boolean) => {
      const real = await puede(userId, p);
      real === esperado
        ? ok(`${etiqueta.padEnd(38)} ${p.padEnd(18)} → ${real ? 'PERMITE' : 'DENIEGA'}`)
        : ko(`${etiqueta.padEnd(38)} ${p.padEnd(18)} → ${real ? 'PERMITE' : 'DENIEGA'}`, `se esperaba ${esperado}`);
    };

    const porRol = new Map<string, string>();
    for (const m of miembros) {
      const rol = String(m.role);
      if (!porRol.has(rol)) porRol.set(rol, m.user_id as string);
    }

    for (const [rol, userId] of porRol) {
      const escribe = rol === 'owner' || rol === 'admin' || rol === 'editor';
      const lee = rol !== 'guest';
      await esperar(`${rol} lee`, userId, 'TABLE_READ_DATA', lee);
      await esperar(`${rol} escribe`, userId, 'TABLE_WRITE_DATA', escribe);
      // ⭐⭐ La separación de deberes, comprobada en vivo: sólo `owner` concede.
      await esperar(`${rol} CONCEDE permisos`, userId, 'WORKSPACE_MANAGE_ACCESS', rol === 'owner');
    }

    // ⭐⭐⭐ EL CONTROL NEGATIVO. Sin esto, sembrar sólo prueba que las filas
    // entraron: un usuario que no es de este inquilino tiene que recibir una
    // DENEGACIÓN de verdad, no un permiso por omisión.
    await esperar('⭐ un usuario AJENO al workspace', 'user_ajeno_que_no_existe', 'TABLE_READ_DATA', false);
    await esperar('⭐ un usuario AJENO al workspace', 'user_ajeno_que_no_existe', 'TABLE_WRITE_DATA', false);
  }

  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(`\n❌ ${(e as Error).message}`); process.exit(1); });
