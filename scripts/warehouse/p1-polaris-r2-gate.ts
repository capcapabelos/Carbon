#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════════════════
// P1 · ¿HABLA APACHE POLARIS CON CLOUDFLARE R2?
//
// El único argumento vivo contra absorber Polaris como sustrato de catálogo — y el
// único que nunca habíamos medido. Ver `docs/architecture/repaso-paradigma-e2e.md` §4.
//
// **Misma disciplina que la sonda R1 de Gravitino, o no vale** (mapa §8·1·e):
//
//   ① versión FIJADA, nunca `:latest` — a Gravitino le rompió Jackson en 1.3.x;
//   ② contra NUESTRO bucket, con un prefijo aislado (`_probe-polaris/`);
//   ③ ⭐ **se verifica LISTANDO EL BUCKET, no creyéndole al servidor** — el backend
//      en memoria de Gravitino dio «verde» con CERO objetos;
//   ④ con **control negativo**: escribir fuera del prefijo permitido debe FALLAR.
//
// Y una quinta, propia de esta sonda: leer su `endpoints[]` del `/v1/config`, que es
// lo autoritativo (25 en Lakekeeper, 24 en Gravitino, `[]` en nuestra cara).
//
// Requiere el contenedor arriba:
//
//   docker run -d --name polaris-probe -p 18181:8181 \
//     -e POLARIS_BOOTSTRAP_CREDENTIALS=POLARIS,root,s3cr3t \
//     -e polaris.persistence.type=in-memory \
//     -e AWS_ACCESS_KEY_ID=$R2_KEY -e AWS_SECRET_ACCESS_KEY=$R2_SECRET -e AWS_REGION=auto \
//     apache/polaris:1.7.0
//
// SÓLO ESCRIBE dentro de `_probe-polaris/`. Correr:
//   npx tsx scripts/warehouse/p1-polaris-r2-gate.ts [--clean]
// ═══════════════════════════════════════════════════════════════════════════════

import { S3Client, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function env(k: string): string | undefined {
  if (process.env[k]) return process.env[k];
  try {
    const f = readFileSync(join(__dirname, '..', '..', '.env.local'), 'utf-8');
    for (const l of f.split('\n')) {
      const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && m[1] === k) return m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* noop */ }
  return undefined;
}

const P = process.env.POLARIS_URL ?? 'http://localhost:18181';
const BUCKET = 'lakehouse';
const PREFIJO = '_probe-polaris';
const BASE = `s3://${BUCKET}/${PREFIJO}`;
const CATALOGO = 'r2probe';
/** Nombre nuevo en cada corrida: el catálogo es en memoria y `--clean` le borra los
 *  bytes por debajo, así que reutilizar el nombre deja una entrada rancia apuntando
 *  a un fichero que ya no está — el mismo riesgo de los dos pasos que documenta
 *  `docs/piezas/CATALOG-STORE.md` §capa 3. */
const TABLA = `r2_gate_${Math.floor(Date.now() / 1000)}`;
const NS_SEP = '';

const s3 = new S3Client({
  region: 'auto',
  endpoint: env('R2_S3_ENDPOINT')!,
  credentials: {
    accessKeyId: env('R2_PARENT_ACCESS_KEY_ID')!,
    secretAccessKey: env('R2_PARENT_SECRET_ACCESS_KEY')!,
  },
});

let TOK = '';
const api = async (ruta: string, init: RequestInit = {}) => {
  const r = await fetch(`${P}${ruta}`, {
    ...init,
    headers: { Authorization: `Bearer ${TOK}`, 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
  const t = await r.text();
  let b: any = t;
  try { b = JSON.parse(t); } catch { /* texto */ }
  return { status: r.status, body: b, texto: t };
};

async function listar(prefijo: string): Promise<{ n: number; bytes: number; claves: string[] }> {
  const r = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefijo }));
  const c = r.Contents ?? [];
  return { n: c.length, bytes: c.reduce((a, o) => a + (o.Size ?? 0), 0), claves: c.map((o) => o.Key!) };
}

const ok = (s: string) => console.log(`   ✅ ${s}`);
const mal = (s: string) => console.log(`   ❌ ${s}`);

async function main(): Promise<void> {
  let veredicto = true;

  // ── ⓪ identidad ────────────────────────────────────────────────────────────
  TOK = ((await (await fetch(`${P}/api/catalog/v1/oauth/tokens`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials&client_id=root&client_secret=s3cr3t&scope=PRINCIPAL_ROLE:ALL',
  })).json()) as any).access_token;
  if (!TOK) { console.error('sin token: ¿está el contenedor arriba?'); process.exit(1); }

  console.log('═══ P1 · POLARIS 1.7.0 CONTRA NUESTRO R2 ═══\n');

  // ── ① ¿acepta la configuración que R2 exige? ────────────────────────────────
  console.log('① la configuración de almacenamiento');
  await api(`/api/management/v1/catalogs/${CATALOGO}`, { method: 'DELETE' });
  const crear = await api('/api/management/v1/catalogs', {
    method: 'POST',
    body: JSON.stringify({
      catalog: {
        name: CATALOGO,
        type: 'INTERNAL',
        properties: { 'default-base-location': BASE },
        // ⭐ Lo que R2 exige y por lo que se dio Polaris por descartado:
        //    endpoint propio · path-style · region `auto` · y SIN roleArn.
        //
        // ⭐⭐ `stsUnavailable: true` es la pieza, y **lo dice el propio servidor**:
        // sin ella intenta acuñar por STS y muere con `StsException` (medido). Su
        // aviso de arranque es literal: *«For S3-compatible storage without STS,
        // set stsUnavailable: true on the storage config instead»* — o sea que el
        // almacenamiento S3-compatible sin STS es un camino de PRIMERA CLASE, no
        // un apaño.
        storageConfigInfo: {
          storageType: 'S3',
          allowedLocations: [BASE],
          endpoint: env('R2_S3_ENDPOINT'),
          pathStyleAccess: true,
          region: 'auto',
          stsUnavailable: true,
        },
      },
    }),
  });
  if (crear.status === 201 || crear.status === 409) ok(`config aceptada — endpoint propio + path-style + region=auto, sin roleArn, stsUnavailable${crear.status === 409 ? ' (el catálogo ya existía)' : ''}`);
  else { mal(`no acepta la config (${crear.status}): ${crear.texto.slice(0, 200)}`); veredicto = false; }

  // ── ② permisos: el principal necesita un rol con grants sobre el catálogo ───
  await api(`/api/management/v1/catalogs/${CATALOGO}/catalog-roles/catalog_admin/grants`, {
    method: 'PUT',
    body: JSON.stringify({ grant: { type: 'catalog', privilege: 'CATALOG_MANAGE_CONTENT' } }),
  });
  await api(`/api/management/v1/principal-roles/service_admin/catalog-roles/${CATALOGO}`, {
    method: 'PUT',
    body: JSON.stringify({ catalogRole: { name: 'catalog_admin' } }),
  });

  // ── ③ el contrato declarado ────────────────────────────────────────────────
  console.log('\n② el contrato que declara');
  const cfg = await api(`/api/catalog/v1/config?warehouse=${CATALOGO}`);
  const eps: string[] = cfg.body?.endpoints ?? [];
  console.log(`   endpoints declarados: ${eps.length}`);
  const plan = eps.filter((e) => /\/plan|\/preplan|\/tasks/.test(e));
  console.log(`   scan planning: ${plan.length ? plan.join(' · ') : '⛔ NINGUNO'}`);
  console.log(`   credenciales:  ${eps.filter((e) => /credentials/.test(e)).join(' · ') || '⛔ ninguno'}`);
  // ⭐⭐ Lo que no esperábamos: una API de POLÍTICAS dentro del catálogo.
  console.log(`   políticas:     ${eps.filter((e) => /policies/.test(e)).length} endpoints`);
  console.log(`   tablas no-Iceberg: ${eps.filter((e) => /generic-tables/.test(e)).length} endpoints`);

  // ── ④ escribir de verdad ───────────────────────────────────────────────────
  console.log('\n③ la escritura — vía Iceberg REST, como cualquier motor');
  const antes = await listar(`${PREFIJO}/`);
  const ns = await api(`/api/catalog/v1/${CATALOGO}/namespaces`, {
    method: 'POST', body: JSON.stringify({ namespace: ['probe'], properties: {} }),
  });
  console.log(`   createNamespace → ${ns.status}`);

  await api(
    `/api/catalog/v1/${CATALOGO}/namespaces/${encodeURIComponent(['probe'].join(NS_SEP))}/tables/${TABLA}?purgeRequested=true`,
    { method: 'DELETE' },
  );
  const tabla = await api(`/api/catalog/v1/${CATALOGO}/namespaces/${encodeURIComponent(['probe'].join(NS_SEP))}/tables`, {
    method: 'POST',
    body: JSON.stringify({
      name: TABLA,
      schema: {
        type: 'struct', 'schema-id': 0,
        fields: [{ id: 1, name: 'id', required: true, type: 'long' }],
      },
    }),
  });
  console.log(`   createTable     → ${tabla.status}`);
  if (tabla.status >= 400) {
    mal(`el catálogo rechazó crear la tabla: ${tabla.texto.slice(0, 300)}`);
    veredicto = false;
  }

  // ── ③·bis · ¿qué credencial entrega? ───────────────────────────────────────
  // Con `stsUnavailable` no hay subscoping ⇒ la pregunta es si entrega la llave
  // ambiente (sería peor que lo que tenemos) o si se niega.
  const del = await api(
    `/api/catalog/v1/${CATALOGO}/namespaces/${encodeURIComponent(['probe'].join(NS_SEP))}/tables/${TABLA}`,
    { headers: { 'X-Iceberg-Access-Delegation': 'vended-credentials' } },
  );
  console.log(`   loadTable con delegación → ${del.status}${del.status >= 400 ? '  (se NIEGA a vender: ' + String(del.body?.error?.message ?? '').slice(0, 60) + '…)' : '  ⚠️ ENTREGA credencial'}`);


  // ── ⑤ ⭐ EL VEREDICTO: listar el bucket ─────────────────────────────────────
  console.log('\n④ ⭐ el veredicto — LISTANDO EL BUCKET, no creyéndole al servidor');
  const despues = await listar(`${PREFIJO}/`);
  const nuevos = despues.claves.filter((k) => !antes.claves.includes(k));
  console.log(`   objetos antes ${antes.n} · después ${despues.n} · nuevos ${nuevos.length}`);
  for (const k of nuevos.slice(0, 6)) console.log(`     ${k}`);
  const metadatas = nuevos.filter((k) => k.endsWith('.metadata.json'));
  if (metadatas.length > 0) ok(`${metadatas.length} metadata.json ESCRITO en R2 por Polaris`);
  else { mal('CERO metadata.json — declaró la ruta y no escribió (la trampa del backend en memoria)'); veredicto = false; }

  // ── ⑥ control negativo ─────────────────────────────────────────────────────
  console.log('\n⑤ el control negativo — fuera del prefijo permitido');
  const fuera = await api(`/api/catalog/v1/${CATALOGO}/namespaces/${encodeURIComponent(['probe'].join(NS_SEP))}/tables`, {
    method: 'POST',
    body: JSON.stringify({
      name: 'fuera_de_sitio',
      location: `s3://${BUCKET}/warehouse/NO-DEBERIA-EXISTIR`,
      schema: { type: 'struct', 'schema-id': 0, fields: [{ id: 1, name: 'id', required: true, type: 'long' }] },
    }),
  });
  if (fuera.status >= 400) ok(`rechazado (${fuera.status}) — el alcance se aplica`);
  else { mal(`⛔ ACEPTÓ escribir fuera de sus allowedLocations (${fuera.status})`); veredicto = false; }
  const intruso = await listar('warehouse/NO-DEBERIA-EXISTIR');
  if (intruso.n === 0) ok('y no dejó un solo objeto fuera del prefijo');
  else { mal(`⛔ ${intruso.n} objetos fuera del prefijo`); veredicto = false; }

  // ── limpieza opcional ──────────────────────────────────────────────────────
  if (process.argv.includes('--clean') && despues.n) {
    await s3.send(new DeleteObjectsCommand({
      Bucket: BUCKET, Delete: { Objects: despues.claves.map((Key) => ({ Key })) },
    }));
    console.log(`\n🧹 borrados ${despues.n} objetos de sondeo`);
  }

  console.log(`\n═══ ${veredicto ? '🏁 POLARIS HABLA R2' : '⛔ NO CONCLUYENTE / FALLA'} ═══`);
  process.exit(veredicto ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
