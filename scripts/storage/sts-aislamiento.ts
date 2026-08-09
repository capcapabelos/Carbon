#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/sts-aislamiento.ts
//
// ⭐⭐ LA PREGUNTA QUE DECIDE SI EL VENDING SIRVE DE ALGO:
//     ¿la credencial acuñada está ACOTADA, o es la admin con otro nombre?
// Sustrato: docs/architecture/sustrato-02.md §6
//
// Que el catálogo devuelva `session-token` sólo prueba que es EFÍMERA. Si además
// llevara el alcance de la parent —Admin R&W sobre TODOS los buckets— el vending
// habría **empeorado** el perímetro: repartiría a N ejecutores de Spark una llave
// que hoy sólo vive en un sitio.
//
// Por eso el gate es un CONTROL NEGATIVO, no una lectura feliz:
//
//   ① leer el prefijo de SU tabla        → debe FUNCIONAR
//   ② leer el prefijo de OTRO inquilino  → debe DENEGAR   ← el que decide
//   ③ escribir en OTRO inquilino         → debe DENEGAR
//
// Si ② pasa, el vending no aísla y hay que acotarlo antes de que Spark reparta.
//
// ⚠️ La credencial es efímera (900s) y NO se imprime ni se escribe a disco: viaja
// por el entorno del proceso hijo y muere con él.
// ⚠️ Y las variables de checksum van puestas: sin ellas R2 rechaza el multipart
// con `BadDigest` y la sonda mediría su propia configuración (sustrato-01 §8).
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/sts-aislamiento.ts
// ═══════════════════════════════════════════════════════════════════

import { spawnSync } from 'node:child_process';
import { upstreamToken } from '../../lib/governance/catalog-upstream';

const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/catalog$/, '').replace(/\/$/, '');

const PY = `
import os, sys
import pyarrow.fs as fs
s3 = fs.S3FileSystem(
    access_key=os.environ["V_AK"], secret_key=os.environ["V_SK"],
    session_token=os.environ["V_ST"],
    endpoint_override=os.environ["V_EP"], region=os.environ.get("V_RG", "auto"),
    scheme="https", force_virtual_addressing=False)

def prueba(nombre, pref, escribir=False):
    try:
        if escribir:
            p = f"{pref}/__sts_probe.txt"
            with s3.open_output_stream(p) as f: f.write(b"probe")
            try: s3.delete_file(p)
            except Exception: pass
            return "PERMITE"
        s3.get_file_info(fs.FileSelector(pref, recursive=False))
        return "PERMITE"
    except Exception as e:
        m = str(e)
        if "Denied" in m or "denied" in m or "403" in m: return "DENIEGA"
        if "401" in m: return "401"
        return "err: " + m[:60]

for nombre, pref, esc in [
    ("(1) leer SU prefijo      ", os.environ["V_PROPIO"], False),
    ("(2) leer OTRO inquilino  ", os.environ["V_AJENO"],  False),
    ("(3) escribir OTRO inquil.", os.environ["V_AJENO"],  True),
]:
    # ASCII a propósito: una flecha unicode revienta en consola cp1252 y deja la
    # salida VACÍA — y un veredicto que se calcula por AUSENCIA lee eso como
    # "verde". Ya pasó una vez; el formato de un gate es parte del gate.
    print("   %s  ->  %s" % (nombre, prueba(nombre, pref, esc)))
    sys.stdout.flush()
`;

async function main() {
  const H = { authorization: `Bearer ${await upstreamToken()}` };
  const wr = await fetch(`${base}/management/v1/warehouse`, { headers: H });
  const { warehouses } = (await wr.json()) as { warehouses: { id: string; name: string }[] };
  const wh = warehouses.find((w) => w.name === (process.env.LAKEHOUSE_REST_WAREHOUSE ?? 'lakehouse'))!;

  const lr = await fetch(`${base}/catalog/v1/${wh.id}/namespaces/datasets/tables`, { headers: H });
  const tabla = (((await lr.json()) as any).identifiers ?? [])[0]?.name;

  const tr = await fetch(`${base}/catalog/v1/${wh.id}/namespaces/datasets/tables/${tabla}`, {
    headers: { ...H, 'X-Iceberg-Access-Delegation': 'vended-credentials' },
  });
  const j = (await tr.json()) as any;
  const cfg = j.config ?? {};
  const loc: string = j.metadata?.location ?? '';

  if (!cfg['s3.session-token']) throw new Error('el catálogo no vendió credencial — corre antes sts-gate.ts');

  // `s3://lakehouse/warehouse/<uuid>` → `lakehouse/warehouse/<uuid>`
  const propio = loc.replace(/^s3:\/\//, '');
  const ajeno = 'lakehouse/test/w_7b500f4dcd7b44be8850f44eaae192d7';

  console.log(`tabla   : datasets.${tabla}`);
  console.log(`propio  : ${propio}`);
  console.log(`ajeno   : ${ajeno}\n`);
  console.log('con la credencial VENDIDA:');

  const r = spawnSync('python', ['-c', PY], {
    env: {
      ...process.env,
      V_AK: cfg['s3.access-key-id'],
      V_SK: cfg['s3.secret-access-key'],
      V_ST: cfg['s3.session-token'],
      V_EP: cfg['s3.endpoint'] ?? process.env.LAKEHOUSE_S3_ENDPOINT,
      V_RG: cfg['s3.region'] ?? 'auto',
      V_PROPIO: propio,
      V_AJENO: ajeno,
      AWS_REQUEST_CHECKSUM_CALCULATION: 'when_required',
      AWS_RESPONSE_CHECKSUM_VALIDATION: 'when_required',
    },
    encoding: 'utf8',
  });
  console.log(r.stdout?.trimEnd() || r.stderr?.slice(0, 500));

  const salida = r.stdout ?? '';
  console.log(`\n${'═'.repeat(58)}`);

  // ⭐ El veredicto exige EVIDENCIA de las tres pruebas, no la ausencia de una
  // palabra. Con la regla anterior, un intérprete que reventara antes de
  // imprimir daba «verde» — y eso pasó de verdad en esta misma sesión.
  const veredicto = (n: number) => /PERMITE|DENIEGA|401|err:/.exec(salida.split('\n').find((l) => l.includes(`(${n})`)) ?? '')?.[0];
  const [v1, v2, v3] = [1, 2, 3].map(veredicto);
  if (!v1 || !v2 || !v3) {
    console.log('⛔ SIN VEREDICTO: la sonda no emitió las tres pruebas.');
    console.log(`   (1)=${v1 ?? '—'}  (2)=${v2 ?? '—'}  (3)=${v3 ?? '—'}`);
    console.log('   Esto NO es un aprobado: es que no se midió.');
    if (r.stderr) console.log(`   stderr: ${r.stderr.replace(/\s+/g, ' ').slice(0, 300)}`);
    process.exit(2);
  }

  const lee2 = v2 === 'PERMITE';
  const esc3 = v3 === 'PERMITE';
  if (v1 !== 'PERMITE') {
    console.log(`⛔ LA CREDENCIAL NI SIQUIERA VE LO SUYO: (1)=${v1}. El vending no sirve.`);
    process.exit(1);
  }
  if (!lee2 && !esc3) {
    console.log('🟢 LA CREDENCIAL ESTÁ ACOTADA. Ve lo suyo y NO lo ajeno.');
    console.log(`   (1)=${v1}  (2)=${v2}  (3)=${v3}`);
  } else {
    console.log('🔴 LA CREDENCIAL **NO** AÍSLA: alcanza el prefijo de otro inquilino.');
    console.log('   El vending así reparte a N ejecutores lo que hoy vive en un sitio.');
    console.log('   Hay que acotarla (prefijo/tabla) ANTES de que Spark reparta trabajo.');
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
});
