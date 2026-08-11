/**
 * Las dos preguntas FÍSICAS de N·3, contra el catálogo Iceberg directamente.
 *
 * Van aparte porque hablan con Lakekeeper sin pasar por la puerta, a propósito: el
 * gate tiene que poder afirmar que la tabla y el namespace EXISTEN, y preguntárselo
 * a la misma puerta que los creó sería preguntarle a la parte interesada.
 */
const URI = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
const WAREHOUSE = process.env.LAKEHOUSE_REST_WAREHOUSE ?? '';
const CRED = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
const OAUTH = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
const SCOPE = process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid';

let _t: string | null = null;
async function token(): Promise<string> {
  if (_t) return _t;
  const [id, secret] = CRED.split(':');
  const r = await fetch(OAUTH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id!, client_secret: secret!, scope: SCOPE }),
  });
  if (!r.ok) throw new Error(`OAuth ${r.status}`);
  _t = (await r.json()).access_token as string;
  return _t;
}

async function base(): Promise<{ url: string; h: Record<string, string> }> {
  const h = { authorization: `Bearer ${await token()}` };
  // El prefijo se PIDE; usar el nombre del warehouse a ojo da `WarehouseIdIsNotUUID`.
  const rc = await fetch(`${URI}/v1/config?warehouse=${encodeURIComponent(WAREHOUSE)}`, { headers: h });
  if (!rc.ok) throw new Error(`/v1/config ${rc.status}`);
  const cfg = await rc.json() as { overrides?: Record<string, string>; defaults?: Record<string, string> };
  const p = cfg.overrides?.prefix ?? cfg.defaults?.prefix ?? '';
  return { url: p ? `${URI}/v1/${p}` : `${URI}/v1`, h };
}

/** Todos los namespaces, RECORRIENDO los hijos: `ListNamespaces` no es recursivo. */
export async function listarNamespacesFisicos(): Promise<string[][]> {
  const { url, h } = await base();
  const out: string[][] = [];
  const rec = async (padre?: string[]) => {
    const q = padre?.length ? `?parent=${padre.map(encodeURIComponent).join('%1F')}` : '';
    const r = await fetch(`${url}/namespaces${q}`, { headers: h });
    if (!r.ok) return;
    for (const ns of ((await r.json()).namespaces ?? []) as string[][]) { out.push(ns); await rec(ns); }
  };
  await rec();
  return out;
}

export async function existeTablaFisica(ns: string, tabla: string): Promise<boolean> {
  const { url, h } = await base();
  const p = ns.split('.').map(encodeURIComponent).join('%1F');
  const r = await fetch(`${url}/namespaces/${p}/tables/${encodeURIComponent(tabla)}`, { headers: h, method: 'HEAD' });
  return r.ok;
}
