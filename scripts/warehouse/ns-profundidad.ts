/**
 * ¿CUÁNTOS NIVELES aguanta un namespace de Iceberg? — la pregunta que decide el diseño.
 *
 *   npx dotenv -e .env.local -- npx tsx scripts/warehouse/ns-profundidad.ts
 *
 * Si Iceberg sólo aguantara dos, «catálogo = primer segmento» sería una limitación del
 * formato y no habría nada que discutir. Si aguanta N, entonces es una DECISIÓN nuestra
 * y hay que poder justificarla. Se mide, no se opina.
 *
 * ⚠️ Crea namespaces VACÍOS y los borra al terminar — metadata, cero bytes de datos. Y
 * los borra en orden inverso, porque un namespace con hijos no se puede soltar.
 */
const URI = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
const WAREHOUSE = process.env.LAKEHOUSE_REST_WAREHOUSE ?? '';
const CRED = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
const OAUTH = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
const SCOPE = process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid';

const SEP = '%1F';
const PRUEBA = ['zz_sonda_profundidad', 'nivel2', 'nivel3', 'nivel4'];

async function token(): Promise<string> {
  const [id, secret] = CRED.split(':');
  const r = await fetch(OAUTH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id!, client_secret: secret!, scope: SCOPE }),
  });
  if (!r.ok) throw new Error(`OAuth ${r.status}`);
  return (await r.json()).access_token;
}

async function main() {
  const t = await token();
  const h = { authorization: `Bearer ${t}`, 'content-type': 'application/json' };
  const rc = await fetch(`${URI}/v1/config?warehouse=${encodeURIComponent(WAREHOUSE)}`, { headers: h });
  const cfg = await rc.json() as any;
  const base = `${URI}/v1/${cfg.overrides?.prefix ?? cfg.defaults?.prefix ?? ''}`;

  console.log('\n⭐ ¿Cuántos niveles aguanta un namespace de Iceberg?\n');
  const creados: string[][] = [];
  for (let n = 1; n <= PRUEBA.length; n++) {
    const ns = PRUEBA.slice(0, n);
    const r = await fetch(`${base}/namespaces`, {
      method: 'POST', headers: h, body: JSON.stringify({ namespace: ns, properties: {} }),
    });
    const ok = r.ok;
    if (ok) creados.push(ns);
    console.log(`  ${ok ? '✅' : '⛔'} ${n} nivel${n > 1 ? 'es' : ''}   ${ns.join('.')}${ok ? '' : `   ${(await r.text()).slice(0, 120)}`}`);
    if (!ok) break;
  }

  // ⭐ Y que se pueda CREAR no basta: hay que comprobar que se pueda LISTAR y RESOLVER,
  // que es lo que de verdad usaría el motor. Crear y no encontrar sería el ghost otra vez.
  if (creados.length) {
    const hondo = creados[creados.length - 1]!;
    const r = await fetch(`${base}/namespaces/${hondo.map(encodeURIComponent).join(SEP)}`, { headers: h });
    console.log(`\n  ${r.ok ? '✅' : '⛔'} se RESUELVE el más hondo (${hondo.length} niveles): ${hondo.join('.')}`);
  }

  // limpieza — en orden inverso: un namespace con hijos no se suelta.
  console.log('\n  ── limpieza ──');
  for (const ns of [...creados].reverse()) {
    const r = await fetch(`${base}/namespaces/${ns.map(encodeURIComponent).join(SEP)}`, { method: 'DELETE', headers: h });
    console.log(`  ${r.ok ? '✅' : '⚠️'} borrado ${ns.join('.')}${r.ok ? '' : ` (${r.status})`}`);
  }
}

main().catch((e) => { console.error(e); process.exit(2); });

// Sin un solo `import`/`export`, TS trata el fichero como script GLOBAL y sus
// `const URI/WAREHOUSE/CRED/…` chocan con los de `ns-fisicos.ts` y compañía
// («Cannot redeclare block-scoped variable»). Esta línea le da ámbito de módulo.
export {};
