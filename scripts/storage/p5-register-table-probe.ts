#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/p5-register-table-probe.ts
//
// P5 · La sonda que decide si mover un inquilino a su warehouse cuesta HORAS o
// SEMANAS. Approach: docs/architecture/substrate-critique-distributed-engine.md §6·P2
//
// ── LA PREGUNTA ────────────────────────────────────────────────────
// En Iceberg la ubicación es POR TABLA. Re-registrar una tabla en otro warehouse
// es metadata, no una copia… **si Lakekeeper acepta una tabla cuya ubicación cae
// fuera del `key-prefix` de ese warehouse**. Su propia documentación dice
// «Never share locations between Warehouses to ensure no data is leaked via
// vended credentials», lo que hace sospechar que NO.
//
//   · si ACEPTA  → P5 es un bucle de `register`, horas, sin tocar un byte
//   · si RECHAZA → P5 es una copia real, y hay que decidir si compensa
//
// ── POR QUÉ NO SE APUNTA A UNA TABLA REAL ──────────────────────────
// ⚠️ Registrar el `metadata-location` de una tabla VIVA en un segundo warehouse
// deja dos entradas de catálogo apuntando a los mismos ficheros. Deshacerlo
// exige un DROP, y un DROP con purga borraría los datos de la tabla original.
// No se apuesta el único workspace con datos (112 datasets) a mi lectura de un
// contrato. Se mide con **ubicaciones que no existen** y se lee la DIFERENCIA
// entre los dos errores, que es donde está la respuesta:
//
//   ① registrar bajo el prefijo AJENO (el del warehouse compartido)
//   ② registrar bajo el prefijo PROPIO del inquilino
//
//   ① «no permitido» + ② «no se encuentra»  → valida el prefijo ANTES de leer.
//                                              CONCLUYENTE: rechaza.
//   ① y ② el mismo error de lectura         → no valida el prefijo ahí; hace
//                                              falta un fichero real (§siguiente).
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/p5-register-table-probe.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { upstreamToken } from '../../lib/governance/catalog-upstream';

const SEP = ''; // el separador de niveles de namespace en la API REST
const NS_SONDA = ['p5probe'];

let jwt = '';
let base = '';
const H = () => ({ authorization: `Bearer ${jwt}`, 'content-type': 'application/json' });

async function prefixDe(warehouse: string): Promise<string> {
  const r = await fetch(`${base}/catalog/v1/config?warehouse=${encodeURIComponent(warehouse)}`, { headers: H() });
  if (!r.ok) throw new Error(`config(${warehouse}) → ${r.status}`);
  // El `prefix` vive en `defaults`, no en `overrides` (medido: buscarlo en el sitio
  // equivocado da «WarehouseId is not a valid UUID», que suena a permisos).
  const p = ((await r.json()) as any)?.defaults?.prefix;
  if (!p) throw new Error(`sin prefix para ${warehouse}`);
  return p;
}

async function registrar(prefix: string, ns: string[], nombre: string, metadata: string) {
  const r = await fetch(
    `${base}/catalog/v1/${prefix}/namespaces/${encodeURIComponent(ns.join(SEP))}/register`,
    { method: 'POST', headers: H(), body: JSON.stringify({ name: nombre, 'metadata-location': metadata }) },
  );
  return { status: r.status, texto: (await r.text()).slice(0, 400) };
}

/** Clasifica el error por su NATURALEZA, que es lo único que decide la pregunta. */
function clase(texto: string): 'ubicacion' | 'lectura' | 'otro' {
  if (/location|prefix|outside|not allowed|forbidden.*location|InvalidLocation/i.test(texto)) return 'ubicacion';
  if (/not found|NoSuchKey|could not read|failed to read|does not exist|IO error|404/i.test(texto)) return 'lectura';
  return 'otro';
}

async function main() {
  base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '').replace(/\/catalog$/, '');
  if (!base) { console.log('❌ falta LAKEHOUSE_REST_URI'); process.exit(1); }
  jwt = await upstreamToken(process.env);

  console.log('═══ P5 · ¿RE-REGISTRAR O COPIAR? ═══\n');

  // El inquilino: el que se movería primero.
  const c = new Client({ connectionString: process.env.DATABASE_URL_DIRECT!, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const { rows } = await c.query(`
    select tw.warehouse_name, tw.key_prefix, tw.bucket, w.name as ws,
           (select count(*)::int from datasets d where d.workspace_id = tw.workspace_id) as datasets
      from tenant_warehouses tw left join workspaces w on w.id = tw.workspace_id
     where tw.state='active' order by datasets desc limit 1`);
  await c.end();
  const inq = rows[0];
  console.log(`inquilino: «${inq.ws}» · ${inq.warehouse_name}`);
  console.log(`   su prefijo   : s3://${inq.bucket}/${inq.key_prefix}`);
  console.log(`   sus datasets : ${inq.datasets}\n`);

  const pInquilino = await prefixDe(inq.warehouse_name);
  const pCompartido = await prefixDe(process.env.LAKEHOUSE_REST_WAREHOUSE ?? 'lakehouse');
  console.log(`prefijos REST → inquilino=${pInquilino}  compartido=${pCompartido}\n`);

  // Un namespace de sonda en el warehouse del inquilino (está vacío; se borra al final).
  const crear = await fetch(`${base}/catalog/v1/${pInquilino}/namespaces`, {
    method: 'POST', headers: H(), body: JSON.stringify({ namespace: NS_SONDA }),
  });
  if (!crear.ok && crear.status !== 409) {
    console.log(`❌ no se pudo crear el namespace de sonda: ${crear.status} ${(await crear.text()).slice(0, 200)}`);
    process.exit(1);
  }
  console.log(`namespace de sonda «${NS_SONDA.join('.')}» en el warehouse del inquilino: ok\n`);

  try {
    const sello = `${process.pid}-${Date.now()}`;
    // ① ubicación AJENA: bajo el prefijo del warehouse compartido (donde viven hoy
    //    las tablas de verdad). Es la que P5 necesitaría que se aceptara.
    const ajena = `s3://${inq.bucket}/warehouse/main.default/ds_p5probe_${sello}/metadata/00000-p5probe.metadata.json`;
    // ② ubicación PROPIA: bajo el prefijo del inquilino. Control: aquí la ubicación
    //    es legítima, así que lo único que puede fallar es leer el fichero.
    const propia = `s3://${inq.bucket}/${inq.key_prefix}/p5probe_${sello}/metadata/00000-p5probe.metadata.json`;

    console.log('① registrar con ubicación AJENA (prefijo del compartido)');
    const a = await registrar(pInquilino, NS_SONDA, `t_ajena_${sello}`, ajena);
    console.log(`   → ${a.status} [${clase(a.texto)}] ${a.texto.replace(/\s+/g, ' ').slice(0, 220)}`);

    console.log('\n② registrar con ubicación PROPIA (prefijo del inquilino) — el control');
    const b = await registrar(pInquilino, NS_SONDA, `t_propia_${sello}`, propia);
    console.log(`   → ${b.status} [${clase(b.texto)}] ${b.texto.replace(/\s+/g, ' ').slice(0, 220)}`);

    console.log(`\n${'═'.repeat(62)}`);
    const ca = clase(a.texto), cb = clase(b.texto);
    if (a.status < 300) {
      console.log('🟢 ACEPTA una ubicación fuera de su prefijo.');
      console.log('   ⇒ P5 es un bucle de `register`: horas, sin copiar un byte.');
      console.log(`   ⚠️ limpia a mano la tabla registrada: t_ajena_${sello}`);
    } else if (ca === 'ubicacion' && cb !== 'ubicacion') {
      console.log('🔴 RECHAZA por UBICACIÓN, y el control lo confirma (② falla por otra cosa).');
      console.log('   ⇒ Lakekeeper valida el prefijo ANTES de leer la metadata.');
      console.log('   ⇒ P5 es una COPIA real de datos. Ahí es donde toca decidir si');
      console.log('      compensa, o si el inquilino va al primer nivel del namespace');
      console.log('      (`w_<ws>.main.default`) dentro del warehouse compartido.');
    } else if (ca === cb) {
      console.log(`🟡 NO CONCLUYENTE: los dos fallan igual ([${ca}]).`);
      console.log('   ⇒ el prefijo no se valida en este punto. Para cerrarlo hace falta');
      console.log('      un metadata.json REAL creado para la sonda (una tabla scratch por');
      console.log('      warehouse-writer), no el de una tabla viva.');
    } else {
      console.log(`🟡 NO CONCLUYENTE: ① [${ca}] vs ② [${cb}] — leer los mensajes de arriba.`);
    }
  } finally {
    const borrar = await fetch(
      `${base}/catalog/v1/${pInquilino}/namespaces/${encodeURIComponent(NS_SONDA.join(SEP))}`,
      { method: 'DELETE', headers: H() },
    );
    console.log(`\n🧹 namespace de sonda borrado: ${borrar.status}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
