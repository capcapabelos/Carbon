// Sonda temporal: la config de storage del duck-server DESPLEGADO.
// `duckdb_secrets()` redacta el material secreto — muestra nombre/tipo/scope y
// los parámetros no sensibles, que es justo lo que necesitamos.
import jwt from 'jsonwebtoken';

const URL_ = (process.env.DUCK_SERVER_URL ?? '').replace(/\/$/, '');
const WS = 'cccc70a5-26ff-412a-ba92-99970b49c341';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const tok = () =>
  jwt.sign({ workspace_id: WS, sub: 'probe' }, process.env.DUCK_JWT_SECRET!, {
    algorithm: 'HS256',
    expiresIn: 600,
  });

const raw = (sql: string, ms: number) =>
  fetch(`${URL_}/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ sql, format: 'json', max_rows: 50, allow_writes: false }),
    signal: AbortSignal.timeout(ms),
  });

async function q(label: string, sql: string, ms = 25000) {
  const t0 = Date.now();
  try {
    const r = await raw(sql, ms);
    const body = await r.text();
    console.log(`[${label}] ${r.status} en ${Date.now() - t0}ms`);
    try {
      const j = JSON.parse(body);
      console.log('   ' + JSON.stringify(j.rows ?? j.detail ?? j).slice(0, 900));
    } catch {
      console.log('   ' + body.slice(0, 400));
    }
    console.log();
  } catch {
    console.log(`[${label}] ⛔ CUELGA (>${Date.now() - t0}ms)\n`);
  }
}

async function esperarLock() {
  for (let i = 0; i < 450; i++) {
    try {
      if ((await raw('SELECT 1 AS n', 3000)).ok) return true;
    } catch { /* encolado */ }
    await sleep(2000);
  }
  return false;
}

(async () => {
  if (!(await esperarLock())) { console.log('el lock no se suelta'); return; }
  await q('1·secrets', `SELECT name, type, provider, scope FROM duckdb_secrets()`);
  await q('2·versiones de extensión', `SELECT extension_name, extension_version, install_mode FROM duckdb_extensions() WHERE loaded AND extension_name IN ('iceberg','httpfs','avro','parquet')`);
  await q('3·región efectiva', `SELECT current_setting('s3_region') AS region, current_setting('s3_endpoint') AS endpoint, current_setting('s3_url_style') AS url_style`);
})();
