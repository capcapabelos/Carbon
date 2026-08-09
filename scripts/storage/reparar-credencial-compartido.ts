#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/reparar-credencial-compartido.ts
//
// ⭐ Repone la `storage-credential` del warehouse COMPARTIDO en Lakekeeper.
// Sustrato: docs/architecture/sustrato-01.md §8 (medido 2026-08-08)
//
// ── QUÉ ARREGLA ────────────────────────────────────────────────────
// El warehouse compartido **no acepta escrituras**, y lo dijo el propio
// Lakekeeper al validar con la credencial que tiene puesta:
//
//   POST /management/v1/warehouse/{id}/storage-credential → 400
//     IO error at `s3://lakehouse/warehouse/…/metadata/test`:
//     S3 write failed: Authorization
//
// La avería llevaba desde el 4-5 de agosto **tapada**: desde el 6 toda escritura
// iba al warehouse del inquilino, así que nadie podía notarlo.
//
// ── LA CREDENCIAL NO SE PASA POR ARGUMENTO, SE LEE DEL ENTORNO ─────
// A propósito: un secreto en `argv` acaba en el historial del shell y en la
// lista de procesos de la máquina. Aquí sale de `LAKEHOUSE_S3_*`, y este script
// **nunca la imprime** — sólo su sha256 truncado, para poder afirmar CUÁL se
// puso sin exponerla.
//
// ⚠️ Lakekeeper VALIDA escribiendo un objeto dentro del prefijo. Si la llave no
// puede escribir, este script falla aquí y no deja el warehouse a medias: es la
// misma validación que hace al crear uno nuevo.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/reparar-credencial-compartido.ts
//   … --dry-run   para ver qué haría sin tocar nada
// ═══════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import { upstreamToken } from '../../lib/governance/catalog-upstream';

const huella = (v: string) => createHash('sha256').update(v).digest('hex').slice(0, 12);

const CONOCIDAS: Record<string, string> = {
  'la muerta (401 en todo)': 'ea31bcef21af',
  'la de SÓLO LECTURA': 'd97265cc3afd',
  'la del writer en Railway': '6a4b837f0130',
  'R2_PARENT (admin all buckets)': 'cadc7459021a',
};

async function main() {
  const seco = process.argv.includes('--dry-run');
  const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '').replace(/\/catalog$/, '');
  const warehouse = process.env.LAKEHOUSE_REST_WAREHOUSE ?? 'lakehouse';
  const ak = process.env.LAKEHOUSE_S3_ACCESS_KEY_ID;
  const sk = process.env.LAKEHOUSE_S3_SECRET_ACCESS_KEY;

  if (!base) throw new Error('falta LAKEHOUSE_REST_URI');
  if (!ak || !sk) {
    throw new Error(
      'faltan LAKEHOUSE_S3_ACCESS_KEY_ID / _SECRET_ACCESS_KEY. Son las que se van a ' +
        'INCRUSTAR en el warehouse, así que tienen que poder ESCRIBIR en su prefijo.',
    );
  }

  const h = huella(ak);
  const cual = Object.entries(CONOCIDAS).find(([, v]) => v === h)?.[0];
  console.log(`credencial a incrustar: sha256[:12] = ${h}`);
  if (cual) {
    console.log(`   ⚠️ es «${cual}»`);
    if (/SÓLO LECTURA|muerta/.test(cual)) {
      throw new Error(`«${cual}» no puede escribir — abortado antes de tocar Lakekeeper`);
    }
    if (/admin all buckets/.test(cual)) {
      console.log('   ⚠️ ADMIN sobre TODOS los buckets: más privilegio del necesario.');
      console.log('      Sirve para desbloquear; sustitúyela por una acotada a `lakehouse`.');
    }
  } else {
    console.log('   (no es ninguna de las conocidas — presumiblemente la nueva)');
  }

  const H = { authorization: `Bearer ${await upstreamToken()}`, 'content-type': 'application/json' };

  // El id del warehouse se PREGUNTA, no se copia: es suyo y puede cambiar.
  const wr = await fetch(`${base}/management/v1/warehouse`, { headers: H });
  if (!wr.ok) throw new Error(`no se pudo listar warehouses: ${wr.status}`);
  const { warehouses } = (await wr.json()) as { warehouses: { id: string; name: string }[] };
  const wh = warehouses.find((w) => w.name === warehouse);
  if (!wh) throw new Error(`no existe el warehouse «${warehouse}»`);
  console.log(`\nwarehouse destino: ${wh.name}  id=${wh.id}`);

  // ── ⭐ LA REGIÓN, QUE ES LO QUE DE VERDAD ESTABA ROTO ─────────────
  //
  // Medido 2026-08-08: el perfil del compartido tenía `region: "us-east-1"` y el
  // del inquilino —que SÍ acepta escrituras— `region: "auto"`.
  //
  // **La firma SigV4 incluye la región.** Con la que no es, R2 responde
  // `S3 write failed: Authorization`, que se lee como un problema de PERMISOS y
  // no lo es. Por eso reponer la credencial sola no arreglaba nada: la llave
  // nueva escribía perfectamente desde un cliente con `region=auto` y fallaba
  // desde Lakekeeper con `us-east-1`.
  //
  // ⚠️ De aquí sale el default peligroso de `storageProfileFor`:
  // `env.LAKEHOUSE_S3_REGION ?? 'us-east-1'`. Sobre R2 ese respaldo no es un
  // valor por defecto: es una firma inválida esperando a que alguien no ponga
  // la variable.
  const perfilRes = await fetch(`${base}/management/v1/warehouse/${wh.id}`, { headers: H });
  const perfil = ((await perfilRes.json()) as any)['storage-profile'] ?? {};
  const regionActual = perfil.region;
  const regionBuena = process.env.LAKEHOUSE_S3_REGION ?? 'auto';
  console.log(`región del perfil: ${JSON.stringify(regionActual)}  →  ${JSON.stringify(regionBuena)}`);

  if (seco) {
    console.log('\n--dry-run: no se toca nada.');
    return;
  }

  const credencial = {
    type: 's3',
    'credential-type': 'access-key',
    'access-key-id': ak,
    'secret-access-key': sk,
  };

  // Se manda el perfil ENTERO tal cual vino, con la región corregida y nada más.
  // Reconstruirlo desde `storageProfileFor()` reintroduciría el mismo default y,
  // peor, podría mover el `key-prefix` — que es literalmente dónde viven los bytes.
  const res = await fetch(`${base}/management/v1/warehouse/${wh.id}/storage`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({
      'storage-profile': { ...perfil, region: regionBuena },
      'storage-credential': credencial,
    }),
  });
  const cuerpo = (await res.text()).replace(/\s+/g, ' ').slice(0, 400);

  if (!res.ok) {
    // El 400 de aquí es la VALIDACIÓN de escritura, no el formato.
    console.log(`\n❌ ${res.status} — ${cuerpo}`);
    throw new Error(
      'Lakekeeper rechazó el perfil. `S3 write failed: Authorization` con la región ' +
        'ya corregida apuntaría a la credencial; con la región mala, a la región.',
    );
  }

  console.log(`\n✅ perfil y credencial repuestos (${res.status})`);
  console.log('   Lakekeeper valida ESCRIBIENDO, así que un 2xx aquí significa que la');
  console.log('   escritura al warehouse compartido vuelve a funcionar de verdad.');
}

main().catch((e) => {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
});
