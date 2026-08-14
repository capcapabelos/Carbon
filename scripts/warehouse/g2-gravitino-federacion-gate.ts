#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════════════════
// G2 · ¿QUÉ ES, MEDIDA, LA «FEDERACIÓN NATIVA» DE GRAVITINO?
//
// Y la pregunta que importa más: **¿el catálogo aguanta los tipos de objeto que
// nuestro norte necesita** —tablas, ficheros/volúmenes, colas, modelos, vistas,
// conexiones— **bajo un solo modelo?**
//
// El folleto lo vende con un diagrama. Esto lo pregunta al servidor:
//
//   ① qué PROVEEDORES de catálogo acepta de verdad  (se descubre mandando uno falso)
//   ② qué TIPOS de entidad tiene la API             (fileset · model · topic · table)
//   ③ ⭐ FEDERACIÓN, en concreto: montar un catálogo **Iceberg REST ajeno** y ver si
//      escribe en él sin copiar nada — y el veredicto es que el catálogo de ABAJO
//      lo vea, no que Gravitino diga que sí.
//
// Servidor completo (NO el Iceberg REST server: son dos artefactos distintos):
//   docker run -d --name grav-full -p 18090:8090 apache/gravitino:1.3.0
//   docker run -d --name grav-irc  -p 19001:9001 apache/gravitino-iceberg-rest:1.2.0
//
// SÓLO LECTURA sobre nuestra infraestructura: todo ocurre entre los dos contenedores.
// Correr:  npx tsx scripts/warehouse/g2-gravitino-federacion-gate.ts
// ═══════════════════════════════════════════════════════════════════════════════

const G = process.env.GRAVITINO_URL ?? 'http://localhost:18090';
const METALAKE = 'probe';
/** Un Iceberg REST cualquiera, para probar la federación sin meter identidad de por
 *  medio. Aquí, el propio IRC de Gravitino (sin auth por defecto). */
const IRC_AJENO = process.env.IRC_AJENO ?? 'http://host.docker.internal:19001';
/** ⚠️ El MISMO servidor, visto desde el host. `host.docker.internal` sólo resuelve
 *  DENTRO de un contenedor: verificar con esa URL da un timeout que parece un fallo
 *  de federación y no lo es. */
const IRC_DESDE_HOST = process.env.IRC_DESDE_HOST ?? 'http://localhost:19001';

const api = async (ruta: string, init: RequestInit = {}) => {
  const r = await fetch(`${G}${ruta}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
  const t = await r.text();
  let b: any = t;
  try { b = JSON.parse(t); } catch { /* texto */ }
  return { status: r.status, body: b, texto: t };
};

async function main(): Promise<void> {
  console.log('═══ G2 · GRAVITINO 1.3.0 — SERVIDOR COMPLETO ═══\n');

  // ── ⓪ el metalake, que es su unidad de tenencia ─────────────────────────────
  await api('/api/metalakes', {
    method: 'POST',
    body: JSON.stringify({ name: METALAKE, comment: 'sonda', properties: {} }),
  });

  // ── ① qué proveedores acepta — se descubre provocando el error ──────────────
  console.log('① los PROVEEDORES de catálogo que acepta');
  const falso = await api(`/api/metalakes/${METALAKE}/catalogs`, {
    method: 'POST',
    body: JSON.stringify({ name: 'x', type: 'RELATIONAL', provider: 'no-existe', properties: {} }),
  });
  console.log(`   provider inválido → ${falso.status}`);
  console.log(`   ${String(falso.body?.message ?? falso.texto).slice(0, 400)}`);

  // ── ② los TIPOS de entidad de la API ────────────────────────────────────────
  console.log('\n② los TIPOS de objeto que el catálogo modela');
  const tipos: [string, string][] = [
    ['RELATIONAL', 'hive'], ['FILESET', 'hadoop'], ['MESSAGING', 'kafka'], ['MODEL', 'model'],
  ];
  for (const [tipo, prov] of tipos) {
    const r = await api(`/api/metalakes/${METALAKE}/catalogs`, {
      method: 'POST',
      body: JSON.stringify({ name: `t_${tipo.toLowerCase()}`, type: tipo, provider: prov, properties: {} }),
    });
    const msg = String(r.body?.message ?? '').slice(0, 90);
    console.log(`   ${tipo.padEnd(12)} provider=${prov.padEnd(8)} → ${r.status}  ${r.status < 300 || r.status === 409 ? '✅ EXISTE' : msg}`);
  }

  // ── ③ ⭐ LA FEDERACIÓN, con el bucle CERRADO ──────────────────────────────
  //
  // `catalog-backend: rest` es la pieza: Gravitino **no copia** el catálogo ajeno,
  // se pone DELANTE de él. Se prueba contra un Iceberg REST sin auth (el propio IRC
  // de Gravitino) para aislar la federación de la identidad — con Polaris el error
  // era `Not authorized`, que no distingue «no federa» de «no le pasé el token».
  console.log('\n③ ⭐ la FEDERACIÓN — montar un Iceberg REST ajeno y ESCRIBIR en él');
  const NOMBRE = `fed_${Math.floor(Date.now() / 1000)}`;
  const fed = await api(`/api/metalakes/${METALAKE}/catalogs`, {
    method: 'POST',
    body: JSON.stringify({
      name: NOMBRE,
      type: 'RELATIONAL',
      provider: 'lakehouse-iceberg',
      properties: { 'catalog-backend': 'rest', uri: `${IRC_AJENO}/iceberg/` },
    }),
  });
  console.log(`   montar el catálogo ajeno → ${fed.status}`);

  const ns = await api(`/api/metalakes/${METALAKE}/catalogs/${NOMBRE}/schemas`);
  console.log(`   listar SUS schemas       → ${ns.status}  ${ns.texto.slice(0, 90)}`);

  const esquema = `desde_gravitino_${Math.floor(Date.now() / 1000)}`;
  const cr = await api(`/api/metalakes/${METALAKE}/catalogs/${NOMBRE}/schemas`, {
    method: 'POST', body: JSON.stringify({ name: esquema, comment: '', properties: {} }),
  });
  console.log(`   CREAR un schema EN EL AJENO → ${cr.status}`);

  // ⭐ El veredicto no es que Gravitino diga que sí: es que el catálogo de ABAJO
  //   lo vea. Es la misma disciplina que «listar el bucket» en la sonda de Polaris.
  const visto = await (await fetch(`${IRC_DESDE_HOST}/iceberg/v1/namespaces`)).text();
  const okFed = visto.includes(esquema);
  console.log(`   ⭐ ¿lo ve el catálogo de ABAJO? ${okFed ? '✅ SÍ' : '❌ NO'}  ${visto.slice(0, 160)}`);
  console.log(`   ⇒ ${okFed ? 'federa de verdad: se pone DELANTE, no copia' : 'no concluyente'}`);

  // ── ④ el modelo de permisos: ¿es uno solo para todos los tipos? ─────────────
  console.log('\n④ el modelo de permisos');
  for (const p of ['roles', 'users', 'groups']) {
    const r = await api(`/api/metalakes/${METALAKE}/${p}`);
    console.log(`   /${p.padEnd(7)} → ${r.status}  ${String(r.texto).slice(0, 90)}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

// ⚠️ `export {}` convierte este fichero en MÓDULO. Sin él TypeScript lo trata como un
// script de scope GLOBAL, y sus constantes (`URI`, `CRED`, `SEP`, `WAREHOUSE`…) chocan con
// las de los hermanos de esta carpeta: 20 errores `TS2451`/`TS2393` que no son de ningún
// script en particular sino de compartir espacio de nombres. No cambia lo que hace.
export {};
