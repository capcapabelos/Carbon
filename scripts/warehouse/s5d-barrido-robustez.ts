#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ S·5·② · EL BARRIDO — declarar la robustez en las tablas que YA existen
//
//   CARA_CREDENTIAL="$(kubectl get secret carbon-catalog-oauth-editor -n spark \
//     -o jsonpath='{.data.credential}' | base64 -d)" \
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/s5d-barrido-robustez.ts [--aplicar]
//
// Las tablas NUEVAS ya nacen con sus siete propiedades (`conRobustez` en el `createTable`
// de la cara). Las que existían de antes, no: nacieron heredando el defecto del motor. Esto
// las pone al día.
//
// ── ⚠️ LO QUE ESTE SCRIPT ES, Y LO QUE NO ───────────────────────────────────
// **Es un commit de metadata por tabla, y nada más**: `set-properties` no toca un solo
// fichero de datos, no crea snapshot de datos y no reescribe nada. Aun así **escribe en
// producción**, así que sin `--aplicar` sólo enseña el plan.
//
// ⚠️ Va por la CARA y con `assert-table-uuid`: es el commit que haría el motor, y pasa por
// la misma autorización que todo lo demás. **Sin requisito de snapshot** — no depende del
// estado de los datos, así que no compite con quien esté escribiendo.
//
// ⚠️ Y los namespaces **se le preguntan a Index**, no se descubren: Gravitino no enumera
// hijos, y un censo que intente recorrer el catálogo da 0 sin un solo error.
//
// ── ⭐ Y NO SE FÍA DEL 200 ──────────────────────────────────────────────────
// Cada tabla se **relee** después de escribir. Un 200 dice que se aceptó el commit, no que
// quedara escrito lo que se pidió — y en este catálogo esa diferencia ya costó un
// bloqueante entero.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { ROBUSTEZ_DE_TABLA, robustezPendiente } from '@/lib/governance/table-robustness';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';

const CARA = (process.env.CARA_URI ?? 'https://app.paladio.io/api/iceberg').replace(/\/$/, '');
const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const APLICAR = process.argv.includes('--aplicar');
const NIVEL = '\x1F';
/** De cuántas en cuántas. Bajo a propósito: esto va contra producción. */
const LOTE = 4;

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function tokenDeMotor(): Promise<string> {
  const cred = (process.env.CARA_CREDENTIAL ?? '').trim();
  const uri = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
  const i = cred.indexOf(':');
  if (i < 1 || !uri) {
    throw new Error(
      'falta CARA_CREDENTIAL (client_id:secret del motor). Obtenla con:\n' +
      "  kubectl get secret carbon-catalog-oauth-editor -n spark -o jsonpath='{.data.credential}' | base64 -d",
    );
  }
  const r = await fetch(uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cred.slice(0, i),
      client_secret: cred.slice(i + 1),
      scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
    }),
  });
  if (!r.ok) throw new Error(`el emisor rechazó la credencial del motor: ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

type Estado = 'al-dia' | 'aplicada' | 'pendiente' | 'no-existe' | 'error';
interface Resultado { tabla: string; estado: Estado; detalle: string }

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const tok = await tokenDeMotor();
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());

  const { rows } = await c.query(
    `select id, name, iceberg_namespace as ns from datasets
     where workspace_id = $1 and iceberg_namespace is not null order by name`, [WS]);
  await c.end();

  console.log(`\n⭐⭐ S·5·② · barrido de robustez · ${rows.length} tabla(s)`);
  console.log(`   modo: ${APLICAR ? '⚠️  APLICAR (escribe en producción)' : 'sólo mirar'}\n`);

  const salida: Resultado[] = [];

  for (let i = 0; i < rows.length; i += LOTE) {
    await Promise.all(rows.slice(i, i + LOTE).map(async (d: any) => {
      const fisico = `ds_${String(d.id).replace(/-/g, '').toLowerCase()}`;
      const ns = encodeURIComponent(String(d.ns).split('.').join(NIVEL));
      const url = `${CARA}/v1/${cat}/namespaces/${ns}/tables/${fisico}`;
      try {
        const r = await fetch(url, { headers: H });
        if (!r.ok) {
          // ⚠️ Un 404 aquí NO es un fallo del barrido: es una fila de Index cuya tabla no
          // está en el catálogo (las huérfanas conocidas). Se cuenta aparte para no
          // enterrarlo entre errores de verdad.
          salida.push({ tabla: d.name, estado: r.status === 404 ? 'no-existe' : 'error', detalle: `HTTP ${r.status}` });
          return;
        }
        const texto = await r.text();
        // Sólo se leen PROPIEDADES (cadenas) y el uuid: los enteros de 64 bits de este
        // documento no se tocan ni se reemiten, así que `JSON.parse` no puede mutilarlos.
        const meta = JSON.parse(texto)?.metadata ?? {};
        const props = (meta.properties ?? {}) as Record<string, string>;
        const uuid = meta['table-uuid'];
        const faltan = robustezPendiente(props);
        if (Object.keys(faltan).length === 0) {
          salida.push({ tabla: d.name, estado: 'al-dia', detalle: 'ya las declara' });
          return;
        }
        if (!APLICAR) {
          salida.push({ tabla: d.name, estado: 'pendiente', detalle: `${Object.keys(faltan).length} por declarar` });
          return;
        }

        const w = await fetch(url, {
          method: 'POST',
          headers: H,
          body: JSON.stringify({
            requirements: [{ type: 'assert-table-uuid', uuid }],
            updates: [{ action: 'set-properties', updates: { ...ROBUSTEZ_DE_TABLA } }],
          }),
        });
        if (!w.ok) {
          salida.push({ tabla: d.name, estado: 'error', detalle: `al escribir: HTTP ${w.status}` });
          return;
        }
        // ⭐ Se comprueba releyendo. Un 200 dice que se aceptó, no que quedara escrito.
        const props2 = (JSON.parse(await (await fetch(url, { headers: H })).text())?.metadata?.properties ?? {}) as Record<string, string>;
        const resto = robustezPendiente(props2);
        salida.push(Object.keys(resto).length === 0
          ? { tabla: d.name, estado: 'aplicada', detalle: '7/7 declaradas y comprobadas' }
          : { tabla: d.name, estado: 'error', detalle: `quedaron sin escribir: ${Object.keys(resto).join(', ')}` });
      } catch (e) {
        salida.push({ tabla: d.name, estado: 'error', detalle: (e as Error).message.slice(0, 80) });
      }
    }));
    process.stdout.write(`\r   … ${Math.min(i + LOTE, rows.length)}/${rows.length}`);
  }
  console.log('\n');

  const n = (e: Estado) => salida.filter((s) => s.estado === e).length;
  for (const s of salida.filter((s) => s.estado === 'error')) console.log(`   ⛔ ${s.tabla} · ${s.detalle}`);
  console.log('── RESUMEN');
  console.log(`   ✅ aplicadas ahora:    ${n('aplicada')}`);
  console.log(`   ✅ ya estaban al día:  ${n('al-dia')}`);
  console.log(`   · pendientes:          ${n('pendiente')}`);
  console.log(`   ⚠️ en Index y NO en el catálogo: ${n('no-existe')}   (huérfanas — otro frente)`);
  console.log(`   ⛔ errores:            ${n('error')}`);
  console.log(APLICAR
    ? `\n${n('error') === 0 ? '⭐ Barrido completo. ' : '⚠️ Con errores. '}Las tablas nuevas ya nacen con ellas; esto pone al día las viejas.\n`
    : `\n${n('pendiente')} tabla(s) por declarar. Para aplicarlo:  … s5d-barrido-robustez.ts --aplicar\n`);
  process.exit(n('error') === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
