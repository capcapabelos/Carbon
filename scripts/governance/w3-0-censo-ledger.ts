/**
 * W3·0 · EL CENSO DEL LEDGER — qué hay realmente abierto, y por qué no se cierra.
 *
 * Approach: docs/architecture/w3-idempotencia-ledger.md
 *
 * ⚠️ ESTO ES UN CENSO, NO UN GATE. No aprueba ni suspende: MIDE. Sale 0 salvo que
 * no se pueda preguntar — porque «no pude medir» sí es un fallo, y confundirlo con
 * «medí y salió bien» es el error que este repo tiene anotado como §12·1.
 *
 * Contesta las cuatro preguntas de las que depende el diseño de W3, y ninguna se
 * infiere de las otras:
 *
 *   1 · ¿QUÉ hay abierto? — tipo, edad, y QUIÉN lo escribió (`metadata.writer`).
 *       Sin esto, «10 colgadas» no dice si el problema es del editor o del ingest.
 *   2 · ¿Qué veredicto da `ratify` HOY? — el real, en dry-run. La hipótesis es que
 *       sale `unverifiable` sin llegar a preguntarle al catálogo, porque la txn se
 *       declara `attributable:false`.
 *   3 · ¿CASA el id? — se le pregunta al catálogo por `txn.id` SALTÁNDOSE la guarda
 *       de `ratify`. Es la única forma de distinguir «no se pudo verificar» de «se
 *       verificó y no está»: dos diagnósticos opuestos que hoy dan el mismo texto.
 *   4 · ¿Cuánto dura LA VENTANA? — el hueco entre el commit del motor y el asiento
 *       del ledger es lo que decide si «invertir el sentido» (D7) es aceptable.
 *       Se mide sobre las txn que SÍ se cerraron: `created_at → committed_at`.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/governance/w3-0-censo-ledger.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { getOperationStatus } from '../../lib/lakehouse/attribution-client';
import { ratifyTransaction } from '../../lib/compute/ratify';

interface Txn {
  id: string;
  dataset_id: string;
  type: string;
  status: string;
  created_at: string;
  committed_at: string | null;
  metadata: Record<string, unknown> | null;
}

const edadMin = (iso: string) => (Date.now() - new Date(iso).getTime()) / 60_000;

function fmtEdad(min: number): string {
  if (min < 60) return `${min.toFixed(0)} min`;
  if (min < 1440) return `${(min / 60).toFixed(1)} h`;
  return `${(min / 1440).toFixed(1)} d`;
}

/** El descriptor de un escritor, tal como lo dejó en el ledger. Sin inventar. */
function quien(m: Record<string, unknown> | null): string {
  const w = (m?.writer as string) ?? '—';
  const e = (m?.engine as string) ?? '—';
  const a = m?.attributable;
  return `writer=${w} engine=${e} attributable=${a === undefined ? 'AUSENTE' : String(a)}`;
}

async function main(): Promise<void> {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  W3·0 · CENSO DEL LEDGER');
  console.log('═══════════════════════════════════════════════════════════════\n');

  // ── 1 · QUÉ HAY ABIERTO ───────────────────────────────────────────────────
  const { data: abiertas, error: errAb } = await supabaseAdmin
    .from('dataset_transactions')
    .select('id, dataset_id, type, status, created_at, committed_at, metadata')
    .eq('status', 'open')
    .order('created_at', { ascending: true });
  if (errAb) throw new Error(`no se pudo leer la cola: ${errAb.message}`);

  const cola = (abiertas ?? []) as unknown as Txn[];
  console.log(`【1】 TRANSACCIONES \`open\`: ${cola.length}\n`);

  const porWriter = new Map<string, number>();
  for (const t of cola) {
    const w = (t.metadata?.writer as string) ?? '(sin writer)';
    porWriter.set(w, (porWriter.get(w) ?? 0) + 1);
  }
  for (const [w, n] of [...porWriter].sort((a, b) => b[1] - a[1])) {
    console.log(`     ${String(n).padStart(3)} × ${w}`);
  }
  console.log();
  for (const t of cola) {
    console.log(`     ${t.id.slice(0, 8)} ${t.type.padEnd(9)} ${fmtEdad(edadMin(t.created_at)).padStart(8)}  ds=${t.dataset_id.slice(0, 8)}`);
    console.log(`       ${quien(t.metadata)}`);
  }

  // ── 2 · EL VEREDICTO DE RATIFY, HOY ───────────────────────────────────────
  // Dry-run: el veredicto es REAL (pregunta de verdad cuando llega a preguntar),
  // pero no escribe. Es lo que haría el scheduler esta noche.
  console.log('\n【2】 EL VEREDICTO QUE `ratify` DA HOY (dry-run, veredicto real)\n');
  const veredictos = new Map<string, number>();
  for (const t of cola) {
    const r = await ratifyTransaction(
      { id: t.id, dataset_id: t.dataset_id, type: t.type, created_at: t.created_at, metadata: t.metadata },
      { dryRun: true },
    );
    veredictos.set(r.verdict, (veredictos.get(r.verdict) ?? 0) + 1);
    console.log(`     ${t.id.slice(0, 8)} → ${r.verdict}`);
    console.log(`       ${r.reason.slice(0, 160)}`);
  }
  console.log(`\n     resumen: ${JSON.stringify(Object.fromEntries(veredictos))}`);

  // ── 3 · ¿CASA EL ID? ──────────────────────────────────────────────────────
  // Se PREGUNTA al catálogo saltándose la guarda de `ratify`. Distingue:
  //   landed:false + tabla existe  → el id NO casa (la cara firmó con otro)
  //   landed:true                  → el id SÍ casa y `ratify` lo está tirando
  //   error                        → no se pudo preguntar (≠ las dos anteriores)
  console.log('\n【3】 ¿CASA `txn.id` CON LA FIRMA DEL SNAPSHOT? (pregunta directa al catálogo)\n');
  let casan = 0;
  let noCasan = 0;
  let noSePudo = 0;
  for (const t of cola) {
    try {
      const st = await getOperationStatus(t.dataset_id, t.id);
      if (st.landed) {
        casan++;
        console.log(`     ${t.id.slice(0, 8)} → ✅ CASA · snapshot=${st.snapshotId}`);
      } else {
        noCasan++;
        console.log(
          `     ${t.id.slice(0, 8)} → ❌ no casa · tabla_existe=${st.tableExists} snapshots=${st.snapshotCount ?? '?'} actual=${st.currentSnapshotId ?? '—'}`,
        );
      }
    } catch (err: any) {
      noSePudo++;
      console.log(`     ${t.id.slice(0, 8)} → ⚠️  no se pudo preguntar: ${String(err?.message ?? err).slice(0, 120)}`);
    }
  }
  console.log(`\n     casan=${casan} · no_casan=${noCasan} · no_se_pudo=${noSePudo}`);

  // ── 4 · LA VENTANA ────────────────────────────────────────────────────────
  // El hueco entre el commit del motor y el asiento del ledger. Se mide sobre lo
  // que SÍ cerró: `created_at → committed_at` es la cota SUPERIOR (incluye la
  // ejecución del DML), y una cota superior basta para decidir — si el techo ya
  // es aceptable, el hueco real lo es más.
  console.log('\n【4】 LA VENTANA — `created_at → committed_at` de lo que SÍ cerró\n');
  const { data: cerradas, error: errCe } = await supabaseAdmin
    .from('dataset_transactions')
    .select('id, dataset_id, type, status, created_at, committed_at, metadata')
    .eq('status', 'committed')
    .not('committed_at', 'is', null)
    .order('created_at', { ascending: false })
    .limit(200);
  if (errCe) throw new Error(`no se pudieron leer las cerradas: ${errCe.message}`);

  const cs = (cerradas ?? []) as unknown as Txn[];
  const porW = new Map<string, number[]>();
  for (const t of cs) {
    const ms = new Date(t.committed_at!).getTime() - new Date(t.created_at).getTime();
    if (!Number.isFinite(ms) || ms < 0) continue;
    const w = (t.metadata?.writer as string) ?? '(sin writer)';
    (porW.get(w) ?? porW.set(w, []).get(w)!).push(ms);
  }
  for (const [w, arr] of [...porW].sort((a, b) => b[1].length - a[1].length)) {
    arr.sort((a, b) => a - b);
    const p = (q: number) => arr[Math.min(arr.length - 1, Math.floor(arr.length * q))];
    console.log(
      `     ${String(arr.length).padStart(3)} × ${w.padEnd(22)} p50=${p(0.5)}ms p95=${p(0.95)}ms max=${arr[arr.length - 1]}ms`,
    );
  }

  // ── 5 · EL EDITOR, POST-W2 ────────────────────────────────────────────────
  // ¿Cuántas escrituras del editor hay ya, y qué declaran? Es lo que dice si el
  // ledger REFLEJA el cambio de motor de W2 o sigue describiendo el mundo viejo.
  console.log('\n【5】 LO QUE EL LEDGER DICE DE LAS ESCRITURAS DEL EDITOR\n');
  const editor = cs.filter((t) => (t.metadata?.writer as string) === 'sql-editor.dml');
  console.log(`     escrituras del editor entre las últimas ${cs.length} cerradas: ${editor.length}`);
  const decl = new Map<string, number>();
  for (const t of editor) {
    const k = `engine=${t.metadata?.engine} attributable=${t.metadata?.attributable}`;
    decl.set(k, (decl.get(k) ?? 0) + 1);
  }
  for (const [k, n] of decl) console.log(`     ${String(n).padStart(3)} × ${k}`);
  if (editor.length) {
    const u = editor[0];
    console.log(`\n     la más reciente: ${u.id.slice(0, 8)} · ${u.created_at} · ${quien(u.metadata)}`);
  }

  console.log('\n═══════════════════════════════════════════════════════════════');
  console.log('  censo terminado. No se ha escrito nada.');
  console.log('═══════════════════════════════════════════════════════════════');
}

main().catch((err) => {
  // No se pudo MEDIR. Es un fallo del censo, y sale distinto de «medí y todo bien».
  console.error('\n✗ el censo no pudo completarse:', err);
  process.exit(1);
});
