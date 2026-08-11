#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ N·4 · EL TRINQUETE DEL ESPEJO — que la fórmula no vuelva
//
//   npm run check:sin-espejo        (en frío, sin red)
//
// ── QUÉ VIGILA ──────────────────────────────────────────────────────────────
//
// El namespace físico ya NO se deriva de la taxonomía. Pero una fórmula retirada
// vuelve con una facilidad asombrosa: basta un `?? ns`, un `catalog.slug + '.' +
// schema.slug` en un sitio nuevo, o un fallback «por si acaso» en una revisión futura.
//
// ⚠️ Y aquí el descuido no es un bug corriente: `datasets.iceberg_namespace` se PINEA
// al commitear, así que una tabla acuñada con el espejo lo lleva **para siempre**, y
// deshacerlo es copiar bytes. Por eso esto es un trinquete y no una nota en un doc.
//
// ── LO QUE PROHÍBE, Y DÓNDE ─────────────────────────────────────────────────
//
// En los caminos de NACIMIENTO de una tabla —los únicos que eligen namespace—:
//   ① componer un namespace a partir de slugs de catálogo/esquema;
//   ② caer al namespace que mandó el motor cuando no hay régimen opaco.
//
// ⚠️ NO prohíbe leer la taxonomía: `schemaIdFromNamespace` la usa para resolver la
// coordenada LÓGICA, y eso es correcto y necesario (N·5 depende de ello). Lo que se
// prohíbe es **usarla para decidir dónde viven los bytes**. Un trinquete que confunde
// las dos cosas obliga a desactivarlo, y un trinquete desactivado no vigila nada.
// ═══════════════════════════════════════════════════════════════════

import { readFileSync } from 'node:fs';

/** Los ficheros que DECIDEN el namespace físico de una tabla nueva. */
const CAMINOS_DE_NACIMIENTO = [
  'lib/lakehouse/iceberg-native-write.ts',
  'lib/governance/table-materialise.ts',
];

interface Prohibido { patron: RegExp; que: string }

const PROHIBIDO: Prohibido[] = [
  {
    // `${catalogSlug}.${schemaSlug}` y sus variantes — la fórmula literal.
    patron: /\$\{\s*\w*[Cc]atalog\w*\s*\}\s*\.\s*\$\{\s*\w*[Ss]chema\w*\s*\}/,
    que: 'compone el namespace con los slugs de catálogo y esquema (el ESPEJO)',
  },
  {
    // `select('slug, catalogs(slug)')` — la lectura que sólo servía para el espejo.
    patron: /catalogs\s*\(\s*slug\s*\)/,
    que: 'lee los slugs de la taxonomía en un camino de nacimiento',
  },
  {
    // `opaqueNamespaceFor(...) ?? algo` — el fallback silencioso.
    patron: /opaqueNamespaceFor\s*\([^)]*\)\s*\?\?/,
    que: 'cae a otro namespace cuando el régimen opaco no aplica (fail-OPEN)',
  },
];

function main(): void {
  console.log('\n⭐⭐ N·4 · ¿ha vuelto el espejo?\n');
  const hallazgos: string[] = [];

  for (const f of CAMINOS_DE_NACIMIENTO) {
    let texto: string;
    try {
      texto = readFileSync(f, 'utf8');
    } catch {
      // ⚠️ Un fichero que no está NO es un aprobado: es que el trinquete apunta a un
      // sitio que ya no existe, y entonces no vigila nada. Se dice y se pone rojo.
      hallazgos.push(`${f}: no se pudo leer — el trinquete apunta a un fichero que ya no está`);
      continue;
    }
    const lineas = texto.split(/\r?\n/);
    let limpio = true;
    for (const { patron, que } of PROHIBIDO) {
      lineas.forEach((l, i) => {
        // Los comentarios se saltan: este mismo fichero y los docblocks que explican
        // la retirada MENCIONAN la fórmula, y prohibir mencionarla haría imposible
        // documentar por qué se fue.
        const codigo = l.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '');
        if (patron.test(codigo)) {
          hallazgos.push(`${f}:${i + 1} — ${que}\n       ${l.trim().slice(0, 100)}`);
          limpio = false;
        }
      });
    }
    console.log(`  ${limpio ? '✅' : '⛔'} ${f}`);
  }

  console.log(`\n${'─'.repeat(72)}`);
  if (!hallazgos.length) {
    console.log('  🏁 SIN ESPEJO — el namespace físico no se deriva de la taxonomía.');
  } else {
    console.log('  ⛔ EL ESPEJO HA VUELTO:');
    for (const h of hallazgos) console.log(`     · ${h}`);
    console.log('\n     El namespace se PINEA permanente al commitear: una tabla acuñada');
    console.log('     con el espejo lo lleva para siempre, y deshacerlo es copiar bytes.');
  }
  console.log(`${'─'.repeat(72)}\n`);
  process.exit(hallazgos.length ? 1 : 0);
}

main();
