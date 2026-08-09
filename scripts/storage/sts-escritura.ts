#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/sts-escritura.ts
//
// ⭐ ¿La credencial vendida puede ESCRIBIR en su propio prefijo?
//
// ── EL HUECO QUE ESTO TAPA ─────────────────────────────────────────
// `sts-aislamiento.ts` (§6) midió tres cosas: leer lo suyo, leer lo ajeno y
// escribir en lo ajeno. Las tres correctas. **Nunca midió escribir en LO SUYO** —
// y ése es justo el permiso que necesita cualquier escritor.
//
// El síntoma apareció en S5·1: Spark falló con
// `S3Exception: Access Denied (403)` al cerrar el fichero Parquet, después de que
// el catálogo le hubiera entregado credenciales sin rechistar. Un gate de
// aislamiento que sólo comprueba lo que NO se puede hacer deja pasar un sistema
// que no puede hacer NADA.
//
// ⚠️ Con las variables de checksum puestas: sin ellas R2 rechaza el multipart con
// `BadDigest` y la sonda mediría su propia configuración (sustrato-01 §8).
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/sts-escritura.ts
// ═══════════════════════════════════════════════════════════════════

import { spawnSync } from 'node:child_process';
import { upstreamToken } from '../../lib/governance/catalog-upstream';

const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/catalog$/, '').replace(/\/$/, '');
const WH = 'bbf1a17c-909c-11f1-bb36-0f11f25ffcc4';
const TABLA = 'ds_a4f04e500a6f49e9bffd6c2c7cc66469';
const NS = ['main', 'my_first_project'];
const US = String.fromCharCode(31);

const PY = `
import os
import pyarrow.fs as fs
s3 = fs.S3FileSystem(
    access_key=os.environ["V_AK"], secret_key=os.environ["V_SK"],
    session_token=os.environ["V_ST"], endpoint_override=os.environ["V_EP"],
    region=os.environ.get("V_RG", "auto"), scheme="https",
    force_virtual_addressing=False)

pref = os.environ["V_PROPIO"]

try:
    s3.get_file_info(fs.FileSelector(pref, recursive=False))
    print("   (1) LEER su prefijo      ->  PERMITE")
except Exception as e:
    print("   (1) LEER su prefijo      ->  %s" % str(e)[:70])

# El que faltaba. Bajo /data/, que es donde Iceberg escribe de verdad.
p = pref + "/data/__sts_write_probe.parquet"
try:
    with s3.open_output_stream(p) as f: f.write(b"probe" * 100)
    print("   (2) ESCRIBIR en su pref. ->  PERMITE")
    try:
        s3.delete_file(p); print("   (3) BORRAR lo que escribio ->  PERMITE")
    except Exception as e:
        print("   (3) BORRAR lo que escribio ->  %s" % str(e)[:60])
except Exception as e:
    m = str(e)
    cual = "DENIEGA(403)" if "Denied" in m or "403" in m else m[:70]
    print("   (2) ESCRIBIR en su pref. ->  %s" % cual)
`;

async function main() {
  const H = { authorization: `Bearer ${await upstreamToken()}` };
  const r = await fetch(
    `${base}/catalog/v1/${WH}/namespaces/${encodeURIComponent(NS.join(US))}/tables/${TABLA}`,
    { headers: { ...H, 'X-Iceberg-Access-Delegation': 'vended-credentials' } },
  );
  if (!r.ok) throw new Error(`loadTable → ${r.status}`);
  const j = (await r.json()) as any;
  const cfg = j.config ?? {};
  const loc: string = j.metadata?.location ?? '';
  if (!cfg['s3.session-token']) throw new Error('el catálogo no vendió credencial');

  console.log(`tabla    : ${NS.join('.')}.${TABLA}`);
  console.log(`location : ${loc}`);
  console.log(`claves   : ${Object.keys(cfg).filter((k) => k.startsWith('s3.')).join(', ')}\n`);
  console.log('con la credencial VENDIDA:');

  const res = spawnSync('python', ['-c', PY], {
    env: {
      ...process.env,
      V_AK: cfg['s3.access-key-id'],
      V_SK: cfg['s3.secret-access-key'],
      V_ST: cfg['s3.session-token'],
      V_EP: cfg['s3.endpoint'] ?? process.env.LAKEHOUSE_S3_ENDPOINT,
      V_RG: cfg['s3.region'] ?? 'auto',
      V_PROPIO: loc.replace(/^s3:\/\//, ''),
      AWS_REQUEST_CHECKSUM_CALCULATION: 'when_required',
      AWS_RESPONSE_CHECKSUM_VALIDATION: 'when_required',
      PYTHONIOENCODING: 'utf-8',
    },
    encoding: 'utf8',
  });
  console.log(res.stdout?.trimEnd() || res.stderr?.slice(0, 600));

  const salida = res.stdout ?? '';
  const puedeEscribir = /\(2\).*PERMITE/.test(salida);
  const midio = /\(2\)/.test(salida);

  console.log(`\n${'═'.repeat(58)}`);
  if (!midio) {
    console.log('⛔ SIN VEREDICTO: la sonda no emitió la prueba de escritura.');
    process.exit(2);
  }
  if (puedeEscribir) {
    console.log('🟢 La credencial vendida SÍ puede escribir en su prefijo.');
    console.log('   ⇒ el 403 de S5·1 no viene del vending: hay que mirar más arriba.');
  } else {
    console.log('🔴 LA CREDENCIAL VENDIDA ES DE SÓLO LECTURA.');
    console.log('   ⇒ es la causa del `Access Denied (403)` de S5·1 al cerrar el Parquet,');
    console.log('      y significa que HOY NINGÚN motor puede escribir por la puerta.');
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
});
