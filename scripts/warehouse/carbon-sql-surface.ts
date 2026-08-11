/**
 * ⭐⭐ C4 · LA SUPERFICIE PUBLICADA DE CARBON SQL — se GENERA, nunca se escribe.
 *
 *   npx tsx scripts/warehouse/carbon-sql-surface.ts              # regenera
 *   npx tsx scripts/warehouse/carbon-sql-surface.ts --trinquete  # 1 si el doc no casa
 *
 * ── POR QUÉ GENERADA, Y POR QUÉ EN FRÍO ──────────────────────────────────────
 *
 * Una superficie escrita a mano envejece: es la lección que M1 y M3 ya pagaron en este
 * repo («la matriz de capacidades se GENERA, nunca se escribe a mano»). Lo que se
 * publica sale de:
 *
 *   · el CONTRATO declarado          `lib/warehouse/carbon-sql-contract.ts`
 *   · el corpus de LECTURA           `lib/compute/read-probes.ts`      (C2 · 114 sondas)
 *   · el corpus de ESCRITURA         `lib/compute/write-probes.ts`     (C3 ·  16 sondas)
 *   · las divergencias de dialecto   `lib/compute/dialect-divergence.ts`
 *
 * **Corre EN FRÍO**: sin red, sin BD, sin motor. Eso es lo que permite que el trinquete
 * viva en CI y que cualquiera pueda leer el contrato sin levantar el cluster.
 *
 * ⚠️ Y por eso NO lleva fecha de generación: un timestamp haría que el doc cambiara en
 * cada corrida y el trinquete no podría distinguir «cambió el contrato» de «se
 * regeneró». La versión la da `BUNDLE`.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  VERSION, BUNDLE, MOTOR, INTERRUPTORES, CITADO,
  VERBOS_DENTRO, VERBOS_FUERA, LIMITES, NAMESPACE_POR_DEFECTO,
} from '../../lib/warehouse/carbon-sql-contract';
import { READ_PROBES, DIVERGENCIAS_LECTURA_CONOCIDAS } from '../../lib/compute/read-probes';
import { WRITE_PROBES, DIVERGENCIAS_CONOCIDAS } from '../../lib/compute/write-probes';
import { DIVERGENCES } from '../../lib/compute/dialect-divergence';

const DESTINO = `docs/warehouse-sql/carbon-sql-contract-${VERSION}.md`;
const TRINQUETE = process.argv.includes('--trinquete');

const cuenta = <T extends { eje: string }>(ps: T[]) => {
  const m = new Map<string, number>();
  for (const p of ps) m.set(p.eje, (m.get(p.eje) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
};

function generar(): string {
  const L: string[] = [];
  const w = (s = '') => L.push(s);

  w(`# Carbon SQL ${VERSION} — el contrato`);
  w();
  w('> ⚠️ **ESTE DOCUMENTO SE GENERA.** No lo edites: los cambios se pierden en la');
  w('> siguiente corrida. La fuente es `lib/warehouse/carbon-sql-contract.ts` y los dos');
  w('> corpus. Para regenerarlo: `npx tsx scripts/warehouse/carbon-sql-surface.ts`.');
  w('>');
  w(`> **Bundle de comportamiento vigente: \`${BUNDLE}\`.**`);
  w();
  w('**Carbon SQL es un dialecto HEREDADO, no inventado.** Es Spark SQL con ANSI, y lo');
  w('que este documento hace es **declararlo con precisión** —motor, versión,');
  w('interruptores— y publicar **dónde no se comporta como cabría esperar**. Un dialecto');
  w('que sólo dice «Spark SQL» no es un contrato: es un puntero a lo que el motor haga hoy.');
  w();
  w('---');
  w();

  // ── 1 · el pinneo ─────────────────────────────────────────────────────────
  w('## 1 · El pinneo');
  w();
  w(`**${MOTOR.producto} ${MOTOR.version}**, con estos valores. Los marcados 🔴 son`);
  w('**semánticos**: si cambian, la misma sentencia puede significar otra cosa.');
  w();
  w('| | Clave | Valor | Gobierna |');
  w('|---|---|---|---|');
  for (const i of INTERRUPTORES) {
    w(`| ${i.semantico ? '🔴' : '⚪'} | \`${i.clave}\` | \`${i.valor}\` | ${i.gobierna} |`);
  }
  w();
  w('⇒ Verificado contra el motor vivo por `scripts/bridge/c0-pinneo.ts`. **Una deriva');
  w('entre esta tabla y el motor es un cambio de comportamiento no anunciado** (ver §7).');
  w();

  // ── 2 · el citado ─────────────────────────────────────────────────────────
  w('## 2 · Cómo se citan las cosas');
  w();
  w('| | |');
  w('|---|---|');
  w(`| **Identificador** | ${CITADO.identificador} |`);
  w(`| **Literal de cadena** | ${CITADO.literal} |`);
  w();
  w(CITADO.advertencia);
  w();

  // ── 3 · verbos ────────────────────────────────────────────────────────────
  w('## 3 · Los verbos');
  w();
  w('### Dentro del contrato');
  w();
  w('| Verbo | Desde | |');
  w('|---|---|---|');
  for (const v of VERBOS_DENTRO) w(`| \`${v.verbo}\` | ${v.desde} | ${v.nota ?? ''} |`);
  w();
  w('### Fuera — cada uno con su motivo');
  w();
  w('| Qué | Por qué no está |');
  w('|---|---|');
  for (const v of VERBOS_FUERA) w(`| \`${v.verbo}\` | ${v.motivo} |`);
  w();

  // ── 3·bis · el namespace por defecto ──────────────────────────────────────
  w('## 3·bis · El namespace por defecto — qué es y qué **no** es');
  w();
  w('> **No te obliga a vivir en un solo catálogo.** Es una **cadena de fallback** para');
  w('> los nombres SIN cualificar, no una restricción: la coordenada completa');
  w('> (`catalogo.esquema.tabla`) funciona siempre, apunte a donde apunte el default.');
  w();
  w('Es como funciona la referencia: Databricks resuelve `USE CATALOG` (sesión) → config');
  w('del cluster → **default del workspace**; Snowflake lo lleva como propiedad **del');
  w('usuario** (`ALTER USER … SET DEFAULT_NAMESPACE = db.schema`).');
  w();
  w('⚠️ Y son **DOS defaults distintos**, que conviene no confundir:');
  w();
  w('| | Qué decide | Cuándo |');
  w('|---|---|---|');
  w('| **colocación** | dónde nace un dataset al que nadie dio coordenada | al escribir |');
  w('| **resolución** | qué significa un nombre pelado | al leer |');
  w();
  w(`Resolución hoy: **\`${NAMESPACE_POR_DEFECTO.resolucion}\`**`
    + (NAMESPACE_POR_DEFECTO.transitorio
      ? ' — ⚠️ **declarado TRANSITORIO**: es un valor global y debe pasar a ser **por workspace**, como el *workspace default catalog* de Databricks. Vale mientras haya un solo inquilino con datos; decirlo evita que se fosilice como constante.'
      : '.'));
  w();

  // ── 4 · límites ───────────────────────────────────────────────────────────
  w('## 4 · Los límites, y dónde viven en el código');
  w();
  w('| Qué | Valor | Dónde |');
  w('|---|---|---|');
  for (const l of LIMITES) w(`| ${l.que} | **${l.valor}** | \`${l.donde}\` |`);
  w();

  // ── 5 · LAS QUE NO AVISAN ─────────────────────────────────────────────────
  w('## 5 · ⛔ Divergencias que **NO dan error**');
  w();
  w('Van primero a propósito: son las que devuelven un resultado distinto sin que nada');
  w('falle, y por tanto las únicas que un usuario no puede descubrir por su cuenta.');
  w();
  const silenciosas = [
    ...Object.entries(DIVERGENCIAS_CONOCIDAS).map(([id, t]) => ({ id, t, plano: 'ESCRITURA' })),
    ...Object.entries(DIVERGENCIAS_LECTURA_CONOCIDAS).map(([id, t]) => ({ id, t, plano: 'LECTURA' })),
  ];
  if (silenciosas.length === 0) w('_Ninguna conocida._');
  for (const d of silenciosas) {
    w(`### \`${d.id}\` · plano de ${d.plano}`);
    w();
    w(d.t.replace(/\s+/g, ' '));
    w();
  }

  // ── 6 · dialecto y capacidad ──────────────────────────────────────────────
  w('## 6 · Divergencias de dialecto y de capacidad');
  w();
  w('Éstas **sí** se delatan solas (la query no corre), salvo las marcadas `semantica`.');
  w('Se publican para que nadie las descubra en producción.');
  w();
  w('| Función | Clase | Se escribía así | En Carbon SQL | Qué se hace |');
  w('|---|---|---|---|---|');
  for (const d of [...DIVERGENCES].sort((a, b) => (a.kind === 'semantica' ? -1 : 1))) {
    const marca = d.kind === 'semantica' ? '⛔ **semantica**' : d.kind;
    w(`| \`${d.feature}\` | ${marca} | \`${d.duckdb}\` | ${d.spark ? `\`${d.spark}\`` : '— no existe'} | ${d.resolution} |`);
  }
  w();

  // ── 7 · cómo se verifica ──────────────────────────────────────────────────
  w('## 7 · Cómo se verifica este contrato');
  w();
  w('No se verifica leyéndolo. Se verifica corriéndolo:');
  w();
  w('| Gate | Contesta |');
  w('|---|---|');
  w('| `scripts/bridge/c0-pinneo.ts` | ¿el motor sigue teniendo los valores de §1? |');
  w('| `scripts/bridge/c2-corpus-lectura.ts` | ¿la LECTURA hace lo que el contrato dice? |');
  w('| `scripts/bridge/c3-corpus-escritura.ts` | ¿la ESCRITURA hace lo que el contrato dice? |');
  w('| `scripts/bridge/c3-0-gate-rollback.ts` | ¿el corpus puede deshacerse sin `DROP`? |');
  w('| `scripts/bridge/c1-gate-citado.ts` | ¿el plan emite SQL que el motor parsea? |');
  w('| `npm run check:carbon-sql-contract` | ¿este documento casa con el código? (en frío) |');
  w();
  w('### Cobertura de los corpus');
  w();
  w(`**Lectura — ${READ_PROBES.length} sondas · ${cuenta(READ_PROBES).length} ejes**`);
  w();
  w('| Eje | Sondas |');
  w('|---|---|');
  for (const [e, n] of cuenta(READ_PROBES)) w(`| ${e} | ${n} |`);
  w();
  w(`**Escritura — ${WRITE_PROBES.length} sondas · ${cuenta(WRITE_PROBES).length} ejes**`);
  w();
  w('| Eje | Sondas |');
  w('|---|---|');
  for (const [e, n] of cuenta(WRITE_PROBES)) w(`| ${e} | ${n} |`);
  w();
  const prov = [...READ_PROBES, ...WRITE_PROBES].filter((p) => p.confianza === 'provisional');
  w(`⚠️ **Esperados todavía \`provisional\`: ${prov.length}.** Un esperado provisional no`);
  w('acusa al motor cuando discrepa: pide que alguien lo autorice. Se declara el número');
  w('porque es la medida honesta de cuánto de este contrato está **verificado** frente a');
  w('cuánto está **supuesto**.');
  if (prov.length) {
    w();
    for (const p of prov) w(`- \`${p.id}\``);
  }
  w();
  w('### ⚠️ Lo que los corpus NO cubren');
  w();
  w('- **Concurrencia**: dos escrituras simultáneas sobre la misma tabla no se prueban.');
  w('- **El oráculo de gobierno** (ledger) no se ejerce sonda a sonda; lo cubre');
  w('  `w3-c-gate-atribucion.ts` aparte.');
  w('- **Volumen**: todas las sondas son pequeñas. Nada dice qué pasa con millones de filas.');
  w();

  // ── 8 · política de cambio ────────────────────────────────────────────────
  w('## 8 · Política de cambio de comportamiento');
  w();
  w(`El bundle vigente es **\`${BUNDLE}\`**. Un cambio en el motor o en cualquier valor`);
  w('🔴 de §1 **es un cambio de comportamiento** y entra con nombre, no con un despliegue');
  w('silencioso. Ver `docs/architecture/carbon-sql-contract-approach.md` §4·4.');
  w();
  w('⚠️ **Límite declarado:** la ventana de prueba/opt-out al estilo Snowflake exige');
  w('correr **dos versiones del motor a la vez**, y hoy la cuota del cluster no da');
  w('(`CPUS_ALL_REGIONS = 12`). Se declara la política —que es lo que evita el cambio');
  w('silencioso— y la ventana llega con la cuota. Se dice en vez de prometerla.');
  w();

  return L.join('\n') + '\n';
}

const contenido = generar();

/** Las filas 🔴 (semánticas) del §1, que son las que definen QUÉ SIGNIFICA una query. */
const filasSemanticas = (md: string) => md.split('\n').filter((l) => l.startsWith('| 🔴 |')).join('\n');
const bundleDe = (md: string) => md.match(/Bundle de comportamiento vigente: `([^`]+)`/)?.[1] ?? '';

if (TRINQUETE) {
  let actual = '';
  try { actual = readFileSync(DESTINO, 'utf8'); } catch { /* no existe */ }

  // ── C5 · EL GUARDA DEL BUNDLE ─────────────────────────────────────────────
  //
  // Un diff cualquiera es «regenera y ya». Pero si lo que cambió es un valor
  // SEMÁNTICO —de los que hacen que la misma sentencia signifique otra cosa— y el
  // bundle sigue siendo el mismo, eso es exactamente el **cambio silencioso** que la
  // política existe para impedir. Se distingue, y se dice por qué.
  if (actual && filasSemanticas(actual) !== filasSemanticas(contenido) && bundleDe(actual) === BUNDLE) {
    console.error(`⛔⛔ CAMBIO DE COMPORTAMIENTO SIN BUNDLE NUEVO (sigue en \`${BUNDLE}\`).`);
    console.error('   Cambió un valor SEMÁNTICO del pinneo: la misma sentencia puede');
    console.error('   significar otra cosa, y eso no entra en silencio.');
    console.error('   ⇒ sube `BUNDLE` en lib/warehouse/carbon-sql-contract.ts y regenera.');
    process.exit(1);
  }

  if (actual !== contenido) {
    console.error(`⛔ ${DESTINO} NO casa con el código.`);
    console.error('   El contrato cambió y la superficie no se regeneró (o al revés).');
    console.error('   Arreglo: npx tsx scripts/warehouse/carbon-sql-surface.ts');
    process.exit(1);
  }
  console.log(`✅ ${DESTINO} casa con el código · bundle ${BUNDLE}.`);
  process.exit(0);
}

mkdirSync(dirname(DESTINO), { recursive: true });
writeFileSync(DESTINO, contenido, 'utf8');
console.log(`✅ generado ${DESTINO} (${contenido.split('\n').length} líneas · bundle ${BUNDLE})`);
