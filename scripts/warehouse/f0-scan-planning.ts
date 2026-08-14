#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ F·0 · ¿IMPLEMENTA NUESTRO CATÁLOGO EL *SCAN PLANNING* SERVIDOR?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/f0-scan-planning.ts
//
// La pregunta que decide dónde se aplica la política de celda, y por tanto si la
// ontología gobernada es posible sin reimplementar permisos en cada motor.
//
//   · SÍ  → la política se aplica UNA vez, en el catálogo, y todos los motores la
//           heredan (es lo que hace Unity Catalog con ABAC cross-engine).
//   · NO  → hay que aplicarla en el motor, y cada motor nuevo cuesta reimplementarla.
//
// Lo que se mira, en orden de fiabilidad:
//   ① `/v1/config` declara `endpoints[]` desde la spec 1.6 — si el catálogo lo
//      publica, la respuesta es autoritativa y no hay que adivinar.
//   ② una llamada REAL a `POST …/plan` sobre una tabla nuestra. Un 404/501 dice «no
//      implementado»; un 400/200 dice que la ruta EXISTE.
//
// ⚠️ Sólo lee. No crea, no borra, no escribe.
// ═══════════════════════════════════════════════════════════════════

const URI = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
const WAREHOUSE = process.env.LAKEHOUSE_REST_WAREHOUSE ?? '';
const CRED = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
const OAUTH = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
const SCOPE = process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid';
const SEP = '%1F';

async function token(): Promise<string> {
  const [id, secret] = CRED.split(':');
  const r = await fetch(OAUTH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials', client_id: id ?? '', client_secret: secret ?? '', scope: SCOPE,
    }),
  });
  if (!r.ok) throw new Error(`token: ${r.status} ${(await r.text()).slice(0, 160)}`);
  return (await r.json()).access_token as string;
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ F·0 · ¿scan planning en el servidor?\n');
  if (!URI || !CRED) { console.error('⛔ faltan LAKEHOUSE_REST_URI / LAKEHOUSE_CATALOG_CREDENTIAL'); process.exit(3); }
  const t = await token();
  const h = { authorization: `Bearer ${t}`, 'content-type': 'application/json' };

  // ── ① lo que el catálogo DECLARA ────────────────────────────────────────
  const cfg = await fetch(`${URI}/v1/config?warehouse=${encodeURIComponent(WAREHOUSE)}`, { headers: h });
  const cfgJson: any = cfg.ok ? await cfg.json() : null;
  console.log(`  /v1/config → ${cfg.status}`);
  if (!cfgJson) { console.log(`  ⛔ ${(await cfg.text()).slice(0, 160)}`); process.exit(2); }

  const endpoints: string[] = cfgJson.endpoints ?? [];
  console.log(`  endpoints declarados: ${endpoints.length || '(ninguno — el catálogo no publica la lista)'}`);
  const plan = endpoints.filter((e) => /\/plan|plan-tasks|planTableScan/i.test(e));
  if (endpoints.length) {
    console.log(plan.length
      ? `  ⭐ DECLARA scan planning:\n${plan.map((e) => `     · ${e}`).join('\n')}`
      : '  ⛔ NO declara ningún endpoint de plan');
    // La lista entera es la evidencia: sin ella, «no lo declara» es una afirmación
    // que hay que creerse. Con ella, se ve qué SÍ hay y qué versión de la spec cubre.
    console.log('\n  ── lo que SÍ declara ──');
    for (const e of endpoints) console.log(`     ${e}`);
  }

  // ── ② la prueba REAL: ¿existe la ruta? ──────────────────────────────────
  //
  // ⚠️ Se distingue «no implementado» de «mal llamado»: 404/501 → no existe · 400/422
  // → existe y no le gustó el cuerpo · 200 → existe y funciona. Un 404 sobre una tabla
  // que SÍ existe es la señal buena; por eso se prueba contra una tabla real.
  const prefix = cfgJson.overrides?.prefix ?? cfgJson.defaults?.prefix ?? '';
  const base = prefix ? `${URI}/v1/${prefix}` : `${URI}/v1`;
  const ns = (process.env.F0_NS ?? 'main.default').split('.').map(encodeURIComponent).join(SEP);
  const tabla = process.env.F0_TABLA ?? 'diets';

  const existe = await fetch(`${base}/namespaces/${ns}/tables/${tabla}`, { headers: h });
  console.log(`\n  tabla de prueba ${decodeURIComponent(ns).replace(/\x1f/g, '.')}.${tabla} → ${existe.status} ${existe.ok ? '(existe)' : ''}`);

  const r = await fetch(`${base}/namespaces/${ns}/tables/${tabla}/plan`, {
    method: 'POST', headers: h, body: JSON.stringify({ select: ['*'] }),
  });
  const cuerpo = (await r.text()).slice(0, 200);
  console.log(`  POST …/tables/${tabla}/plan → ${r.status}`);
  console.log(`     ${cuerpo.replace(/\s+/g, ' ')}`);

  console.log(`\n${'─'.repeat(72)}`);
  if (plan.length) {
    console.log('  🏁 SÍ · el catálogo declara scan planning ⇒ la política puede aplicarse AHÍ.');
  } else if (r.status === 404 || r.status === 501) {
    console.log('  ⛔ NO · la ruta no existe. La política de celda tendría que aplicarse');
    console.log('     en el MOTOR — con el impuesto por motor que eso trae (§5 del approach).');
  } else {
    console.log(`  ⚠️ INDETERMINADO · ${r.status}. Hay que leerlo a mano, arriba está el cuerpo.`);
  }
  console.log('─'.repeat(72) + '\n');
}

main().catch((e) => { console.error(e); process.exit(2); });

// ⚠️ `export {}` convierte este fichero en MÓDULO. Sin él TypeScript lo trata como un
// script de scope GLOBAL, y sus constantes (`URI`, `CRED`, `SEP`, `WAREHOUSE`…) chocan con
// las de los hermanos de esta carpeta: 20 errores `TS2451`/`TS2393` que no son de ningún
// script en particular sino de compartir espacio de nombres. No cambia lo que hace.
export {};
