// scripts/warehouse/n4-1-consolidar-regimenes.ts
//
// ⭐⭐⭐ N·4·1 · CONSOLIDAR LOS REGÍMENES — dejar de arrastrar seis formas de nombrar.
//
//   # ensayo (no toca nada) — SIEMPRE primero
//   N4_DESTINO=prod npx dotenv -e .env.local -- npx tsx scripts/warehouse/n4-1-consolidar-regimenes.ts
//   # de verdad
//   N4_DESTINO=prod npx dotenv -e .env.local -- npx tsx scripts/warehouse/n4-1-consolidar-regimenes.ts --aplicar
//
// ── EL RÉGIMEN AL QUE SE VA ──────────────────────────────────────────────────
//
//     warehouse `w_<tenant>`  ›  namespace `{env}`  ›  tabla `ds_<hex>`
//       el inquilino, una vez     el entorno, una vez    la identidad física
//
// El inquilino **ya** es el warehouse (el `prefix` de Iceberg REST, que es donde el
// estándar pone la multi-tenencia: Polaris un catálogo por inquilino, Unity un
// metastore, Lakekeeper project→warehouse). Escribirlo otra vez dentro del namespace
// era decirlo dos veces.
//
// ── ⛔⛔ POR QUÉ EL DESTINO ES UN PARÁMETRO Y NO SE DERIVA DEL ENTORNO ────────
//
// La tentación es `environmentToken(process.env)`. **Sería un desastre silencioso**:
// este script se corre desde una máquina con `LAKEHOUSE_ENV=test`, así que derivarlo
// metería las 107 tablas de PRODUCCIÓN en el namespace de desarrollo — y el pin es
// permanente. Se exige `N4_DESTINO` explícito y se valida con la misma regla que acuña
// el namespace. Un destino que se adivina es un destino que algún día se adivina mal.
//
// ── ⭐ LA COMPENSACIÓN, POR TABLA ────────────────────────────────────────────
//
// Cada tabla son DOS escrituras en dos sistemas: el rename en el catálogo y el pin en
// Index. Si la segunda falla, la tabla existe donde Index no la busca — invisible, y
// no por estar rota. ⇒ **se deshace el rename** antes de seguir, y se para.
//
// ⚠️ Y si la vuelta atrás TAMBIÉN falla, se para gritando con la coordenada exacta:
// eso no se arregla adivinando, y seguir movimiento sobre un estado inconsistente es
// cómo un fallo de una tabla se convierte en un fallo de cien.

import supabaseAdmin from '../../lib/db/client';
import { upstreamBase, upstreamToken, upstreamPrefix } from '../../lib/governance/catalog-upstream';
import { tenantUpstreamPrefix } from '../../lib/storage/tenant-warehouse';
import { reconcileDropInIndex } from '../../lib/governance/table-materialise';

/** La misma regla que acuña el namespace: identificador en minúsculas, un solo nivel. */
const DESTINO_RE = /^[a-z][a-z0-9_]*$/;

const APLICAR = process.argv.includes('--aplicar');
/** ⭐ Los fantasmas se reconcilian APARTE y con su propia bandera: borrar filas
 *  no es mover tablas, y compartir bandera haría que quien sólo quiere
 *  consolidar borrase sin haberlo pedido. */
const RECONCILIAR = process.argv.includes('--reconciliar-fantasmas');
const DESTINO = (process.env.N4_DESTINO ?? '').trim();

const nsSegmentos = (ns: string): string[] => ns.split(/[.␟]/).filter(Boolean);
const nsUrl = (ns: string): string => nsSegmentos(ns).map(encodeURIComponent).join('%1F');
const fisicoDe = (id: string): string => `ds_${id.replace(/-/g, '')}`;

interface Fila { id: string; name: string; workspace_id: string; iceberg_namespace: string | null }

/**
 * Los FANTASMAS — filas de Index sin tabla detrás.
 *
 * ⛔⛔ **La duda no borra.** Aquí sólo llega lo que el catálogo NEGÓ con un 404 en el
 * censo; un fallo de transporte aborta la corrida antes, así que un corte de red no
 * puede convertir una tabla sana en una fila borrada.
 *
 * ⚠️ Y hay que hacerlo: mientras quede una fila fuera del régimen el trinquete se
 * queda en rojo para siempre, y un trinquete que siempre está rojo no vigila — se
 * ignora, que es peor que no tenerlo.
 */
async function reconciliarFantasmas(fantasmas: Fila[]): Promise<void> {
  if (!fantasmas.length) return;
  console.log(`
── fantasmas · ${fantasmas.length} fila(s) de Index sin tabla en el catálogo ──`);
  for (const f of fantasmas) console.log(`   ${f.name} (${f.id})  ns=«${f.iceberg_namespace}»`);
  if (!RECONCILIAR) {
    console.log('   (no se tocan. Añade `--reconciliar-fantasmas` para retirarlas de Index.)');
    return;
  }
  let n = 0;
  for (const f of fantasmas) {
    // `reconcileDropInIndex` borra la fila **y** el puntero del plano de Files:
    // dejarlo apuntaría a un dataset que ya no existe, que es el otro fantasma.
    if (await reconcileDropInIndex(f.id)) n++;
    else console.error(`   🛑 no se pudo retirar ${f.name} (${f.id})`);
  }
  console.log(`   ✅ ${n}/${fantasmas.length} retiradas de Index.`);
}

async function main() {
  if (!DESTINO || !DESTINO_RE.test(DESTINO)) {
    console.error(
      `⛔ Falta N4_DESTINO válido (recibido: ${JSON.stringify(DESTINO)}).\n` +
      '   Es OBLIGATORIO y explícito a propósito: derivarlo de LAKEHOUSE_ENV metería\n' +
      '   las tablas de producción en el namespace de la máquina que corre el script.\n' +
      '   Ejemplo:  N4_DESTINO=prod … --aplicar',
    );
    process.exit(2);
  }

  const base = upstreamBase();
  if (!base) { console.error('⛔ GRAVITINO_CATALOG_URI sin configurar'); process.exit(2); }
  const token = await upstreamToken();
  const cab = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const compartido = await upstreamPrefix();

  console.log('═'.repeat(78));
  console.log(`N·4·1 · consolidar regímenes → namespace «${DESTINO}»`);
  console.log(`        modo: ${APLICAR ? '⚠️  APLICAR (mueve de verdad)' : 'ENSAYO (no toca nada)'}`);
  console.log('═'.repeat(78));

  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, workspace_id, iceberg_namespace')
    .not('iceberg_namespace', 'is', null)
    .limit(5000);
  if (error) { console.error(`⛔ Index: ${error.message}`); process.exit(2); }

  // El prefijo de cada inquilino, resuelto UNA vez.
  const prefijoDe = new Map<string, string>();
  for (const ws of new Set((data ?? []).map(d => String((d as Fila).workspace_id)))) {
    prefijoDe.set(ws, (await tenantUpstreamPrefix(ws).catch(() => null)) ?? compartido);
  }

  // ── ① CENSO ANTES ──────────────────────────────────────────────────────────
  // ⛔⛔ TRES estados, no dos. Medido: dos corridas seguidas del censo dieron 107/3 y
  // 108/2 — un timeout de red se estaba contando como «fantasma». Un censo que no
  // distingue «no está» de «no pude preguntar» deja tablas atrás en silencio, que es
  // justo el fallo que esta migración no se puede permitir con 108 tablas.
  //
  // ⇒ un fallo de transporte es INDETERMINADO, se reintenta, y si sigue sin poder
  // saberse **se aborta**: mover un conjunto que no se ha podido censar entero es
  // moverlo a ciegas.
  const vivas: Array<Fila & { pref: string }> = [];
  const fantasmas: Fila[] = [];
  const indeterminadas: Array<{ d: Fila; motivo: string }> = [];
  for (const d of (data ?? []) as unknown as Fila[]) {
    const pref = prefijoDe.get(String(d.workspace_id))!;
    const url = `${base}/v1/${pref}/namespaces/${nsUrl(d.iceberg_namespace!)}/tables/${fisicoDe(d.id)}`;
    let estado: 'viva' | 'fantasma' | null = null;
    let ultimo = '';
    for (let intento = 0; intento < 3 && estado === null; intento++) {
      try {
        const r = await fetch(url, { headers: cab, signal: AbortSignal.timeout(30_000) });
        if (r.ok) estado = 'viva';
        else if (r.status === 404) estado = 'fantasma';
        else ultimo = `HTTP ${r.status}`;           // 5xx ⇒ no se sabe: se reintenta
      } catch (e) {
        ultimo = (e as Error).message;              // red ⇒ tampoco se sabe
      }
    }
    if (estado === 'viva') vivas.push({ ...d, pref });
    else if (estado === 'fantasma') fantasmas.push(d);
    else indeterminadas.push({ d, motivo: ultimo });
  }
  if (indeterminadas.length) {
    console.error(`
⛔ PARADA · ${indeterminadas.length} tabla(s) que el catálogo no pudo confirmar ni negar:`);
    for (const { d, motivo } of indeterminadas.slice(0, 10)) console.error(`   ${d.name} (${d.id}) — ${motivo}`);
    console.error('   No se mueve nada: un censo incompleto no autoriza una migración.');
    process.exit(1);
  }
  const aMover = vivas.filter(v => v.iceberg_namespace !== DESTINO);
  const yaEstan = vivas.length - aMover.length;

  console.log(`\nCENSO ANTES: ${vivas.length} vivas · ${fantasmas.length} fantasmas · ${yaEstan} ya en «${DESTINO}»`);
  const porNs = new Map<string, number>();
  for (const v of aMover) porNs.set(v.iceberg_namespace!, (porNs.get(v.iceberg_namespace!) ?? 0) + 1);
  for (const [ns, n] of [...porNs].sort((a, b) => b[1] - a[1])) console.log(`   ${ns.padEnd(44)} ${n}`);
  console.log(`\n   A MOVER: ${aMover.length}`);
  if (!aMover.length) {
    console.log('\n🏁 Nada que mover: el régimen ya está consolidado.');
    await reconciliarFantasmas(fantasmas);
    return;
  }

  if (!APLICAR) {
    console.log('\n(ensayo — no se ha tocado nada. Añade `--aplicar` para ejecutarlo.)');
    return;
  }

  // ── ② EL NAMESPACE DESTINO, en cada warehouse implicado ────────────────────
  //
  // ⚠️ Crear un namespace que ya existe devuelve 409, y eso NO es un fallo: hace
  // falta que exista, no haberlo creado nosotros. Distinguirlo evita que una segunda
  // corrida —que es un estado normal— parezca un error.
  for (const pref of new Set(aMover.map(v => v.pref))) {
    const r = await fetch(`${base}/v1/${pref}/namespaces`, {
      method: 'POST', headers: cab, body: JSON.stringify({ namespace: [DESTINO] }),
      signal: AbortSignal.timeout(20_000),
    });
    console.log(`   namespace «${DESTINO}» en «${pref}» → ${r.status}${r.status === 409 ? ' (ya existía)' : ''}`);
    if (!r.ok && r.status !== 409) {
      console.error(`⛔ no se pudo asegurar el namespace destino: ${(await r.text()).slice(0, 200)}`);
      process.exit(1);
    }
  }

  // ── ③ MOVER, con compensación por tabla ────────────────────────────────────
  console.log('\n── moviendo ──');
  let movidas = 0;
  for (const v of aMover) {
    const fisico = fisicoDe(v.id);
    const origen = nsSegmentos(v.iceberg_namespace!);

    const rn = await fetch(`${base}/v1/${v.pref}/tables/rename`, {
      method: 'POST', headers: cab,
      body: JSON.stringify({
        source: { namespace: origen, name: fisico },
        destination: { namespace: [DESTINO], name: fisico },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!rn.ok) {
      console.error(`⛔ PARADA · rename falló en «${v.name}» (${v.id}): ${rn.status} ${(await rn.text()).slice(0, 200)}`);
      console.error(`   Movidas hasta aquí: ${movidas}. El resto sigue donde estaba: nada quedó a medias.`);
      process.exit(1);
    }

    const { error: eUpd } = await supabaseAdmin
      .from('datasets').update({ iceberg_namespace: DESTINO }).eq('id', v.id);
    if (eUpd) {
      // ⭐ La compensación: el catálogo movió y el pin no. Se deshace ANTES de seguir.
      const vuelta = await fetch(`${base}/v1/${v.pref}/tables/rename`, {
        method: 'POST', headers: cab,
        body: JSON.stringify({
          source: { namespace: [DESTINO], name: fisico },
          destination: { namespace: origen, name: fisico },
        }),
        signal: AbortSignal.timeout(30_000),
      });
      console.error(`⛔ PARADA · Index no aceptó el pin de «${v.name}»: ${eUpd.message}`);
      console.error(vuelta.ok
        ? '   ✅ rename deshecho: la tabla vuelve a estar donde Index la busca.'
        : `   🛑🛑 Y LA VUELTA ATRÁS TAMBIÉN FALLÓ (${vuelta.status}). La tabla ${fisico} está en ` +
          `«${DESTINO}» de «${v.pref}» y el pin dice «${v.iceberg_namespace}». Hay que arreglarlo a mano.`);
      process.exit(1);
    }

    movidas++;
    if (movidas % 10 === 0 || movidas === aMover.length) console.log(`   ${movidas}/${aMover.length}`);
  }

  // ── ④ CENSO DESPUÉS — se vuelve a PREGUNTAR, no se deduce del bucle ────────
  //
  // ⚠️ «El bucle no dio error» no es un censo: es exactamente la clase de éxito
  // declarado que este repo lleva pagando. Se comprueba tabla a tabla en el destino.
  console.log('\n── censo DESPUÉS (preguntando al catálogo, no al bucle) ──');
  let confirmadas = 0;
  const perdidas: string[] = [];
  for (const v of aMover) {
    const url = `${base}/v1/${v.pref}/namespaces/${encodeURIComponent(DESTINO)}/tables/${fisicoDe(v.id)}`;
    const r = await fetch(url, { headers: cab, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (r?.ok) confirmadas++; else perdidas.push(`${v.name} (${v.id})`);
  }
  console.log(`   ${confirmadas}/${aMover.length} confirmadas en «${DESTINO}»`);
  if (perdidas.length) {
    console.error(`⛔ NO encontradas en el destino: ${perdidas.slice(0, 10).join(', ')}${perdidas.length > 10 ? '…' : ''}`);
    process.exit(1);
  }
  console.log(`\n🏁 CONSOLIDADO · ${confirmadas} tablas en «${DESTINO}». Regímenes vivos: 1.`);
  await reconciliarFantasmas(fantasmas);
}

main().catch(e => { console.error(e); process.exit(2); });
