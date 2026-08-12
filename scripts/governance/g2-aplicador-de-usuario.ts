#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/g2-aplicador-de-usuario.ts
//
// ⭐⭐ F·2·0·② · **EL GATE DEL APLICADOR** — que la puerta decida distinto según
// quién pregunte.
// Aplicador: lib/governance/user-authz.ts · cableado en lib/compute/junction.ts
//
// ── QUÉ MIDE Y QUÉ NO ──────────────────────────────────────────────
// Mide **la función que la puerta llama**, con los sujetos y los datasets reales
// de producción. No mide el camino HTTP entero: eso es el canary, y necesita el
// motor vivo y `USER_AUTHZ` encendido en el despliegue.
//
// ⚠️ Y la distinción importa, porque ya nos mordió: *«un health-check dice que el
// proceso vive; sólo un e2e que ESCRIBA dice que el camino de escritura existe»*.
// Esto es lo primero, no lo segundo, y por eso lo dice en voz alta.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g2-aplicador-de-usuario.ts
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { autorizarUsuario, modoDeUsuario } from '../../lib/governance/user-authz';

let pass = 0, fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

async function main() {
  console.log('═══ F·2·0·② · EL GATE DEL APLICADOR ═══\n');

  // ── ① El interruptor, por defecto ──────────────────────────────
  // Un aplicador nuevo que naciera encendido sería una caída con forma de mejora.
  console.log(`   interruptor USER_AUTHZ = "${process.env.USER_AUTHZ ?? '(sin definir)'}" → modo "${modoDeUsuario()}"`);
  modoDeUsuario() === 'off'
    ? ok('nace APAGADO — encenderlo es una decisión, no un efecto secundario')
    : ko(`nace en "${modoDeUsuario()}"`, 'el default tiene que ser `off`');

  // ── ② El workspace con datos ───────────────────────────────────
  const { data: ds } = await supabaseAdmin.from('datasets').select('id, workspace_id').limit(1000);
  const wsConDatos = new Map<string, string[]>();
  for (const d of ds ?? []) {
    const k = d.workspace_id as string;
    if (!wsConDatos.has(k)) wsConDatos.set(k, []);
    if (wsConDatos.get(k)!.length < 3) wsConDatos.get(k)!.push(d.id as string);
  }

  for (const [wsId, datasets] of wsConDatos) {
    const { data: w } = await supabaseAdmin.from('workspaces').select('name').eq('id', wsId).maybeSingle();
    const { data: miembros } = await supabaseAdmin
      .from('workspace_members').select('user_id, role').eq('workspace_id', wsId);
    if (!miembros?.length) continue;

    console.log(`\n══ ${w?.name ?? wsId} · ${datasets.length} datasets de muestra ══`);

    const esperar = async (
      etiqueta: string, userId: string,
      intencion: Parameters<typeof autorizarUsuario>[2],
      esperado: boolean,
    ) => {
      const v = await autorizarUsuario(userId, wsId, intencion);
      // ⭐ Un veredicto de CERO comprobaciones no es un permiso: es que no había
      // nada que comprobar. Sin esta línea, una intención vacía pasaría por verde.
      if (v.allowed && v.comprobaciones === 0) {
        ko(etiqueta, 'PERMITE con 0 comprobaciones — la sonda no midió nada');
        return;
      }
      v.allowed === esperado
        ? ok(`${etiqueta.padEnd(44)} → ${v.allowed ? 'PERMITE' : `DENIEGA (falta ${v.missing})`}`, `${v.comprobaciones} comprobaciones`)
        : ko(`${etiqueta.padEnd(44)} → ${v.allowed ? 'PERMITE' : `DENIEGA (${v.missing})`}`, `se esperaba ${esperado ? 'PERMITE' : 'DENIEGA'}`);
    };

    const vistos = new Set<string>();
    for (const m of miembros) {
      const rol = String(m.role);
      if (vistos.has(rol)) continue;
      vistos.add(rol);
      const u = m.user_id as string;
      const escribe = rol === 'owner' || rol === 'admin' || rol === 'editor';
      const crea = rol === 'owner' || rol === 'admin';   // `editor` NO lleva TABLE_CREATE

      await esperar(`${rol} · lee ${datasets.length} tablas`, u, { lee: datasets }, rol !== 'guest');
      await esperar(`${rol} · escribe en una`, u, { escribe: datasets[0] }, escribe);
      await esperar(`${rol} · CREA una tabla`, u, { crea: true }, crea);
      // La composición: leer varias Y escribir en una, que es lo que hace un DML real.
      await esperar(`${rol} · lee todas y escribe en una`, u, { lee: datasets, escribe: datasets[0] }, escribe);
    }

    // ── ⭐⭐⭐ EL CONTROL NEGATIVO ────────────────────────────────
    // Sin esto el gate sólo probaría que quien tiene permiso lo tiene.
    await esperar('⭐ ajeno · lee', 'user_no_existe_en_ninguna_parte', { lee: datasets }, false);
    await esperar('⭐ ajeno · escribe', 'user_no_existe_en_ninguna_parte', { escribe: datasets[0] }, false);
    await esperar('⭐ ajeno · crea', 'user_no_existe_en_ninguna_parte', { crea: true }, false);

    // ⚠️ Y el control negativo del CONTROL NEGATIVO: que denegar no sea el efecto
    // de que la carga de grants falle en silencio. Si el ajeno y el owner dieran
    // lo mismo, el gate estaría midiendo «todo deniega», no «decide».
    const owner = miembros.find((m) => m.role === 'owner')?.user_id as string | undefined;
    if (owner) {
      const a = await autorizarUsuario(owner, wsId, { lee: datasets });
      const b = await autorizarUsuario('user_no_existe_en_ninguna_parte', wsId, { lee: datasets });
      a.allowed !== b.allowed
        ? ok('⭐⭐ la retícula DISTINGUE — owner y ajeno no reciben lo mismo')
        : ko('la retícula NO distingue', 'owner y ajeno reciben el mismo veredicto');
    }
  }

  // ── ③ ⭐ LOS ROLES QUE NO VIVEN DONDE ESTÁN LOS DATOS ───────────
  //
  // ⚠️ El bloque de arriba sólo recorre workspaces CON datasets, y el único que
  // los tiene no tiene ni un `viewer`. Es decir: el caso más interesante —«el que
  // sólo mira no puede crear»— salía verde sin haberse medido. Es la trampa de
  // medición de siempre: **una sonda que no llega al caso no lo aprueba, lo
  // ignora**, y el resultado se lee igual.
  //
  // `crea` es la única intención que se decide sobre el CONTENEDOR, así que no
  // necesita un dataset — y por eso alcanza a los inquilinos que aún no tienen
  // ninguno. No sustituye a leer/escribir; cubre lo que aquéllas no pueden.
  console.log('\n══ los roles que no viven donde están los datos (sólo `crea`) ══');
  const { data: todosWs } = await supabaseAdmin.from('workspaces').select('id, name').is('deleted_at', null);
  for (const w of todosWs ?? []) {
    const wsId = w.id as string;
    if (wsConDatos.has(wsId)) continue;                 // ya cubierto arriba
    const { data: miembros } = await supabaseAdmin
      .from('workspace_members').select('user_id, role').eq('workspace_id', wsId);
    if (!miembros?.length) continue;

    const vistos = new Set<string>();
    for (const m of miembros) {
      const rol = String(m.role);
      if (vistos.has(rol)) continue;
      vistos.add(rol);
      const debeCrear = rol === 'owner' || rol === 'admin';
      const v = await autorizarUsuario(m.user_id as string, wsId, { crea: true });
      v.allowed === debeCrear
        ? ok(`${String(w.name).slice(0, 18).padEnd(18)} ${rol.padEnd(7)} · CREA → ${v.allowed ? 'PERMITE' : `DENIEGA (falta ${v.missing})`}`)
        : ko(`${String(w.name).slice(0, 18).padEnd(18)} ${rol.padEnd(7)} · CREA → ${v.allowed ? 'PERMITE' : 'DENIEGA'}`, `se esperaba ${debeCrear ? 'PERMITE' : 'DENIEGA'}`);
    }
  }

  // ── ④ ⭐⭐⭐ EL PRE-VUELO DE `enforce` — TODOS, no una muestra ────
  //
  // Los bloques de arriba prueban UN usuario por rol, que es lo que hace falta
  // para saber si la retícula DECIDE. Pero encender `enforce` no es una pregunta
  // sobre roles: es una pregunta sobre **personas**. Si a uno solo de los 12 le
  // falta su grant —porque entró antes de la derivación, porque el webhook falló,
  // porque su rol de Clerk no casa— `enforce` le cierra el editor.
  //
  // ⇒ Aquí se pregunta por CADA miembro de cada workspace CON DATOS, que es
  // exactamente la población a la que el interruptor va a afectar. La muestra
  // sirve para diseñar; el censo es lo que autoriza a encender.
  console.log('\n══ ④ PRE-VUELO DE `enforce` — todos los sujetos, uno a uno ══');
  let sinGrant = 0, revisados = 0;
  for (const [wsId, datasets] of wsConDatos) {
    const { data: w } = await supabaseAdmin.from('workspaces').select('name').eq('id', wsId).maybeSingle();
    const { data: miembros } = await supabaseAdmin
      .from('workspace_members').select('user_id, role').eq('workspace_id', wsId);
    for (const m of miembros ?? []) {
      revisados++;
      const u = m.user_id as string;
      const lee = await autorizarUsuario(u, wsId, { lee: [datasets[0]!] });
      // `viewer` y `guest` NO escriben por diseño: la pregunta del pre-vuelo es si
      // conservan lo que HOY pueden hacer, no si lo pueden todo.
      const debeEscribir = ['owner', 'admin', 'editor'].includes(String(m.role));
      const escribe = await autorizarUsuario(u, wsId, { escribe: datasets[0] });
      const bien = lee.allowed && escribe.allowed === debeEscribir;
      if (!bien) { sinGrant++; ko(`${String(w?.name).slice(0, 14).padEnd(14)} ${String(m.role).padEnd(6)} ${u}`, `lee=${lee.allowed} escribe=${escribe.allowed}`); }
      else ok(`${String(w?.name).slice(0, 14).padEnd(14)} ${String(m.role).padEnd(6)} ${u.slice(0, 18)}…`);
    }
  }
  console.log(
    sinGrant === 0
      ? `\n🏁 ${revisados}/${revisados} sujetos conservan su capacidad ⇒ \`enforce\` NO cierra el editor a nadie`
      : `\n⛔ ${sinGrant} de ${revisados} sujetos PERDERÍAN acceso ⇒ NO encender`,
  );

  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(`\n❌ ${(e as Error).message}`); process.exit(1); });
