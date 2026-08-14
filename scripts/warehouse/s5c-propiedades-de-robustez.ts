#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ S·5·② · LAS PROPIEDADES DE ROBUSTEZ — declararlas en la TABLA, no en el motor
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/s5c-propiedades-de-robustez.ts [--aplicar]
//
// ── LO QUE S·5·① DEJÓ LOCALIZADO ────────────────────────────────────────────
// El reintento OCC **existe y funciona**, heredado del cliente Iceberg. Pero tiene un techo
// medido: con 4 escritores concurrentes aguanta (9 conflictos, 4/4 acaban); con 8 se agota
// y **un error llega al usuario** (18 conflictos, 7/8). El motivo es un número:
// `commit.retry.num-retries`, que Iceberg pone en **4** por defecto.
//
// ⇒ No falta un bucle. Falta **decir cuánto tiene que aguantar el bucle que ya hay**.
//
// ── POR QUÉ EN LA TABLA Y NO EN EL MOTOR ────────────────────────────────────
// ⭐ Es la misma tesis que ordenó S·3: **lo que vive en el catálogo lo hereda cualquier
// motor; lo que vive en la configuración de un motor hay que volver a pagarlo en el
// siguiente.** Estas propiedades son de la TABLA en el estándar Iceberg, así que
// declararlas ahí las hace valer para Spark hoy y para el motor del cliente mañana, sin
// que nadie configure nada.
//
// ── Y EL AISLAMIENTO (§4·3) ─────────────────────────────────────────────────
// El doc se queja, con razón, de que **no elegimos ninguno: heredamos el defecto sin
// saberlo**. Este script lo MIDE y lo declara **al valor que ya rige** (`serializable`),
// que es el estricto. Declarar lo que ya pasa no cambia el comportamiento — lo convierte en
// una decisión consciente y visible, que era justo lo que faltaba.
//
// ⚠️ **Relajarlo a `snapshot` es otra decisión, y no se toma aquí**: reduce conflictos y
// debilita la garantía. Cuando se tome, se cambia este mapa y se vuelve a medir.
//
// ⚠️ Sin `--aplicar` sólo LEE (muestra el diff). Con `--aplicar` escribe las propiedades
// por la CARA, que es como lo haría el motor.
// ═══════════════════════════════════════════════════════════════════

import { ROBUSTEZ_DE_TABLA } from '@/lib/governance/table-robustness';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const CARA = (process.env.CARA_URI ?? 'https://app.paladio.io/api/iceberg').replace(/\/$/, '');
const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const TABLA = process.env.S5_TABLA ?? 'p0_part_clientes';
const APLICAR = process.argv.includes('--aplicar');
const NIVEL = '\x1F';

// ⚠️ El mapa NO se define aquí: vive en `lib/governance/table-robustness.ts`, que es lo
// que además aplica la cara al CREAR la tabla. Dos copias de esta lista serían dos
// verdades sobre lo mismo, y el día que divergieran ganaría la equivocada — el barrido
// diría «todo declarado» sobre tablas que nacen con otra cosa.
const PORQUE: Record<string, string> = {
  'commit.retry.num-retries': 'medido: 4 (el defecto) se agota con 8 escritores',
  'commit.retry.min-wait-ms': 'espera inicial del backoff',
  'commit.retry.max-wait-ms': 'techo por intento: no encolar minutos',
  'commit.retry.total-timeout-ms': 'el tope real de la insistencia',
  'write.merge.isolation-level': '§4·3: el defecto, ahora DECLARADO',
  'write.update.isolation-level': '§4·3: el defecto, ahora DECLARADO',
  'write.delete.isolation-level': '§4·3: el defecto, ahora DECLARADO',
};
const PROPIEDADES: Record<string, { valor: string; porque: string }> = Object.fromEntries(
  Object.entries(ROBUSTEZ_DE_TABLA).map(([k, v]) => [k, { valor: v, porque: PORQUE[k] ?? '' }]),
);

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

function extraerCadena(texto: string, clave: string): string | null {
  return new RegExp(`"${clave}"\\s*:\\s*"([^"]+)"`).exec(texto)?.[1] ?? null;
}

async function main(): Promise<void> {
  const tok = await tokenDeMotor();
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());

  const { data } = await supabaseAdmin
    .from('datasets').select('id, iceberg_namespace')
    .eq('workspace_id', WS).eq('name', TABLA).maybeSingle();
  if (!data?.id) { console.log(`\n⛔ ${TABLA} no está en Index\n`); process.exit(1); }
  const fisico = `ds_${String(data.id).replace(/-/g, '').toLowerCase()}`;
  const ns = encodeURIComponent(String(data.iceberg_namespace).split('.').join(NIVEL));
  const url = `${CARA}/v1/${cat}/namespaces/${ns}/tables/${fisico}`;

  console.log(`\n⭐⭐⭐ S·5·② · las propiedades de robustez de \`${TABLA}\`\n`);

  const texto = await (await fetch(url, { headers: H })).text();
  const uuid = extraerCadena(texto, 'table-uuid');
  // ⚠️ Aquí sí vale `JSON.parse`: sólo se leen las PROPIEDADES, que son cadenas. Los
  // enteros de 64 bits de este documento (los `snapshot-id`) no se tocan ni se reemiten.
  const props = (JSON.parse(texto)?.metadata?.properties ?? {}) as Record<string, string>;

  console.log('── lo que la tabla declara HOY');
  let pendientes = 0;
  for (const [k, { valor, porque }] of Object.entries(PROPIEDADES)) {
    const actual = props[k];
    const ok = actual === valor;
    if (!ok) pendientes++;
    console.log(`   ${ok ? '✅' : '·'} ${k}`);
    console.log(`        ${actual === undefined ? '(sin declarar ⇒ hereda el defecto del motor)' : actual} → ${valor}`);
    console.log(`        ${porque}`);
  }

  if (pendientes === 0) {
    console.log('\n⭐ Todo declarado. Nada que aplicar.\n');
    return;
  }
  if (!APLICAR) {
    console.log(`\n${pendientes} propiedad(es) por declarar. Para aplicarlas:`);
    console.log('   … s5c-propiedades-de-robustez.ts --aplicar\n');
    return;
  }

  // ⚠️ Se escribe por la CARA y con `assert-table-uuid`: es el commit que haría el motor,
  // y así el cambio pasa por la misma autorización que todo lo demás. Sin requisito de
  // snapshot: no depende del estado de los datos, así que no compite con nadie.
  const updates = Object.fromEntries(Object.entries(PROPIEDADES).map(([k, v]) => [k, v.valor]));
  const cuerpo = JSON.stringify({
    requirements: [{ type: 'assert-table-uuid', uuid }],
    updates: [{ action: 'set-properties', updates }],
  });
  const r = await fetch(url, { method: 'POST', headers: H, body: cuerpo });
  console.log(`\n── aplicando por la cara: HTTP ${r.status}`);
  if (!r.ok) {
    console.log(`   ⛔ ${(await r.text()).replace(/\s+/g, ' ').slice(0, 200)}`);
    process.exit(1);
  }

  // Se comprueba releyendo, no por el código de estado: un 200 dice que se aceptó, no
  // que quedara escrito lo que se pidió.
  const props2 = (JSON.parse(await (await fetch(url, { headers: H })).text())?.metadata?.properties ?? {}) as Record<string, string>;
  const mal = Object.entries(PROPIEDADES).filter(([k, v]) => props2[k] !== v.valor);
  console.log(mal.length === 0
    ? '\n⭐⭐ DECLARADO. Cualquier motor que abra esta tabla hereda su robustez —\n   no hay que configurar Spark, ni el motor del cliente de mañana.\n'
    : `\n⛔ quedaron sin escribir: ${mal.map(([k]) => k).join(', ')}\n`);
  process.exit(mal.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
