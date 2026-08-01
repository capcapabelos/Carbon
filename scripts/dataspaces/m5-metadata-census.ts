/**
 * M5 · EL CENSO DE LA METADATA — lo que hay que saber ANTES de diseñar el filtrado
 * por privilegios y el corte de `duckColumns`.
 *
 * Contesta cinco preguntas, ninguna con opinión:
 *
 *   1. TENENCIA — el catálogo del SQL Editor filtra por `created_by` (usuario) y
 *      Junction valida por `workspace_id`. ¿Cuánto DIVERGEN sobre datos reales?
 *      O sea: si el filtro sube de dueño a workspace, ¿cuántos objetos NUEVOS ve
 *      cada usuario, y cuántos DEJA de ver (los suyos en workspaces donde ya no
 *      es miembro)?
 *   2. MULTI-WORKSPACE — ¿hay usuarios con datasets en más de un workspace? Es lo
 *      que decide si el token que firma `duckColumns` (el del PRIMER dataset con
 *      workspace) puede estar pidiendo tablas de OTRO workspace.
 *   3. COLUMNAS — ¿qué guarda Index en `datasets.schema`? ¿Cuántas columnas hay,
 *      cuántos objetos con esquema vacío, y cuántos tipos llevan precisión dentro
 *      (`DECIMAL(10,2)`, `VARCHAR(50)`)? Decide si `numeric_precision`/`scale` se
 *      pueden DERIVAR sin preguntarle al motor.
 *   4. VISTAS — el estado de los campos de M4 (`schema_id`, dialecto, bindings) y
 *      cuántas vistas tienen esquema de columnas (una vista sin `schema` no sale
 *      en `information_schema.columns`).
 *   5. HUÉRFANOS DE COORDENADA — objetos sin `schema_id`, que caen al
 *      `main.default` por defecto.
 *
 * NO corrige nada. SÓLO LECTURA.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/m5-metadata-census.ts [--verbose]
 */
import supabaseAdmin from '../../lib/db/client';

interface DsRow {
  id: string;
  name: string | null;
  created_by: string | null;
  workspace_id: string | null;
  schema_id: string | null;
  schema: unknown;
  view_definition: string | null;
  view_dialect: string | null;
  view_default_namespace: unknown;
  view_bindings: unknown;
  view_version_id: number | null;
  service: string | null;
}

const pct = (n: number, d: number) => (d === 0 ? '—' : `${((n / d) * 100).toFixed(1)}%`);

/** Un tipo «lleva precisión dentro» si el propio string la declara. */
const PRECISION_RE = /\(\s*\d+\s*(,\s*\d+\s*)?\)/;

async function main(): Promise<void> {
  const verbose = process.argv.includes('--verbose');

  // ── La lectura única ──────────────────────────────────────────────────────
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select(
      'id, name, created_by, workspace_id, schema_id, schema, view_definition, ' +
      'view_dialect, view_default_namespace, view_bindings, view_version_id, service',
    );
  if (error) { console.error('datasets:', error.message); process.exit(1); }
  const rows = (data ?? []) as unknown as DsRow[];

  console.log('═'.repeat(78));
  console.log('M5 · CENSO DE LA METADATA');
  console.log('═'.repeat(78));
  console.log(`\ndatasets totales: ${rows.length}`);

  // ── 1 · TENENCIA ──────────────────────────────────────────────────────────
  const porWs = new Map<string, DsRow[]>();
  const porUser = new Map<string, DsRow[]>();
  for (const r of rows) {
    const ws = r.workspace_id ?? '(sin workspace)';
    const u = r.created_by ?? '(sin dueño)';
    (porWs.get(ws) ?? porWs.set(ws, []).get(ws)!).push(r);
    (porUser.get(u) ?? porUser.set(u, []).get(u)!).push(r);
  }

  console.log(`\n── 1 · TENENCIA ${'─'.repeat(60)}`);
  console.log(`workspaces con datasets : ${porWs.size}`);
  console.log(`creadores distintos     : ${porUser.size}`);
  console.log(`sin workspace_id        : ${rows.filter(r => !r.workspace_id).length}`);
  console.log(`sin created_by          : ${rows.filter(r => !r.created_by).length}`);

  console.log('\nobjetos por workspace (y cuántos creadores distintos dentro):');
  for (const [ws, rs] of [...porWs.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const creadores = new Set(rs.map(r => r.created_by ?? '∅'));
    console.log(`  ${ws.slice(0, 12).padEnd(14)} ${String(rs.length).padStart(4)} objetos · ${creadores.size} creador(es)`);
  }

  // Membresías: qué vería cada creador si el filtro subiera a workspace.
  const { data: miembros, error: eM } = await supabaseAdmin
    .from('workspace_members')
    .select('user_id, workspace_id, role');
  if (eM) console.log(`\n⚠️  workspace_members no legible: ${eM.message}`);

  const wsDeUsuario = new Map<string, Set<string>>();
  const rolDe = new Map<string, string>();
  for (const m of (miembros ?? []) as Array<{ user_id: string; workspace_id: string; role: string }>) {
    if (!wsDeUsuario.has(m.user_id)) wsDeUsuario.set(m.user_id, new Set());
    wsDeUsuario.get(m.user_id)!.add(m.workspace_id);
    rolDe.set(`${m.user_id}::${m.workspace_id}`, m.role);
  }

  console.log('\nEL DELTA del filtro `created_by` → `workspace_id` (por creador):');
  console.log('  usuario         hoy(dueño)  con workspace   GANA   PIERDE');
  let deltaTotal = 0, pierdeTotal = 0;
  for (const [u, rs] of [...porUser.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const wss = wsDeUsuario.get(u) ?? new Set<string>();
    const conWs = rows.filter(r => r.workspace_id && wss.has(r.workspace_id));
    const gana = conWs.filter(r => r.created_by !== u).length;
    const pierde = rs.filter(r => !r.workspace_id || !wss.has(r.workspace_id)).length;
    deltaTotal += gana; pierdeTotal += pierde;
    console.log(
      `  ${u.slice(0, 14).padEnd(16)}${String(rs.length).padStart(6)}${String(conWs.length).padStart(14)}` +
      `${String(gana).padStart(8)}${String(pierde).padStart(9)}`,
    );
  }
  console.log(`  ${'TOTAL'.padEnd(16)}${' '.repeat(20)}${String(deltaTotal).padStart(8)}${String(pierdeTotal).padStart(9)}`);
  if (pierdeTotal > 0) {
    console.log('  ⚠️  «PIERDE» > 0 ⇒ subir el filtro a workspace ESCONDE objetos que hoy se ven.');
  }

  // Roles presentes: ¿hay algún `viewer`/`guest` para el que el filtrado por
  // privilegio signifique algo distinto de «miembro»?
  const roles = new Map<string, number>();
  for (const m of (miembros ?? []) as Array<{ role: string }>) roles.set(m.role, (roles.get(m.role) ?? 0) + 1);
  console.log(`\nroles en workspace_members: ${[...roles.entries()].map(([r, n]) => `${r}=${n}`).join(' · ') || '(ninguno)'}`);

  // ── 2 · MULTI-WORKSPACE ───────────────────────────────────────────────────
  console.log(`\n── 2 · MULTI-WORKSPACE (el token de duckColumns) ${'─'.repeat(30)}`);
  let multi = 0;
  for (const [u, rs] of porUser) {
    const wss = new Set(rs.map(r => r.workspace_id).filter(Boolean));
    if (wss.size > 1) {
      multi++;
      console.log(`  ⚠️  ${u.slice(0, 16)} tiene datasets en ${wss.size} workspaces: ${[...wss].map(w => String(w).slice(0, 8)).join(', ')}`);
    }
  }
  console.log(multi === 0
    ? '  0 usuarios con datasets en >1 workspace ⇒ el token de `duckColumns` no puede cruzarse HOY.'
    : `  ${multi} usuario(s) ⇒ el token firmado con el workspace del PRIMER dataset pide tablas de otro.`);

  // ── 3 · COLUMNAS ──────────────────────────────────────────────────────────
  console.log(`\n── 3 · COLUMNAS (¿hace falta el motor?) ${'─'.repeat(38)}`);
  let totalCols = 0, sinEsquema = 0, conPrecision = 0, sinTipo = 0;
  const tipos = new Map<string, number>();
  for (const r of rows) {
    const cols = Array.isArray(r.schema) ? (r.schema as Array<{ name?: string; type?: string }>) : [];
    if (cols.length === 0) { sinEsquema++; continue; }
    totalCols += cols.length;
    for (const c of cols) {
      const t = (c.type ?? '').trim();
      if (!t) { sinTipo++; continue; }
      tipos.set(t.toUpperCase(), (tipos.get(t.toUpperCase()) ?? 0) + 1);
      if (PRECISION_RE.test(t)) conPrecision++;
    }
  }
  console.log(`objetos SIN esquema en Index : ${sinEsquema} / ${rows.length} (${pct(sinEsquema, rows.length)})`);
  console.log(`columnas totales             : ${totalCols}`);
  console.log(`columnas sin \`type\`          : ${sinTipo}`);
  console.log(`tipos que DECLARAN precisión : ${conPrecision} (${pct(conPrecision, totalCols)})`);
  console.log('\nvocabulario de tipos que guarda Index (top 25):');
  for (const [t, n] of [...tipos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
    console.log(`  ${t.padEnd(28)} ${String(n).padStart(5)}`);
  }
  if (verbose && tipos.size > 25) console.log(`  … y ${tipos.size - 25} tipos más`);

  // ── 4 · VISTAS ────────────────────────────────────────────────────────────
  const vistas = rows.filter(r => r.view_definition != null);
  console.log(`\n── 4 · VISTAS (el estado de M4) ${'─'.repeat(46)}`);
  console.log(`vistas                   : ${vistas.length}`);
  console.log(`  con dialecto declarado : ${vistas.filter(v => v.view_dialect).length}`);
  console.log(`  con namespace por def. : ${vistas.filter(v => Array.isArray(v.view_default_namespace)).length}`);
  console.log(`  con bindings (DEFINER) : ${vistas.filter(v => v.view_bindings && Object.keys(v.view_bindings as object).length > 0).length}`);
  console.log(`  con version_id         : ${vistas.filter(v => v.view_version_id != null).length}`);
  console.log(`  con schema_id          : ${vistas.filter(v => v.schema_id).length}`);
  console.log(`  con columnas en Index  : ${vistas.filter(v => Array.isArray(v.schema) && (v.schema as unknown[]).length > 0).length}`);
  if (verbose) for (const v of vistas) console.log(`    · ${v.name} · schema_id=${v.schema_id ?? '∅'} · dialect=${v.view_dialect ?? '∅'}`);

  // ── 5 · COORDENADA ────────────────────────────────────────────────────────
  const sinCoord = rows.filter(r => !r.schema_id);
  console.log(`\n── 5 · COORDENADA ${'─'.repeat(59)}`);
  console.log(`objetos sin schema_id : ${sinCoord.length} (${pct(sinCoord.length, rows.length)})`);
  if (verbose) for (const r of sinCoord.slice(0, 20)) console.log(`    · ${r.name} (${r.service ?? '∅'})`);

  console.log(`\n${'═'.repeat(78)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
