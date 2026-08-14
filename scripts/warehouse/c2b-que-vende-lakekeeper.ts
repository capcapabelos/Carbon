// scripts/warehouse/c2b-que-vende-lakekeeper.ts
//
// ⭐⭐⭐ C·2·b · ¿QUÉ VENDE LAKEKEEPER, EXACTAMENTE?
//
// La pregunta lleva abierta desde el 08-12 (`index-gobernanza-mapa.md` §8·7·①): el mapa
// y el sustrato afirman *«hoy vendamos credencial STS (900 s)»* **sin comando detrás**.
// `tenant-warehouse.ts:125-126` pone `sts-enabled: false`… pero esa ruta sólo corre
// para warehouses DEDICADOS, y **el compartido —el que de verdad sirve— se configuró
// fuera de ese código**.
//
// C·2 la asciende de curiosidad a BLOQUEANTE: el IRC de Gravitino sólo puede vender
// contra R2 con `s3-secret-key` (la llave LARGA), porque **R2 no habla STS**. Entonces:
//
//   Lakekeeper hoy entrega la llave larga  ⇒ el cutover es EQUIVALENTE. Sin cambio.
//   Lakekeeper hoy vende STS               ⇒ el cutover es una REGRESIÓN de seguridad.
//
// ── ⚠️ CÓMO ESTÁ ESCRITA ESTA SONDA, Y POR QUÉ IMPORTA ───────────────────────
// La respuesta CONTIENE credenciales. Esta sonda imprime **las CLAVES presentes y la
// forma del valor (longitud, prefijo de 4 caracteres, si caduca)** — **NUNCA el valor**.
// Ya se filtró una credencial en esta plataforma por volcar un fichero de configuración
// entero: una sonda que mira secretos tiene que estar diseñada para no enseñarlos.
//
// ⚠️ Sólo lee. No crea, no borra, no escribe.
//
// Correr: npx dotenv -e .env.local -- npx tsx scripts/warehouse/c2b-que-vende-lakekeeper.ts

const URI = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
const WAREHOUSE = process.env.LAKEHOUSE_REST_WAREHOUSE ?? '';
const CRED = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
const OAUTH = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
const SCOPE = process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid';
const SEP = '%1F';

/** Describe un valor sin revelarlo. */
function forma(v: unknown): string {
  if (typeof v !== 'string') return JSON.stringify(v);
  if (v.length <= 8) return `«${v}»`; // valores cortos: son banderas o regiones, no secretos
  return `[${v.length} chars · empieza «${v.slice(0, 4)}…»]`;
}

/** Las claves que delatan una credencial TEMPORAL frente a una permanente. */
const MARCAS_STS = ['s3.session-token', 'session-token', 'expiration-time', 'expires-at-ms', 'expiration'];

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
  console.log('\n⭐⭐⭐ C·2·b · ¿qué vende Lakekeeper?\n');
  if (!URI || !CRED) { console.error('⛔ faltan LAKEHOUSE_REST_URI / LAKEHOUSE_CATALOG_CREDENTIAL'); process.exit(3); }
  const t = await token();
  const h: Record<string, string> = { authorization: `Bearer ${t}`, 'content-type': 'application/json' };

  const cfg = await fetch(`${URI}/v1/config?warehouse=${encodeURIComponent(WAREHOUSE)}`, { headers: h });
  const cfgJson: any = cfg.ok ? await cfg.json() : null;
  if (!cfgJson) { console.error(`⛔ /v1/config → ${cfg.status}`); process.exit(2); }
  const prefix = cfgJson.overrides?.prefix ?? cfgJson.defaults?.prefix ?? '';
  const base = prefix ? `${URI}/v1/${prefix}` : `${URI}/v1`;
  console.log(`  warehouse ... ${WAREHOUSE}`);
  console.log(`  prefix ...... ${prefix || '(ninguno)'}`);

  // ⭐ Lo que el propio /config ya declara sobre el almacenamiento. Si aquí vinieran
  //   claves de S3, el catálogo estaría entregando credenciales SIN que nadie las pida.
  const dflt = cfgJson.defaults ?? {};
  const claves = Object.keys(dflt);
  console.log(`\n  ── /v1/config · defaults (${claves.length} claves) ──`);
  for (const k of claves) console.log(`     ${k} = ${forma(dflt[k])}`);
  const sueltasEnConfig = claves.filter((k) => /access-key|secret|token/i.test(k));
  console.log(sueltasEnConfig.length
    ? `  ⛔⛔ el /config ya entrega credenciales: ${sueltasEnConfig.join(', ')}`
    : '  ✅ el /config NO entrega credenciales');

  // ── Una tabla real del warehouse, para pedirle su credencial ──────────────
  const nsRes = await fetch(`${base}/namespaces`, { headers: h });
  const nss: string[][] = nsRes.ok ? ((await nsRes.json()).namespaces ?? []) : [];
  let elegido: { ns: string; tabla: string } | null = null;
  for (const ns of nss.slice(0, 12)) {
    const nsStr = ns.join('.');
    const tRes = await fetch(`${base}/namespaces/${ns.join(SEP)}/tables`, { headers: h });
    if (!tRes.ok) continue;
    const ids = (await tRes.json()).identifiers ?? [];
    if (ids.length) { elegido = { ns: nsStr, tabla: ids[0].name }; break; }
  }
  if (!elegido) { console.error('\n⛔ ninguna tabla en este warehouse: no hay caso que medir (regla 54)'); process.exit(2); }
  console.log(`\n  tabla de prueba .. ${elegido.ns}.${elegido.tabla}`);
  const nsPath = elegido.ns.split('.').join(SEP);

  // ── ① loadTable CON delegación — el camino que usa Spark HOY ──────────────
  const load = await fetch(`${base}/namespaces/${nsPath}/tables/${encodeURIComponent(elegido.tabla)}`, {
    headers: { ...h, 'x-iceberg-access-delegation': 'vended-credentials' },
  });
  console.log(`\n  ── ① loadTable con X-Iceberg-Access-Delegation → ${load.status} ──`);
  if (load.ok) {
    const j: any = await load.json();
    const cfgT: Record<string, unknown> = j.config ?? {};
    const kk = Object.keys(cfgT);
    console.log(`     config[] devuelto: ${kk.length} claves`);
    for (const k of kk) console.log(`       ${k} = ${forma(cfgT[k])}`);
    const temporales = kk.filter((k) => MARCAS_STS.some((m) => k.toLowerCase().includes(m)));
    const permanentes = kk.filter((k) => /access-key-id|secret-access-key/i.test(k));
    console.log(`     ⇒ marcas de credencial TEMPORAL: ${temporales.length ? temporales.join(', ') : 'NINGUNA'}`);
    console.log(`     ⇒ claves de llave PERMANENTE:    ${permanentes.length ? permanentes.join(', ') : 'ninguna'}`);
    // `storage-credentials` es la forma nueva de la spec (1.7+): lista con `config`.
    const sc = j['storage-credentials'];
    if (Array.isArray(sc) && sc.length) {
      console.log(`     ⭐ storage-credentials: ${sc.length} entrada(s)`);
      for (const c of sc) {
        const ck = Object.keys(c.config ?? {});
        console.log(`       prefix=${forma(c.prefix)} · claves: ${ck.join(', ')}`);
      }
    }
  } else {
    console.log(`     ⛔ ${(await load.text()).slice(0, 200)}`);
  }

  // ── ② el endpoint dedicado, si lo declara ─────────────────────────────────
  const declara = (cfgJson.endpoints ?? []).some((e: string) => /credentials/.test(e));
  console.log(`\n  ── ② GET …/tables/{t}/credentials (declarado: ${declara ? 'sí' : 'no'}) ──`);
  const cr = await fetch(`${base}/namespaces/${nsPath}/tables/${encodeURIComponent(elegido.tabla)}/credentials`, { headers: h });
  console.log(`     → ${cr.status}`);
  if (cr.ok) {
    const j: any = await cr.json();
    const sc = j['storage-credentials'] ?? [];
    for (const c of sc) {
      const ck = Object.keys(c.config ?? {});
      const temporales = ck.filter((k) => MARCAS_STS.some((m) => k.toLowerCase().includes(m)));
      console.log(`     prefix=${forma(c.prefix)}`);
      for (const k of ck) console.log(`       ${k} = ${forma(c.config[k])}`);
      console.log(`     ⇒ ${temporales.length ? `⭐ TEMPORAL (${temporales.join(', ')})` : '⚠️ SIN marcas de temporalidad'}`);
      // ⭐ La VENTANA, calculada — no el valor. El mapa afirmaba «900 s» sin comando
      //   detrás; esto lo mide sin revelar el timestamp.
      for (const k of ['expiration-time', 's3.session-token-expires-at-ms']) {
        const raw = Number(c.config?.[k]);
        if (Number.isFinite(raw) && raw > 0) {
          const seg = Math.round((raw - Date.now()) / 1000);
          console.log(`     ⏱️ ${k}: caduca en ${seg} s (~${Math.round(seg / 60)} min)`);
        }
      }
    }
  }

  console.log(`\n${'─'.repeat(72)}`);
  console.log('  El veredicto se lee así:');
  console.log('    · hay `session-token` o `expiration` ⇒ STS ⇒ el cutover a `s3-secret-key`');
  console.log('      sería una REGRESIÓN de seguridad, y hay que resolverlo antes.');
  console.log('    · sólo `access-key-id` + `secret-access-key` ⇒ ya se entrega la llave');
  console.log('      LARGA ⇒ el IRC es EQUIVALENTE y el cutover no cambia nada.');
  console.log(`${'─'.repeat(72)}\n`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });

// ⚠️ `export {}` convierte este fichero en MÓDULO. Sin él TypeScript lo trata como un
// script de scope GLOBAL, y sus constantes (`URI`, `CRED`, `SEP`, `WAREHOUSE`…) chocan con
// las de los hermanos de esta carpeta: 20 errores `TS2451`/`TS2393` que no son de ningún
// script en particular sino de compartir espacio de nombres. No cambia lo que hace.
export {};
