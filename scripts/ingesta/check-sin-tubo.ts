#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ C·6 · EL TRINQUETE DEL TUBO — que la ingesta no vuelva por debajo de la puerta
//
//   npm run check:sin-tubo        (en frío, sin red ni base)
//
// ── QUÉ VIGILA ──────────────────────────────────────────────────────────────
//
// El tubo (polling workers + motor CDC + `warehouse-writer`) quedó SUPRIMIDO en C·6:
// la ingesta entra por la puerta como una escritura más. Pero un camino retirado
// vuelve con una facilidad asombrosa —basta un `import` «temporal», un worker que
// alguien re-registra para depurar, o una llamada al writer «mientras tanto»—.
//
// ⚠️ Y aquí volver no es un bug corriente: el camino del tubo **está roto** (pide a
// Lakekeeper un warehouse por inquilino que ya no existe), así que reactivarlo no
// ingiere — **produce fantasmas**: filas de Index sin tabla detrás, que ocupan el
// nombre y le enseñan al usuario un dataset vacío como si hubiera funcionado.
//
// ── LO QUE PROHÍBE, Y DÓNDE ─────────────────────────────────────────────────
//
//   ① que el LANZADOR de workers vuelva a arrancar el tubo;
//   ② que el camino del PRODUCTO (la cara, la puerta, el cómputo) importe el tubo;
//   ③ que el camino de la ingesta llame al `warehouse-writer`.
//
// ⚠️ **NO prohíbe que el código del tubo exista.** Borrar 11.839 líneas es otra
// entrega, y un trinquete que exigiera el borrado obligaría a desactivarlo hasta que
// se hiciera — y un trinquete desactivado no vigila nada. Lo que se vigila es que
// **no sea ALCANZABLE**, que es lo que de verdad hace daño.
// ═══════════════════════════════════════════════════════════════════

import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

/**
 * El tubo, por dónde vive.
 *
 * ⚠️ **`lib/triggers/polling-*` NO es el tubo**, aunque se llame igual: es la cola
 * `trigger-polling` de los **workflows del canvas**, y no toca `datasets` ni el
 * writer (cero referencias, medido). Meterlo aquí daba un falso positivo sobre
 * `canvas-workflows/[id]/activate` — y, peor, **inflaba el censo del tubo en 27
 * ficheros y 2.348 líneas** que son de otra funcionalidad.
 *
 * ⭐ `lib/queues/polling-definitions` SÍ lo es: declara las colas de ingesta
 * (mysql, oracle, dynamodb, s3, azure, excel, hubspot…).
 */
const TUBO = /lib\/workers\/(polling|cdc)|lib\/queues\/polling-definitions/;

/** Los ficheros que NO pueden alcanzarlo. */
const CAMINO_DEL_PRODUCTO = /^(app\/|lib\/(compute|governance|lakehouse|warehouse)\/)/;

/** El lanzador: puede mencionar el tubo en comentarios, pero no importarlo. */
const LANZADOR = 'scripts/start-workers.ts';

interface Falla { fichero: string; linea: number; texto: string; que: string }

function ficheros(): string[] {
  return execSync('git ls-files', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split(/\r?\n/)
    .map((f) => f.trim())
    .filter((f) => f && /\.tsx?$/.test(f) && !/\.test\.|__tests__/.test(f));
}

/** ⚠️ Sólo líneas de IMPORT, no cualquier mención: el propio texto de esta regla
 *  —y los comentarios que explican la supresión— nombran el tubo a propósito, y un
 *  trinquete que se disparara con ellos sería imposible de documentar. */
const ES_IMPORT = /^\s*(import\s|export\s+.*\sfrom\s|.*\brequire\s*\()/;

/**
 * ⭐⭐ `import type` NO cuenta, y la distinción es la que hace útil este trinquete.
 *
 * Un import de tipos **se borra al compilar**: no arrastra código, no arranca nada y
 * no puede ejecutar una ingesta. Contarlo daba 3 falsos positivos sobre ficheros que
 * sólo reutilizan una FORMA (`PartitionPlan`, `PartitionOutcome`).
 *
 * ⚠️ Y prohibirlos tendría un coste peor que el falso positivo: obligaría a duplicar
 * esos tipos para pasar el trinquete — empeorar el código para complacer al
 * vigilante. Lo que hace daño es el código EJECUTABLE alcanzable.
 */
const ES_SOLO_TIPO = /^\s*(import|export)\s+type\s/;

function main(): void {
  const fallas: Falla[] = [];

  for (const f of ficheros()) {
    let contenido: string;
    try { contenido = readFileSync(f, 'utf8'); } catch { continue; }
    const lineas = contenido.split(/\r?\n/);

    for (let i = 0; i < lineas.length; i++) {
      const ln = lineas[i]!;
      if (!ES_IMPORT.test(ln) || ES_SOLO_TIPO.test(ln)) continue;

      // ① y ② · ¿alcanza el tubo desde donde no debe?
      if (TUBO.test(ln)) {
        if (f === LANZADOR) {
          fallas.push({ fichero: f, linea: i + 1, texto: ln.trim(),
            que: 'el LANZADOR vuelve a importar el tubo — arrancarlo produce fantasmas, no ingesta' });
        } else if (CAMINO_DEL_PRODUCTO.test(f)) {
          fallas.push({ fichero: f, linea: i + 1, texto: ln.trim(),
            que: 'el camino del PRODUCTO importa el tubo — la ingesta entra por la puerta' });
        }
      }

      // ③ · el writer, desde el camino del producto
      if (/warehouse-writer|WAREHOUSE_WRITER_URL/.test(ln) && CAMINO_DEL_PRODUCTO.test(f)) {
        fallas.push({ fichero: f, linea: i + 1, texto: ln.trim(),
          que: 'el camino del producto llama al `warehouse-writer` — es la causa de que la ingesta esté rota' });
      }
    }
  }

  console.log(`trinquete del tubo · ${ficheros().length} ficheros mirados\n`);

  if (fallas.length) {
    console.error(`⛔ ${fallas.length} vía(s) por las que el tubo vuelve a ser alcanzable:\n`);
    for (const x of fallas) {
      console.error(`   ${x.fichero}:${x.linea}`);
      console.error(`      ${x.texto}`);
      console.error(`      ⇒ ${x.que}\n`);
    }
    console.error('   La ingesta entra por la puerta:');
    console.error('     CREATE CONNECTION … · SHOW TABLES IN <conn> ·');
    console.error('     CREATE TABLE t AS SELECT * FROM <conn>.… · CREATE TABLE t LIKE <conn>.…');
    console.error('   Censo: docs/architecture/ingesta-c6-medida-del-tubo.md');
    process.exit(1);
  }

  console.log('✅ el tubo NO es alcanzable ni desde el lanzador ni desde el camino del producto.');
  console.log('   (su código sigue en el árbol: borrarlo es otra entrega, y este trinquete');
  console.log('    vigila lo que hace daño — que se pueda VOLVER a llamar.)');
}

main();
