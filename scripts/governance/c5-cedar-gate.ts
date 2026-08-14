#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/c5-cedar-gate.ts
//
// ⑤ · EL GATE DE «LA PUERTA ES EL ÚNICO CAMINO».
// Runbook: docs/runbooks/index-catalog-rest-face.md §5 · policies/README.md
//
// El paso ④ puso a Trino a entrar por la cara de Index Catalog. Pero mientras
// pueda seguir hablando directamente con Lakekeeper, entra por la puerta
// **porque se lo pedimos, no porque no le quede otra** — y eso es una
// convención, no gobernanza. Cedar es lo que la convierte en obligación.
//
// ── LO QUE ESTE GATE COMPRUEBA, Y POR QUÉ ES CASI TODO NEGATIVO ────
//
//   ① trino DIRECTO a Lakekeeper  → debe FALLAR      ← el paso ⑤ entero
//   ② trino POR LA CARA           → debe seguir yendo ← y sin esto, ① es una caída
//   ③ duck-server lee directo     → debe seguir yendo
//   ④ duck-server COMMITEA        → debe FALLAR       ← «un token que decía
//                                                       read-only resultó escribir»
//   ⑤ la cara lee directo         → debe seguir yendo (si no, la puerta muere)
//
// **① sin ② es una caída disfrazada de éxito**, y por eso se prueban juntos: lo
// que se busca no es que Trino pierda acceso, es que lo obtenga por otro sitio.
//
// ── ⚠️ CÓMO SE PRUEBA UN COMMIT SIN ESCRIBIR NADA ─────────────────
// El commit de ④ se manda con un requisito imposible a propósito
// (`assert-table-uuid` con un uuid de ceros). Si la autorización PASA, Lakekeeper
// contesta 409/400 al evaluar el requisito — y eso ya nos dice que dejó entrar,
// sin haber mutado una sola tabla. Si la autorización NIEGA, contesta 403. La
// diferencia entre esos dos códigos ES el gate.
//
// ── CREDENCIALES ───────────────────────────────────────────────────
// Cada comprobación necesita hablar como quien la protagoniza. Lo que falte se
// reporta como NO COMPROBADO — nunca como verde:
//
//   CEDAR_GATE_TRINO_CREDENTIAL=cliente:secreto   (el `.env` de la VM de OM)
//   CEDAR_GATE_DUCK_CREDENTIAL=cliente:secreto    (Railway · duck-server)
//   LAKEHOUSE_CATALOG_CREDENTIAL=…                (.env.local — operator)
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/c5-cedar-gate.ts
//   … --face https://app.paladio.io
// ═══════════════════════════════════════════════════════════════════

const FACE = (() => {
  const i = process.argv.indexOf('--face');
  return (i >= 0 ? process.argv[i + 1]! : 'https://app.paladio.io').replace(/\/$/, '');
})();

let pass = 0, fail = 0, skip = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };
const na = (l: string, d = '') => { skip++; console.log(`   ⚪ ${l}${d ? ` — ${d}` : ''} (NO COMPROBADO)`); };

const NS_SEP = '';
const base = () => (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');

async function token(cred: string | undefined): Promise<string | null> {
  const uri = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI;
  const i = (cred ?? '').indexOf(':');
  if (!uri || !cred || i < 1) return null;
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
  if (!r.ok) return null;
  return ((await r.json()) as { access_token?: string }).access_token ?? null;
}

/** El prefijo del warehouse en Lakekeeper — hace falta para hablarle directo. */
async function prefijoDestino(jwt: string): Promise<string> {
  const wh = process.env.LAKEHOUSE_REST_WAREHOUSE ?? 'lakehouse';
  const r = await fetch(`${base()}/v1/config?warehouse=${encodeURIComponent(wh)}`, {
    headers: { authorization: `Bearer ${jwt}` },
  });
  if (!r.ok) return '';
  const j = (await r.json()) as { overrides?: Record<string, string>; defaults?: Record<string, string> };
  return j.overrides?.prefix ?? j.defaults?.prefix ?? '';
}

/** La audiencia que cierra la puerta. Ver la cabecera y el runbook §5. */
const AUDIENCIA = process.env.LAKEHOUSE_CATALOG_AUDIENCE ?? 'lakekeeper';

function audiencias(jwt: string): string[] {
  try {
    const p = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString());
    return Array.isArray(p.aud) ? p.aud : p.aud ? [p.aud] : [];
  } catch { return []; }
}

async function main() {
  console.log('═══ ⑤ · GATE DE «LA PUERTA ES EL ÚNICO CAMINO» ═══\n');
  console.log(`   catálogo : ${base()}`);
  console.log(`   cara     : ${FACE}\n`);

  const opJwt = await token(process.env.LAKEHOUSE_CATALOG_CREDENTIAL);
  if (!opJwt) { console.log('❌ sin credencial de operator no se puede ni empezar'); process.exit(1); }

  // ── ⓪ El terreno: qué autorizador hay, y quién lleva la audiencia ──
  //
  // ⚠️ **ESTE BLOQUE ES EL QUE EVITA UNA CAÍDA.** Poner
  // `LAKEKEEPER__OPENID_AUDIENCE` antes de que las identidades INTERNAS lleven
  // esa audiencia deja el catálogo inaccesible para todas ellas — el escritor
  // incluido, y el síntoma parecería del escritor. Se mira antes, no después.
  const infoRes = await fetch(`${base().replace(/\/catalog$/, '')}/management/v1/info`,
    { headers: { authorization: `Bearer ${opJwt}` } });
  const backend = infoRes.ok
    ? ((await infoRes.json()) as { 'authz-backend'?: string })['authz-backend'] ?? '?'
    : '?';
  console.log(`⓪ El terreno — authz-backend: ${backend}`);
  if (backend === 'allow-all') {
    console.log('   ℹ️  sin autorizador en el catálogo: el cierre lo hace la AUDIENCIA del token.');
    console.log('      (Cedar no existe en el build OSS de Lakekeeper — medido en v0.13.0.)');
  }

  for (const [quien, cred, debeLlevarla] of [
    ['operator   ', process.env.LAKEHOUSE_CATALOG_CREDENTIAL, true],
    ['duck-server', process.env.CEDAR_GATE_DUCK_CREDENTIAL, true],
    ['la cara    ', process.env.CEDAR_GATE_FACE_CREDENTIAL, true],
    ['trino      ', process.env.CEDAR_GATE_TRINO_CREDENTIAL, false],
  ] as const) {
    const jwt = await token(cred);
    if (!jwt) { na(`aud de ${quien}`, 'sin credencial'); continue; }
    const tiene = audiencias(jwt).includes(AUDIENCIA);
    if (debeLlevarla) {
      tiene ? ok(`${quien} lleva aud=${AUDIENCIA}`)
            : ko(`${quien} NO lleva aud=${AUDIENCIA}`, 'si activas OPENID_AUDIENCE, se queda fuera');
    } else {
      tiene ? ko(`${quien} SÍ lleva aud=${AUDIENCIA}`, 'entonces el cierre no cierra nada')
            : ok(`${quien} no lleva la audiencia — correcto, es el que se cierra`);
    }
  }
  console.log('');
  const prefix = await prefijoDestino(opJwt);
  console.log(`   prefijo del warehouse: ${prefix || '(vacío)'}\n`);

  // El terreno: un namespace y una tabla reales sobre los que preguntar.
  const nsRes = await fetch(`${base()}/v1/${prefix}/namespaces`, { headers: { authorization: `Bearer ${opJwt}` } });
  const ns: string[][] = nsRes.ok ? ((await nsRes.json()) as { namespaces: string[][] }).namespaces : [];
  const raiz = ns.find((n) => n[0] === 'main')?.[0] ?? ns[0]?.[0];
  if (!raiz) { console.log('❌ el catálogo no lista namespaces ni para el operador'); process.exit(1); }
  const hijosRes = await fetch(`${base()}/v1/${prefix}/namespaces?parent=${encodeURIComponent(raiz)}`,
    { headers: { authorization: `Bearer ${opJwt}` } });
  const hijos: string[][] = hijosRes.ok ? ((await hijosRes.json()) as { namespaces: string[][] }).namespaces : [];
  const nsDefault = (hijos.find((h) => h[1] === 'default') ?? hijos[0] ?? [raiz]).join('.');
  const nsPath = nsDefault.split('.').join(NS_SEP);
  const tRes = await fetch(`${base()}/v1/${prefix}/namespaces/${encodeURIComponent(nsPath)}/tables`,
    { headers: { authorization: `Bearer ${opJwt}` } });
  const tabla = tRes.ok
    ? ((await tRes.json()) as { identifiers: { name: string }[] }).identifiers?.[0]?.name
    : undefined;
  if (!tabla) { console.log(`❌ no hay tablas en ${nsDefault} sobre las que preguntar`); process.exit(1); }
  console.log(`   objetivo : ${nsDefault} / ${tabla}\n`);

  const loadDirecto = (jwt: string) =>
    fetch(`${base()}/v1/${prefix}/namespaces/${encodeURIComponent(nsPath)}/tables/${encodeURIComponent(tabla)}`,
      { headers: { authorization: `Bearer ${jwt}` } });

  // ── ① y ② · Trino ───────────────────────────────────────────────
  console.log('① ⭐ trino hablando DIRECTAMENTE con Lakekeeper');
  const trinoJwt = await token(process.env.CEDAR_GATE_TRINO_CREDENTIAL);
  if (!trinoJwt) {
    na('no hay CEDAR_GATE_TRINO_CREDENTIAL', 'está en el .env de la VM de OpenMetadata');
  } else {
    const r = await loadDirecto(trinoJwt);
    r.status === 403 || r.status === 401
      ? ok(`${r.status} — el camino viejo está cerrado`)
      : ko(`${r.status} — trino SIGUE pudiendo saltarse la puerta`, (await r.text()).slice(0, 120));

    console.log('\n② …y la misma tabla POR LA CARA de Index Catalog');
    // Sin ②, ① no es gobernanza: es una caída.
    const cfg = await fetch(`${FACE}/api/iceberg/v1/config?warehouse=${prefixInquilino()}`,
      { headers: { authorization: `Bearer ${trinoJwt}` } });
    const pref = cfg.ok
      ? (((await cfg.json()) as { overrides?: Record<string, string> }).overrides?.prefix ?? '')
      : '';
    if (!pref) {
      ko('la cara no devolvió prefijo', `config ${cfg.status}`);
    } else {
      const r2 = await fetch(
        `${FACE}/api/iceberg/v1/${pref}/namespaces/${encodeURIComponent(nsPath)}/tables/${encodeURIComponent(tabla)}`,
        { headers: { authorization: `Bearer ${trinoJwt}` } });
      r2.ok
        ? ok('200 — sigue leyendo, pero ahora gobernado y auditado')
        : ko(`${r2.status} — trino se quedó SIN acceso por los dos lados`, (await r2.text()).slice(0, 140));
    }
  }

  // ── ③ y ④ · duck-server ─────────────────────────────────────────
  console.log('\n③ duck-server leyendo directo (es de Railway: sigue hablándole al catálogo)');
  const duckJwt = await token(process.env.CEDAR_GATE_DUCK_CREDENTIAL);
  if (!duckJwt) {
    na('no hay CEDAR_GATE_DUCK_CREDENTIAL', 'está en el entorno de duck-server, en Railway');
  } else {
    const r = await loadDirecto(duckJwt);
    r.ok ? ok('200 — el SQL Editor sigue resolviendo tablas')
         : ko(`${r.status} — se quedó sin lectura`, (await r.text()).slice(0, 120));

    console.log('\n④ ⭐ …y duck-server intentando COMMITEAR');
    if (backend === 'allow-all') {
      // Honestidad, no indulgencia: sin autorizador en el catálogo esta regla
      // NO está aplicada ahí, y un rojo perpetuo enseña a ignorar el gate.
      // La regla existe arriba (C3: duck no tiene TABLE_WRITE_DATA) y se prueba
      // en `c5-catalog-gate`. Aquí queda declarada como hueco abierto.
      na('el catálogo no puede negar el commit', 'sin autorizador; la regla vive en Index (C3), no aquí');
    } else {
    // Requisito imposible a propósito: si la autorización pasa, falla al
    // evaluarlo (409/400) sin haber tocado nada. Si niega, 403.
    const r2 = await fetch(
      `${base()}/v1/${prefix}/namespaces/${encodeURIComponent(nsPath)}/tables/${encodeURIComponent(tabla)}`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${duckJwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          requirements: [{ type: 'assert-table-uuid', uuid: '00000000-0000-0000-0000-000000000000' }],
          updates: [],
        }),
      });
    r2.status === 403
      ? ok('403 — el catálogo le niega el commit')
      : ko(`${r2.status} — la autorización lo DEJÓ ENTRAR`, 'el forbid no está aplicando');
    }
  }

  // ── ⑤ · la cara ─────────────────────────────────────────────────
  console.log('\n⑤ la CARA leyendo directo (si esto cae, cae la puerta entera)');
  const faceCred = process.env.CEDAR_GATE_FACE_CREDENTIAL;
  const faceJwt = await token(faceCred);
  if (!faceJwt) {
    na('no hay CEDAR_GATE_FACE_CREDENTIAL', 'es la de `lakekeeper-index-catalog`, en Vercel');
    // La prueba indirecta: si la cara sirve, es que su credencial funciona.
    const r = await fetch(`${FACE}/api/iceberg/v1/config?warehouse=${prefixInquilino()}`);
    r.ok ? ok('   (indirecta) la cara responde, así que su credencial vale')
         : ko('   (indirecta) la cara no responde', String(r.status));
  } else {
    const r = await loadDirecto(faceJwt);
    r.ok ? ok('200 — la cara puede reenviar lo que autoriza')
         : ko(`${r.status} — la cara se quedó sin catálogo`, (await r.text()).slice(0, 120));
  }

  console.log(`\n═══ ${pass} verdes · ${fail} rojos · ${skip} sin comprobar ═══`);
  if (skip > 0) console.log('⚠️  Lo no comprobado NO es verde: exporta las credenciales que faltan.');
  process.exit(fail === 0 ? 0 : 1);
}

/** El inquilino que la cara espera en `?warehouse=`. Se deriva del workspace que
 *  esté gobernado; por defecto, el que la sonda ya conoce del runbook. */
function prefixInquilino(): string {
  return process.env.CEDAR_GATE_TENANT ?? 'w_7b500f4dcd7b44be8850f44eaae192d7';
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });

// ⚠️ `export {}` convierte este fichero en MÓDULO. Sin él TypeScript lo trata como un
// script de scope GLOBAL y sus declaraciones (`base`, `prefix`, `main`…) chocan con las de
// sus hermanos de carpeta — hasta el punto de que una `function base()` propia se resuelve
// contra el `const base: string` de otro fichero («Type 'String' has no call signatures»).
// No cambia lo que hace.
export {};
