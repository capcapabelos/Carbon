#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ T·0 · EL CENSO DE LA TENENCIA — qué workspace vive en qué instancia de Clerk.
//
//   CLERK_SECRET_KEY_LIVE=$(grep ^CLERK_SECRET_KEY= .env.paladio | cut -d= -f2) \
//     npx dotenv -e .env.local -- npx tsx scripts/governance/t0-censo-de-tenencia.ts
//
// ── LA PREGUNTA ──────────────────────────────────────────────────────────────
// El workspace con los 128 datasets pertenece a una organización de la instancia de
// DESARROLLO ⇒ ningún usuario live puede entrar. Antes de mover nada hay que saber
// **exactamente** qué hay a cada lado: qué orgs existen en cada instancia, quién está
// dentro, y qué workspace apunta a cuál.
//
// ── ⚠️ POR QUÉ NO USA `lib/clerk/backend-api.ts` ─────────────────────────────
// Ese módulo lee `CLERK_SECRET_KEY` del entorno: habla con UNA instancia. Aquí hay que
// preguntar a las DOS en la misma corrida y comparar, así que el secreto es un
// parámetro. Es la lección del 08-15: **medir con la clave de la instancia equivocada
// devuelve el resultado invertido**, con un 200 y una forma perfecta.
//
// ⚠️ Y se pregunta por CADA id, uno a uno (`GET /users/{id}`), nunca con un filtro de
// lista: `user_id[]=` es el filtro que Clerk IGNORA — devolvía una página arbitraria con
// 200 y la longitud correcta. Un 404 individual no puede mentir.
//
// **SOLO LECTURA.** No escribe una fila.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
const SK_DEV = process.env.CLERK_SECRET_KEY ?? '';
const SK_LIVE = process.env.CLERK_SECRET_KEY_LIVE ?? '';

interface Ws { id: string; slug: string; clerk_org_id: string | null; datasets: number; miembros: number }
interface Org { id: string; name: string; slug: string | null; members_count?: number; created_at?: number }

/** Una instancia de Clerk, identificada por su secreto. `null` si no se dio la clave. */
class Instancia {
  constructor(readonly nombre: string, private readonly sk: string) {}
  get disponible(): boolean { return this.sk.startsWith('sk_'); }

  private async get<T>(ruta: string): Promise<{ ok: boolean; status: number; body: T | null }> {
    const r = await fetch(`https://api.clerk.com/v1${ruta}`, {
      headers: { Authorization: `Bearer ${this.sk}` },
    });
    const body = r.ok ? ((await r.json()) as T) : null;
    return { ok: r.ok, status: r.status, body };
  }

  async organizaciones(): Promise<Org[]> {
    const r = await this.get<{ data: Org[] }>('/organizations?limit=100');
    return r.body?.data ?? [];
  }

  async organizacion(id: string): Promise<{ existe: boolean; status: number; org: Org | null }> {
    const r = await this.get<Org>(`/organizations/${id}`);
    return { existe: r.ok, status: r.status, org: r.body };
  }

  async miembrosDeOrg(id: string): Promise<Array<{ userId: string; email: string; rol: string }>> {
    const r = await this.get<{ data: Array<{ role: string; public_user_data?: { user_id: string; identifier: string } }> }>(
      `/organizations/${id}/memberships?limit=100`,
    );
    return (r.body?.data ?? []).map((m) => ({
      userId: m.public_user_data?.user_id ?? '?',
      email: m.public_user_data?.identifier ?? '?',
      rol: m.role,
    }));
  }

  /** Uno a uno, a propósito. Ver la cabecera. */
  async usuario(id: string): Promise<{ existe: boolean; email: string | null }> {
    const r = await this.get<{ email_addresses?: Array<{ email_address: string }> }>(`/users/${id}`);
    return { existe: r.ok, email: r.body?.email_addresses?.[0]?.email_address ?? null };
  }
}

const marca = (b: boolean) => (b ? '✅' : '—');

async function main(): Promise<void> {
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }

  const dev = new Instancia('DEV', SK_DEV);
  const live = new Instancia('LIVE', SK_LIVE);

  console.log('\n⭐⭐ T·0 · censo de la tenencia\n');
  console.log(`   clave DEV : ${dev.disponible ? SK_DEV.slice(0, 8) + '…' : '⛔ AUSENTE'}`);
  console.log(`   clave LIVE: ${live.disponible ? SK_LIVE.slice(0, 8) + '…' : '⛔ AUSENTE'}`);
  if (!dev.disponible || !live.disponible) {
    // ⭐ Se ABSTIENE en vez de medir a medias: un censo que sólo ve un lado da
    // exactamente la conclusión invertida que ya costó un incidente.
    console.log('\n   ⇒ hacen falta LAS DOS. Sin una de ellas el censo no distingue');
    console.log('     «no existe» de «no lo he mirado». Se abstiene.\n');
    process.exit(4);
  }

  // ── ① Los workspaces, con su ancla ──────────────────────────────────────
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const { rows: workspaces } = await c.query<Ws>(`
    select w.id, w.slug, w.clerk_org_id,
           (select count(*)::int from datasets d         where d.workspace_id = w.id) as datasets,
           (select count(*)::int from workspace_members m where m.workspace_id = w.id) as miembros
      from workspaces w
     order by 4 desc, 2`);

  const { rows: membresias } = await c.query<{ workspace_id: string; user_id: string; role: string }>(
    'select workspace_id, user_id, role from workspace_members',
  );
  await c.end();

  // ── ② Cada ancla, preguntada a LAS DOS instancias ───────────────────────
  const anclas = [...new Set(workspaces.map((w) => w.clerk_org_id).filter(Boolean))] as string[];
  const donde = new Map<string, { dev: boolean; live: boolean; nombre: string | null }>();
  for (const org of anclas) {
    const [d, l] = await Promise.all([dev.organizacion(org), live.organizacion(org)]);
    donde.set(org, { dev: d.existe, live: l.existe, nombre: (l.org ?? d.org)?.name ?? null });
  }

  console.log('\n── ① LOS WORKSPACES ─────────────────────────────────────────────\n');
  console.log('   datasets  miembros  DEV LIVE  slug / organización');
  for (const w of workspaces) {
    const d = w.clerk_org_id ? donde.get(w.clerk_org_id) : null;
    const sitio = w.clerk_org_id ? `${marca(!!d?.dev)}  ${marca(!!d?.live)} ` : ' ?   ?  ';
    console.log(
      `   ${String(w.datasets).padStart(8)}  ${String(w.miembros).padStart(8)}  ${sitio} ` +
      `${w.slug.padEnd(22)} ${w.clerk_org_id ?? '(sin org)'}${d?.nombre ? `  «${d.nombre}»` : ''}`,
    );
  }

  // ── ③ Las organizaciones que existen en cada instancia ──────────────────
  for (const inst of [live, dev]) {
    const orgs = await inst.organizaciones();
    console.log(`\n── ② ORGANIZACIONES EN ${inst.nombre} (${orgs.length}) ──────────────────────\n`);
    for (const o of orgs) {
      const usada = workspaces.filter((w) => w.clerk_org_id === o.id);
      const miembros = await inst.miembrosDeOrg(o.id);
      console.log(`   ${o.id}  «${o.name}»  miembros=${miembros.length}`);
      for (const m of miembros) console.log(`      · ${m.email.padEnd(34)} ${m.rol}`);
      console.log(`      ${usada.length ? `⇒ workspace: ${usada.map((w) => `${w.slug} (${w.datasets} datasets)`).join(', ')}` : '⚪ ningún workspace la usa'}`);
    }
  }

  // ── ④ Los sujetos de cada workspace con datos, a qué lado existen ───────
  console.log('\n── ③ LOS MIEMBROS, uno a uno ────────────────────────────────────\n');
  for (const w of workspaces.filter((x) => x.datasets > 0)) {
    console.log(`   ${w.slug}  (${w.datasets} datasets)`);
    for (const m of membresias.filter((x) => x.workspace_id === w.id)) {
      const [d, l] = await Promise.all([dev.usuario(m.user_id), live.usuario(m.user_id)]);
      const email = l.email ?? d.email ?? '?';
      console.log(`      DEV ${marca(d.existe)}  LIVE ${marca(l.existe)}   ${email.padEnd(34)} ${m.role.padEnd(10)} ${m.user_id}`);
    }
  }

  // ── ⑤ El veredicto ──────────────────────────────────────────────────────
  console.log('\n── ④ VEREDICTO ──────────────────────────────────────────────────\n');
  const inalcanzables = workspaces.filter(
    (w) => w.datasets > 0 && w.clerk_org_id && donde.get(w.clerk_org_id)?.live === false,
  );
  if (inalcanzables.length === 0) {
    console.log('   ✅ todo workspace con datos está anclado a una organización LIVE\n');
    return;
  }
  for (const w of inalcanzables) {
    console.log(`   ⛔ ${w.slug} — ${w.datasets} datasets anclados a ${w.clerk_org_id},`);
    console.log(`      que sólo existe en DEV ⇒ ningún usuario live puede entrar.`);
  }
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
