/**
 * SONDA · ¿soporta el motor `ALTER TABLE … DROP COLUMN` sobre Iceberg?
 *
 * La pregunta la abre F2 del port de OpenMetadata: las 132 tablas escritas antes de
 * D·4 siguen cargando las columnas de identidad retiradas (`__row_index`, `__row_id`,
 * `__created_at`), y el profiler de OM no puede mapear ninguna — SQLAlchemy descarta
 * los atributos con doble guión bajo y se queda sin clave primaria.
 * Ver docs/architecture/trino-openmetadata-warehouse.md §F2.
 *
 * La matriz M6 sondeó `ALTER ADD COLUMN` (motor ✅) pero **no** `DROP`, y son cosas
 * distintas: añadir una columna es apéndice al esquema; soltarla obliga a reescribir el
 * mapa de ids del esquema Iceberg. Si el motor no puede, la migración baja a pyiceberg.
 *
 * ⚠️ NO TOCA NINGUNA TABLA REAL. Crea su propia scratch con una columna `__`-prefijada,
 * la suelta y se limpia. Sobre `main.test`, que es el namespace de dev.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/probe-drop-column.ts
 */
import jwt from 'jsonwebtoken';

const URL_ = (process.env.DUCK_SERVER_URL ?? '').replace(/\/$/, '');
const WS = process.env.CARBON_SQL_WS ?? 'cccc70a5-26ff-412a-ba92-99970b49c341';
const NS = 'main.test';
/** El catálogo va montado como `lake` en duck-server, y el nombre tiene que llevar el
 *  prefijo `ds_` — el modo estricto exige además `write_target` en CADA escritura.
 *  Las tres cosas se aprendieron leyendo M6: la primera versión de esta sonda dio ocho
 *  ❌ seguidos que eran del INSTRUMENTO, no del motor. */
const T = `lake."${NS}".ds_probe_drop_${Date.now().toString(36)}`;

const token = () =>
  jwt.sign({ workspace_id: WS, sub: 'probe-drop' }, process.env.DUCK_JWT_SECRET!, {
    algorithm: 'HS256',
    expiresIn: 900,
  });

async function motor(sql: string, write_target?: string) {
  try {
    const r = await fetch(`${URL_}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ sql, format: 'json', allow_writes: true, ...(write_target ? { write_target } : {}) }),
      signal: AbortSignal.timeout(120000),
    });
    const t = await r.text();
    if (r.ok) return { ok: true, detalle: t.slice(0, 160) };
    let d: any = {};
    try { d = JSON.parse(t).detail ?? {}; } catch { /* texto plano */ }
    return { ok: false, detalle: (typeof d === 'string' ? d : d.message ?? d.error_type ?? t).slice(0, 200) };
  } catch (e: any) {
    return { ok: false, detalle: `EXCEPCION ${e?.message ?? e}`.slice(0, 200) };
  }
}

(async () => {
  if (!URL_ || !process.env.DUCK_JWT_SECRET) {
    console.error('faltan DUCK_SERVER_URL / DUCK_JWT_SECRET');
    process.exit(2);
  }
  console.log(`motor: ${URL_}   scratch: ${T}\n`);

  const pasos: Array<[string, string, string | undefined]> = [
    ['CREATE scratch  ', `CREATE TABLE ${T} AS SELECT 1 AS __row_index, 'a' AS __row_id, 7 AS id, 'x' AS nombre`, T],
    ['DESCRIBE antes  ', `DESCRIBE ${T}`, undefined],
    ['DROP __row_index', `ALTER TABLE ${T} DROP COLUMN __row_index`, T],
    ['DROP __row_id   ', `ALTER TABLE ${T} DROP COLUMN __row_id`, T],
    ['DESCRIBE despues', `DESCRIBE ${T}`, undefined],
    ['SELECT          ', `SELECT * FROM ${T}`, undefined],
    ['limpieza final  ', `DROP TABLE IF EXISTS ${T}`, T],
  ];

  for (const [nombre, sql, dest] of pasos) {
    const r = await motor(sql, dest);
    console.log(`${r.ok ? '✅' : '❌'} ${nombre}  ${r.detalle.replace(/\s+/g, ' ')}`);
  }
})();
