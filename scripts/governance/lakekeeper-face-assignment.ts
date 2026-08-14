#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/lakekeeper-face-assignment.ts
//
// ⭐ **LA CARA COMO PROXY DE CONFIANZA** — le asigna `modify` en Lakekeeper.
// Sustrato: docs/architecture/sustrato-02.md §5·bis
//
// ── EL PROBLEMA, MEDIDO ────────────────────────────────────────────
// Hay DOS capas de autorización y no estaban alineadas:
//
//   Spark → la cara → Index autoriza al LLAMANTE          ✅ es `writer`
//                   → acuña credencial de escritura       ✅ (mode:'auto')
//                   → Spark escribe los Parquet           ✅
//                   → COMMIT → Lakekeeper autoriza a LA CARA  ⛔
//
//     ForbiddenException: Table action `can_commit` forbidden
//
// Porque la cara reenvía **con su propia credencial**, así que OpenFGA comprueba
// a *la cara*, no a quien preguntó. Y la cara no tenía asignación:
//
//   oidc~21a12588…  describe · create · modify   ← el escritor DIRECTO
//   oidc~bc8c8a9e…  select
//   oidc~c3219179…  select
//   (la cara, ausente)
//
// Por eso `warehouse-writer` escribía **saltándose la cara**: era el único con
// `modify`. Los dos motivos estaban apilados — `mode:'read'` y esto.
//
// ── LA DECISIÓN (owner, 2026-08-09): **A · proxy de confianza** ────
// Index es la autoridad para todo lo que entra por la puerta; Lakekeeper confía
// en la cara. Es el patrón *trusted subsystem*, y **ya era así en lectura** —
// sólo que nadie lo notó porque escribir era imposible.
//
// La defensa de que la cara pueda commitear en nombre de otro es que **Index ya
// autorizó**, y S4 demostró con control negativo que ese corte funciona:
// revocar el grant en Index deja a Spark fuera.
//
// La alternativa era *identity passthrough* (la cara reenvía el token del
// llamante), estrictamente mejor y con un coste que muerde: **duplicar la
// política en dos almacenes** —`principal_grants` y OpenFGA— sincronizados a
// mano. Se descartó por eso.
//
// ── EL CONJUNTO, Y POR QUÉ NO ES EL MÍNIMO QUE YO QUERÍA ───────────
// Primer intento: **sólo `modify`**, por minimalismo. Medido: NO basta —
// `can_commit` sobre la TABLA siguió denegado. `modify` sobre el warehouse
// gobierna el objeto warehouse, no el commit de los tabulares que contiene.
//
// Se replica el conjunto del ESCRITOR (`describe` · `create` · `modify`), que es
// la única configuración de la que hay prueba de que commitea: lleva meses
// escribiendo por la vía directa. Deducir el mínimo del modelo de OpenFGA a ojo
// ya falló una vez; esto se copia de lo que funciona y se estrecha midiendo.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/lakekeeper-face-assignment.ts --dry-run
//   npx dotenv -e .env.local -- npx tsx scripts/governance/lakekeeper-face-assignment.ts
// ═══════════════════════════════════════════════════════════════════

/** El conjunto del ESCRITOR, copiado de lo que demostradamente commitea. */
const TIPOS = ['describe', 'create', 'modify'] as const;

const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/catalog$/, '').replace(/\/$/, '');

interface Asignacion {
  type: string;
  user?: string;
  role?: string;
}

async function main() {
  const seco = process.argv.includes('--dry-run');
  const { upstreamToken } = await import('../../lib/governance/catalog-upstream');
  const H = { authorization: `Bearer ${await upstreamToken()}`, 'content-type': 'application/json' };

  // ① ¿Quién es la cara para Lakekeeper?
  //
  // ⛔⛔ AQUÍ ESTUVO EL BUG, y costó dar S5·1 por arreglado cuando no lo estaba.
  //
  // La versión original decía «se PREGUNTA, no se copia» y llamaba a `whoami`.
  // Pero **`whoami` responde por quien EJECUTA EL SCRIPT**, no por el runtime
  // desplegado. Corrido desde un portátil con `.env.local`, `whoami` devuelve
  // `lakekeeper-operator` — y los grants aterrizaron en un principal que **no es
  // la cara de producción**. Resultado: el check de permisos decía PERMITE (para
  // el principal equivocado) mientras Spark seguía recibiendo `can_commit
  // forbidden` (para el correcto).
  //
  // Cómo se dedujo cuál es la de verdad, sin poder leer el secreto de Vercel:
  //   · las lecturas en produccion FUNCIONAN      => la cara tiene `select`
  //   · el commit FALLA                           => la cara NO tiene `modify`
  //   · `lakekeeper-operator` SÍ tiene `modify`   => la cara NO es `operator`
  //
  // ⇒ El principal se pasa EXPLÍCITO. `whoami` queda sólo como conveniencia para
  //   ejecuciones dentro del propio runtime, y avisa.
  //
  //   --principal=oidc~…    el id de la cara DESPLEGADA (obligatorio en remoto)
  const arg = process.argv.find((a) => a.startsWith('--principal='));
  let usuario: string;
  let nombre: string;
  if (arg) {
    usuario = arg.slice('--principal='.length).trim();
    const u = (await (await fetch(`${base}/management/v1/user/${encodeURIComponent(usuario)}`, { headers: H })).json()) as any;
    nombre = u?.name ?? '(desconocido)';
    console.log(`la cara = ${nombre}  (${usuario})   [EXPLÍCITA]`);
  } else {
    const yo = (await (await fetch(`${base}/management/v1/whoami`, { headers: H })).json()) as any;
    usuario = yo.id;
    nombre = yo.name;
    console.log(`la cara = ${nombre}  (${usuario})   [whoami]`);
    console.log('⚠️  whoami responde por QUIEN EJECUTA, no por el runtime desplegado.');
    console.log('⚠️  Si esto no corre DENTRO de la app, usa --principal=oidc~…');
  }
  if (!usuario?.startsWith('oidc~')) throw new Error('el principal debe ser un id `oidc~…`');

  const { warehouses } = (await (await fetch(`${base}/management/v1/warehouse`, { headers: H })).json()) as any;
  console.log(`warehouses: ${warehouses.length}\n`);

  let cambiados = 0;
  let yaEstaban = 0;
  let fallos = 0;

  for (const w of warehouses) {
    const url = `${base}/management/v1/permissions/warehouse/${w.id}/assignments`;
    const actual = (await (await fetch(url, { headers: H })).json()) as { assignments: Asignacion[] };
    const faltan = TIPOS.filter((t) => !(actual.assignments ?? []).some((a) => a.user === usuario && a.type === t));
    const tiene = faltan.length === 0;

    if (tiene) {
      console.log(`  ✅ ${w.name.slice(0, 42).padEnd(44)} ya los tenía`);
      yaEstaban++;
      continue;
    }
    if (seco) {
      console.log(`  ▸ ${w.name.slice(0, 42).padEnd(44)} (dry-run) faltan: ${faltan.join(', ')}`);
      continue;
    }

    const r = await fetch(url, {
      method: 'POST',
      headers: H,
      body: JSON.stringify({ writes: faltan.map((t) => ({ type: t, user: usuario })), deletes: [] }),
    });
    if (r.ok) {
      console.log(`  ✅ ${w.name.slice(0, 42).padEnd(44)} concedidos: ${faltan.join(', ')}`);
      cambiados++;
    } else {
      console.log(`  ⛔ ${w.name.slice(0, 42).padEnd(44)} ${r.status} ${(await r.text()).slice(0, 120)}`);
      fallos++;
    }
  }

  if (seco) {
    console.log('\n--dry-run: no se tocó nada.');
    return;
  }

  // ── GATE: que la asignación esté DE VERDAD, releída del servidor. Que el POST
  //    devuelva 2xx no prueba que quedara escrita.
  console.log('\n═══ GATE ═══');
  let ok = 0;
  for (const w of warehouses) {
    const a = (await (
      await fetch(`${base}/management/v1/permissions/warehouse/${w.id}/assignments`, { headers: H })
    ).json()) as { assignments: Asignacion[] };
    const tiene = TIPOS.every((t) => (a.assignments ?? []).some((x) => x.user === usuario && x.type === t));
    if (tiene) ok++;
    else console.log(`  ⛔ ${w.name} incompleto tras el intento`);
  }
  console.log(`  ${ok}/${warehouses.length} warehouses con la cara en [${TIPOS.join(', ')}]`);
  console.log(`\nconcedidos ${cambiados} · ya estaban ${yaEstaban} · fallos ${fallos}`);
  if (ok !== warehouses.length) process.exit(1);
  console.log('🟢 la cara puede commitear. S5·1 puede volver a correr.');
}

main().catch((e) => {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
});

// ⚠️ `export {}` convierte este fichero en MÓDULO. Sin él TypeScript lo trata como un
// script de scope GLOBAL, y sus constantes (`BASE`, `forma`, `fallos`…) chocan con las de
// los hermanos de su carpeta: errores `TS2451`/`TS2393` que no son de ningún script en
// particular sino de compartir espacio de nombres. No cambia lo que hace.
export {};
