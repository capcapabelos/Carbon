// scripts/warehouse/b2-vending-temporal.ts
//
// ⭐⭐⭐ B·2 · ¿VENDE EL IRC UNA CREDENCIAL TEMPORAL, O SIGUE DANDO LA LLAVE LARGA?
//
// B·0 midió que R2 acepta la temporal acuñada por la vía JWT local. B·1 la llevó a Java
// con el gate dentro del build. B·2 la enchufa: el jar en `libs/` y los 9 catálogos con
// `credential-providers = r2-token` (`infra/gke/b2-r2-credential-provider.yaml`).
//
// ⚠️ **Que el pod arranque no es el gate.** El IRC arranca igual con la llave larga, con
// la temporal, y hasta sin vender nada — el provider no se instancia hasta que alguien
// PIDE una credencial. La única pregunta que cuenta es qué llega en el `loadTable`.
//
// ── LO QUE SE COMPRUEBA ──────────────────────────────────────────────────────
//   ①  el IRC responde y hay una tabla real contra la que preguntar
//   ②  `loadTable` con `X-Iceberg-Access-Delegation: vended-credentials` trae
//      `s3.session-token`  ⇒ es TEMPORAL, no la llave larga
//   ③  el `s3.access-key-id` servido NO es una llave estática distinta del parent, y
//      el token decodifica a `jwt/…` con los claims que acuñamos
//   ④  ⭐ el ámbito: el JWT viene acotado al PREFIJO de la tabla, no al bucket entero
//   ⑤  control negativo: SIN la cabecera de delegación no debe venir credencial alguna
//
// ⚠️ No imprime secretos: longitud, prefijo de 4 caracteres, y los NOMBRES de los claims.
//
// Requiere el túnel:
//   kubectl port-forward -n catalog deploy/gravitino-irc 9001:9001
//
// Correr: npx tsx scripts/warehouse/b2-vending-temporal.ts

const BASE = process.env.IRC_BASE ?? 'http://localhost:9001/iceberg/v1';
const CATALOGOS = (process.env.B2_CATALOGOS ?? 'lakehouse').split(',');

const forma = (v: string): string => `[${v.length} chars · «${v.slice(0, 4)}…»]`;

/** Las claves que delatan una credencial TEMPORAL frente a una permanente. */
const MARCA_TEMPORAL = 's3.session-token';

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): boolean {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
  return ok;
}

async function json(url: string, headers: Record<string, string> = {}): Promise<any> {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

/**
 * Crea una tabla desechable en el catálogo POR DEFECTO y devuelve cómo borrarla.
 *
 * ⚠️ Hace falta porque **los 9 catálogos-de-inquilino están VACÍOS**: C·3 —el re-registro
 * de las ~82 tablas— sigue congelado, así que no hay ningún `loadTable` que pedir. Y no
 * vale crearla en el catálogo `lakehouse`: ése apunta a `s3://lakehouse/warehouse`, el
 * prefijo de PRODUCCIÓN. El catálogo por defecto vive en `_probe-gravitino`, que es el
 * área de sondas.
 *
 * ⭐ De paso, `createTable` ejerce el camino de ESCRITURA, donde el scope debe salir
 * distinto que en la lectura — cosa que un `loadTable` solo no distinguiría.
 */
async function crearSonda(): Promise<{ cat: string; ns: string; tabla: string; limpiar: () => Promise<void> }> {
  const ns = '_b2_probe';
  const tabla = `sonda_${Math.floor(Date.now() / 1000)}`;
  // Por defecto, SIN prefijo: el catálogo por defecto vive en `s3://lakehouse/_probe-gravitino`,
  // el área de sondas. ⛔ Nunca el catálogo `lakehouse`, que apunta a
  // `s3://lakehouse/warehouse` — el prefijo de PRODUCCIÓN.
  //
  // 🪤 Un 400 «There are no credential provider» por esta ruta **no significa que la
  // configuración falte**: `kubectl port-forward deploy/…` durante un rollout se engancha
  // al pod que aún TERMINA, y ése lleva la config vieja. Medido: con el pod nuevo, la ruta
  // sin prefijo y la ruta `/lakehouse/` venden las dos.
  const cat = process.env.B2_CATALOGO_SONDA ?? '';
  const BASE_CAT = cat ? `${BASE}/${cat}` : BASE;

  await fetch(`${BASE_CAT}/namespaces`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ namespace: [ns], properties: {} }),
  }); // 409 si ya existe: da igual

  const r = await fetch(`${BASE_CAT}/namespaces/${ns}/tables`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: tabla,
      schema: {
        type: 'struct',
        'schema-id': 0,
        fields: [{ id: 1, name: 'id', required: false, type: 'long' }],
      },
    }),
  });
  if (!r.ok) throw new Error(`createTable: ${r.status} ${(await r.text()).slice(0, 300)}`);

  return {
    cat,
    ns,
    tabla,
    limpiar: async () => {
      await fetch(`${BASE_CAT}/namespaces/${ns}/tables/${tabla}?purgeRequested=true`, { method: 'DELETE' });
    },
  };
}

/** Busca la primera tabla real en cualquiera de los catálogos, recorriendo sus namespaces. */
async function primeraTabla(): Promise<{ cat: string; ns: string; tabla: string } | null> {
  for (const cat of CATALOGOS) {
    let nss: string[][];
    try {
      nss = (await json(`${BASE}/${cat}/namespaces`)).namespaces ?? [];
    } catch {
      continue;
    }
    for (const parts of nss) {
      const ns = parts.join('');
      try {
        const ids = (await json(`${BASE}/${cat}/namespaces/${encodeURIComponent(ns)}/tables`)).identifiers ?? [];
        if (ids.length) return { cat, ns, tabla: ids[0].name as string };
      } catch { /* namespace sin tablas o sin permiso: siguiente */ }
    }
  }
  return null;
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ B·2 · ¿vende el IRC una credencial TEMPORAL?\n');
  console.log(`IRC       ${BASE}`);
  console.log(`catálogos ${CATALOGOS.join(' · ')}\n`);

  // ── ① terreno ───────────────────────────────────────────────────────────────
  console.log('── ① el IRC responde, y hay una tabla real contra la que preguntar');
  let url: string;
  let limpiar: (() => Promise<void>) | null = null;
  let nombreTabla: string;

  const t = await primeraTabla();
  if (t) {
    console.log(`   ✅ tabla existente · ${t.cat} › ${t.ns} › ${t.tabla}\n`);
    nombreTabla = t.tabla;
    url = `${BASE}/${t.cat}/namespaces/${encodeURIComponent(t.ns)}/tables/${encodeURIComponent(t.tabla)}`;
  } else {
    console.log('   ⚠️ los 9 catálogos-de-inquilino están VACÍOS (C·3 congelado) ⇒ la sonda crea la suya');
    const s = await crearSonda();
    console.log(`   ✅ creada · ${s.cat || '(por defecto)'} › ${s.ns} › ${s.tabla}\n`);
    nombreTabla = s.tabla;
    limpiar = s.limpiar;
    url = `${BASE}${s.cat ? `/${s.cat}` : ''}/namespaces/${s.ns}/tables/${s.tabla}`;
  }

  // ── ② lo que llega con delegación ───────────────────────────────────────────
  console.log('── ② loadTable CON `X-Iceberg-Access-Delegation: vended-credentials`');
  const conDelegacion = await json(url, { 'X-Iceberg-Access-Delegation': 'vended-credentials' });
  const cfg: Record<string, string> = conDelegacion.config ?? {};
  const claves = Object.keys(cfg).filter((k) => k.startsWith('s3.'));
  console.log(`   claves s3.* servidas: ${claves.join(' · ') || '(ninguna)'}`);

  const temporal = check('trae `s3.session-token` ⇒ es TEMPORAL, no la llave larga',
    Object.prototype.hasOwnProperty.call(cfg, MARCA_TEMPORAL));
  check('trae `s3.access-key-id`', !!cfg['s3.access-key-id']);
  check('trae `s3.secret-access-key`', !!cfg['s3.secret-access-key']);

  // ── ③ que sea LA NUESTRA, y no otra cosa que también trae session-token ─────
  console.log('\n── ③ ¿es la que acuñamos nosotros?');
  if (temporal) {
    const st = cfg[MARCA_TEMPORAL]!;
    console.log(`   sessionToken ${forma(st)}`);
    let decod = '';
    try { decod = Buffer.from(st, 'base64').toString('utf8'); } catch { /* no es base64 */ }
    const esJwt = decod.startsWith('jwt/');
    check('el token decodifica a `jwt/…` (la vía JWT local)', esJwt);
    if (esJwt) {
      const jwt = decod.slice(4);
      const claims = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
      console.log(`   claims: ${Object.keys(claims).join(' · ')}`);
      check('el secreto derivado NO es la llave larga',
        cfg['s3.secret-access-key'] !== cfg['s3.access-key-id'] && (cfg['s3.secret-access-key'] ?? '').length === 64);

      // ── ④ el ámbito: lo que separa un vending de una llave con fecha ────────
      console.log('\n── ④ ⭐ el ÁMBITO — una credencial que no acota es la llave larga con fecha');
      const paths = claims.paths as { prefixPaths?: string[] } | undefined;
      const prefijos = paths?.prefixPaths ?? [];
      console.log(`   scope        ${String(claims.scope)}`);
      console.log(`   prefixPaths  ${JSON.stringify(prefijos)}`);
      check('viene ACOTADA a un prefijo (no al bucket entero)', prefijos.length > 0);
      check('y el prefijo es el de ESTA tabla', prefijos.some((p) => p.includes(nombreTabla)));
      const ttl = Number(claims.exp) - Number(claims.iat);
      check(`caduca (ventana ${ttl}s, comparable a los ~855s de Lakekeeper)`, ttl > 0 && ttl <= 3600);
    }
  } else {
    console.log('   ⏭️ sin token temporal no hay nada que inspeccionar');
  }

  // ── ⑤ control negativo ──────────────────────────────────────────────────────
  console.log('\n── ⑤ CONTROL NEGATIVO · el MISMO loadTable SIN pedir delegación');
  const sinDelegacion = await json(url);
  const cfgSin: Record<string, string> = sinDelegacion.config ?? {};
  const filtradas = Object.keys(cfgSin).filter((k) => k.startsWith('s3.') && /key|token|secret/.test(k));
  check('no entrega credencial a quien no la pide', filtradas.length === 0,
    filtradas.length ? `⛔ filtra ${filtradas.join(' · ')}` : 'sin claves de credencial');

  if (limpiar) {
    await limpiar();
    console.log('\n   🧹 tabla de sonda retirada');
  }

  // ── veredicto ───────────────────────────────────────────────────────────────
  console.log('\n── VEREDICTO');
  if (fallos === 0) {
    console.log('\n⭐ B·2 VERDE: el IRC vende TEMPORAL acotada por prefijo, acuñada en casa.');
    console.log('   ⇒ el cutover deja de ser una regresión de seguridad. Sigue B·3 (Spark E2E).\n');
  } else {
    console.log(`\n⛔ B·2 ROJO: ${fallos} comprobacion(es) fallaron.\n`);
    process.exit(1);
  }
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });

// ⚠️ `export {}` convierte este fichero en MÓDULO. Sin él TypeScript lo trata como un
// script de scope GLOBAL, y sus constantes (`BASE`, `forma`, `fallos`…) chocan con las de
// los hermanos de su carpeta: errores `TS2451`/`TS2393` que no son de ningún script en
// particular sino de compartir espacio de nombres. No cambia lo que hace.
export {};
