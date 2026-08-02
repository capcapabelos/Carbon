// scripts/semantic/scope-antd-css.mjs
// ═══════════════════════════════════════════════════════════════════
// Genera una hoja de antd v4 SIN su reset global.
//
//   node scripts/semantic/scope-antd-css.mjs
//
// El problema: `antd/dist/antd.css` son ~668 KB e incluyen un reset que toca
// `html`, `body`, `p`, `h1`-`h6`, `hr`, `textarea`, `*::after`… Importarla tal
// cual en Carbon repintaría la aplicación entera.
//
// La observación que lo resuelve: las reglas de COMPONENTE ya vienen
// namespaceadas con `.ant-`. Sólo el reset se escapa del namespace. Así que se
// conservan las reglas cuyo selector contiene `.ant-` y se tira el resto.
//
// Se mantiene, con `box-sizing`, la única pieza del reset de la que los
// componentes de antd sí dependen — pero acotada a `.ant-*`, no a `*`.
//
// Es un paso REPETIBLE: al subir de versión de antd se vuelve a ejecutar.
// ═══════════════════════════════════════════════════════════════════
import { readFileSync, writeFileSync } from 'node:fs';

const SRC = 'node_modules/antd/dist/antd.min.css';
const OUT = 'components/workspace/tabs/semantic/om-ui/antd-scoped.css';

/** Trocea CSS en bloques de primer nivel respetando llaves y cadenas. */
function splitBlocks(css) {
  const out = [];
  let depth = 0, start = 0, inStr = null;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (inStr) { if (c === inStr && css[i - 1] !== '\\') inStr = null; continue; }
    if (c === '"' || c === "'") { inStr = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) { out.push(css.slice(start, i + 1)); start = i + 1; }
    }
  }
  return out;
}

const keep = (selector) => selector.includes('.ant-') || selector.includes('[class*=');

function filter(css) {
  let kept = 0, dropped = 0;
  const result = splitBlocks(css).map((block) => {
    const brace = block.indexOf('{');
    const prelude = block.slice(0, brace).trim();

    // @keyframes / @font-face: dentro no hay selectores, van enteras o nada.
    if (/^@(keyframes|-webkit-keyframes|font-face)/.test(prelude)) { kept++; return block; }

    // @media / @supports: hay que filtrar SU interior, no la regla entera.
    if (prelude.startsWith('@')) {
      const inner = block.slice(brace + 1, block.lastIndexOf('}'));
      const innerKept = splitBlocks(inner)
        .filter(r => keep(r.slice(0, r.indexOf('{'))))
        .join('');
      if (!innerKept) { dropped++; return ''; }
      kept++;
      return `${prelude}{${innerKept}}`;
    }

    // Regla normal: se conserva si ALGÚN selector de la lista lleva .ant-
    if (keep(prelude)) { kept++; return block; }
    dropped++;
    return '';
  }).join('');

  return { result, kept, dropped };
}

const src = readFileSync(SRC, 'utf8');
const { result, kept, dropped } = filter(src);

const header = `/* ─── antd 4.24 SIN reset global · Apache-2.0 (Ant Design) ────────────
 * Generado por scripts/semantic/scope-antd-css.mjs — NO editar a mano.
 * Conserva sólo reglas con selector \`.ant-*\`; el reset global de antd
 * (html, body, p, h1-h6, hr, textarea, *::after) se descarta para que no
 * repinte Carbon. Ver el script para el razonamiento.
 */
.ant-btn,.ant-card,.ant-typography,[class*=" ant-"],[class^=ant-]{box-sizing:border-box}
`;

writeFileSync(OUT, header + result);

const kb = (s) => `${Math.round(s.length / 1024)} KB`;
console.log(`  origen   ${SRC}  ${kb(src)}`);
console.log(`  salida   ${OUT}  ${kb(header + result)}`);
console.log(`  reglas   ${kept} conservadas · ${dropped} descartadas (el reset global)`);
