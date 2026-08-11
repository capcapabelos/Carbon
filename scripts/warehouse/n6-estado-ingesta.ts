/**
 * ¿Qué le pasó a lo que el usuario acaba de sincronizar? — y ¿hay homónimos?
 *
 *   npx dotenv -e .env.local -- npx tsx scripts/warehouse/n6-estado-ingesta.ts
 *
 * Tres preguntas de una vez, porque se responden con la misma lectura:
 *   ① ¿con qué namespace nació lo ingerido? (¿espejo o opaco?)
 *   ② ¿existe la tabla físicamente, y dónde?
 *   ③ ⭐ ¿hay OTROS datasets con el mismo nombre en otras coordenadas?
 */
import supabaseAdmin from '../../lib/db/client';
import { datasetTableName } from '../../lib/warehouse/query/fqn';
import { listarNamespacesFisicos, existeTablaFisica } from '../governance/n3-lib';

const NOMBRES = (process.env.N6_TABLAS ?? 'observatorios,order_items').split(',').map((s) => s.trim());

async function main() {
  console.log('\n⭐ Estado de lo recién ingerido\n');

  const nss = await listarNamespacesFisicos().catch(() => [] as string[][]);
  const fisicos = new Set(nss.map((n) => n.join('.')));

  for (const nombre of NOMBRES) {
    const { data } = (await supabaseAdmin
      .from('datasets')
      .select('id, name, iceberg_namespace, schema_id, row_count, service, created_at')
      .eq('name', nombre)
      .order('created_at', { ascending: false })) as any;

    console.log(`  ── \`${nombre}\` · ${(data ?? []).length} dataset(s) con ese nombre ──`);
    if (!(data ?? []).length) { console.log('     (ninguno)\n'); continue; }

    for (const d of data) {
      // La coordenada LÓGICA sale de la jerarquía, no del namespace: desde N·3 son
      // cosas distintas y confundirlas es justo lo que este censo viene a deshacer.
      let coord = '(sin schema_id)';
      if (d.schema_id) {
        const { data: s } = (await supabaseAdmin
          .from('schemas').select('name, catalogs(name)').eq('id', d.schema_id).maybeSingle()) as any;
        const c = Array.isArray(s?.catalogs) ? s.catalogs[0]?.name : s?.catalogs?.name;
        coord = `${c ?? '?'}.${s?.name ?? '?'}`;
      }
      const ns = d.iceberg_namespace;
      const opaco = typeof ns === 'string' && /^[a-z][a-z0-9_]*\.w_[0-9a-f]{32}$/.test(ns);
      const fisico = datasetTableName(d.id);
      const existe = ns ? await existeTablaFisica(ns, fisico).catch(() => false) : false;

      console.log(`     coordenada LÓGICA : ${coord}`);
      console.log(`     namespace FÍSICO  : ${JSON.stringify(ns)}   ${opaco ? '⭐ OPACO (régimen nuevo)' : '⚠️ ESPEJO (régimen viejo)'}`);
      console.log(`     ¿el ns existe?    : ${ns && fisicos.has(ns) ? 'sí ✅' : 'NO ⛔'}`);
      console.log(`     ¿la tabla existe? : ${existe ? 'sí ✅' : 'NO ⛔'}   (${fisico})`);
      console.log(`     filas / origen    : ${d.row_count ?? '?'} · ${d.service ?? '?'}`);
      console.log('');
    }
  }

  // ③ el censo de homónimos, que es la pregunta de fondo
  const { data: todos } = (await supabaseAdmin
    .from('datasets').select('name, workspace_id').limit(2000)) as any;
  const porNombre = new Map<string, number>();
  for (const d of todos ?? []) {
    const k = `${d.workspace_id}::${String(d.name).toLowerCase()}`;
    porNombre.set(k, (porNombre.get(k) ?? 0) + 1);
  }
  const colisiones = [...porNombre].filter(([, n]) => n > 1);
  console.log(`  ── ③ homónimos DENTRO de un mismo workspace: ${colisiones.length} ──`);
  for (const [k, n] of colisiones.slice(0, 15)) {
    console.log(`     ${n}×  ${k.split('::')[1]}`);
  }
  console.log('');
}

main().catch((e) => { console.error(e); process.exit(2); });
