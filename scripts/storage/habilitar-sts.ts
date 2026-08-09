#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/habilitar-sts.ts
//
// ⭐ Enciende el **vending por STS** en los warehouses de Lakekeeper.
// Sustrato: docs/architecture/sustrato-02.md §6
//
// ── POR QUÉ ES BLOQUEANTE PARA SPARK ───────────────────────────────
// Medido el 2026-08-08: los 9 warehouses tienen `sts-enabled=false` **y**
// `remote-signing-enabled=false`, así que Lakekeeper **no entrega credenciales**
// (un `loadTable` con vending devuelve región y endpoint, sin `access-key-id`).
// Cada cliente trae su llave estática.
//
// Con un Trino eso era tolerable —un proceso, una llave—. **Con N ejecutores de
// Spark es insostenible**, y repartir la llave estática a los ejecutores es justo
// lo que el perímetro de storage existía para impedir.
//
// ── POR QUÉ NO SE USA REMOTE SIGNING ───────────────────────────────
// Es la otra opción de Lakekeeper y **para cómputo distribuido es la mala**: pone
// al catálogo a firmar **cada** petición S3. Con N ejecutores leyendo miles de
// objetos, el catálogo pasa a ser el cuello de botella de todo el plano de datos.
// STS acuña una vez por escaneo y el ejecutor va solo.
//
// ── LO QUE R2 IMPONE, Y NO ES ELECCIÓN NUESTRA ─────────────────────
// ⚠️ El acuñador tiene que ser un token **`Admin Read & Write`**: el endpoint
// `/accounts/{id}/r2/temp-access-credentials` no acepta otros. El mínimo
// privilegio **no aplica al acuñador** — aplica a lo acuñado, que es el objetivo
// entero del vending (credencial por tabla, por operación, y con caducidad).
//
// ⚠️ Y el acotado y la caducidad viajan en el **`sessionToken`**, no en un
// access-key nuevo: en R2 la credencial temporal reusa el id de la parent.
//
// ── LA REGIÓN: SE MIRA, NO SE TOCA ─────────────────────────────────
// La documentación sugiere una *Data Location Hint* (`weur`) como `region`.
// **Nosotros la pusimos en `auto` el 2026-08-08 para arreglar la firma SigV4**, y
// eso costó media sesión de diagnóstico (`sustrato-01.md` §8). Este script **no
// la cambia**: enciende STS sobre el perfil que ya funciona, y si hiciera falta
// tocarla sería un cambio propio, medido y con su gate.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/habilitar-sts.ts --dry-run
//   npx dotenv -e .env.local -- npx tsx scripts/storage/habilitar-sts.ts --solo lakehouse
//   npx dotenv -e .env.local -- npx tsx scripts/storage/habilitar-sts.ts        # todos
// ═══════════════════════════════════════════════════════════════════

import { upstreamToken } from '../../lib/governance/catalog-upstream';

const TTL_SEGUNDOS = 900; // 15 min — el rango que la industria usa con PII

interface Warehouse {
  id: string;
  name: string;
}

async function main() {
  const seco = process.argv.includes('--dry-run');
  const iSolo = process.argv.indexOf('--solo');
  const solo = iSolo >= 0 ? process.argv[iSolo + 1] : null;

  const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '').replace(/\/catalog$/, '');
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  const ak = process.env.R2_PARENT_ACCESS_KEY_ID;
  const sk = process.env.R2_PARENT_SECRET_ACCESS_KEY;

  if (!base) throw new Error('falta LAKEHOUSE_REST_URI');
  for (const [k, v] of Object.entries({ CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: apiToken, R2_PARENT_ACCESS_KEY_ID: ak, R2_PARENT_SECRET_ACCESS_KEY: sk })) {
    if (!v) throw new Error(`falta ${k} — corre antes scripts/storage/sts-preflight.ts`);
  }

  const H = { authorization: `Bearer ${await upstreamToken()}`, 'content-type': 'application/json' };
  const { warehouses } = (await (await fetch(`${base}/management/v1/warehouse`, { headers: H })).json()) as {
    warehouses: Warehouse[];
  };
  const objetivo = solo ? warehouses.filter((w) => w.name === solo) : warehouses;
  if (!objetivo.length) throw new Error(`no hay warehouse que case con ${JSON.stringify(solo)}`);

  console.log(`═══ STS en ${objetivo.length}/${warehouses.length} warehouses ═══\n`);

  let ok = 0;
  let fallos = 0;
  for (const w of objetivo) {
    const d = (await (await fetch(`${base}/management/v1/warehouse/${w.id}`, { headers: H })).json()) as any;
    const perfil = d['storage-profile'] ?? {};
    const yaEsta = perfil['sts-enabled'] === true;

    console.log(`▸ ${w.name}`);
    console.log(`    región=${JSON.stringify(perfil.region)}  key-prefix=${perfil['key-prefix']}`);
    console.log(`    sts-enabled: ${perfil['sts-enabled']} → true${yaEsta ? '  (ya estaba)' : ''}`);

    if (seco || yaEsta) {
      if (yaEsta) ok++;
      continue;
    }

    const res = await fetch(`${base}/management/v1/warehouse/${w.id}/storage`, {
      method: 'POST',
      headers: H,
      body: JSON.stringify({
        // El perfil se manda ENTERO tal cual vino, tocando sólo lo de STS. NO se
        // reconstruye: reconstruirlo podría mover el `key-prefix`, que es
        // literalmente dónde viven los bytes.
        'storage-profile': {
          ...perfil,
          'sts-enabled': true,
          'sts-token-validity-seconds': TTL_SEGUNDOS,
        },
        'storage-credential': {
          type: 's3',
          'credential-type': 'cloudflare-r2',
          'account-id': account,
          'access-key-id': ak,
          'secret-access-key': sk,
          token: apiToken,
        },
      }),
    });
    const cuerpo = (await res.text()).replace(/\s+/g, ' ').slice(0, 300);

    if (res.ok) {
      // Lakekeeper VALIDA escribiendo dentro del prefijo, así que un 2xx aquí no
      // es «el JSON estaba bien»: es «la credencial funciona».
      console.log(`    ✅ ${res.status}`);
      ok++;
    } else {
      console.log(`    ❌ ${res.status} — ${cuerpo}`);
      fallos++;
    }
  }

  console.log(`\n${seco ? '--dry-run: no se tocó nada.' : `resultado: ${ok} ok · ${fallos} fallos`}`);
  if (fallos) process.exit(1);
}

main().catch((e) => {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
});
