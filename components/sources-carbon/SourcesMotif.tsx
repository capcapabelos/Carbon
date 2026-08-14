// components/sources-carbon/SourcesMotif.tsx
//
// El motivo dorado de la banda del Ingestion Pipeline. Hermano del azul del
// Home de Workspaces (components/workspace-carbon/home/HomeMotif.tsx): comparten
// la matemática (lib/design/motif.ts) y el desvanecido, pero NO el dibujo.
//
// v2 — Art Deco. Reemplaza la celosía de círculos tangentes por una trama de
// lentes (vesicas) en filas trabadas, como escamas: cada lente es media
// celda más alta que el paso entre filas, así que la de arriba y la de abajo
// se montan por los cantos en vez de tocarse en un punto. Igual que antes,
// hay DOS capas:
//
//   El CONTORNO vive siempre, entero, en todas las lentes — es la trama base.
//   El ORO MACIZO sólo llena algunas lentes, y esa densidad crece hacia el
//   canto derecho (misma rampa `t ** 1.5` que tenían las estrellas). Dentro de
//   cada lente llena se recorta un rombo diminuto del color de la banda: no es
//   un adorno suelto, es la manera de que la lente llena no se lea como una
//   ficha opaca sino como una gema con un corte.
//
// Contorno encima del oro, por la misma razón que antes: si el oro tapara el
// contorno, las lentes llenas perderían el borde justo donde son más densas.
//
// DECORACIÓN PURA: `aria-hidden`, sin foco, sin eventos, sin props. Si este
// fichero desapareciera, la vista seguiría siendo completa y correcta.
'use client';

import type { CSSProperties, ReactElement } from 'react';
import { clamp01, hash, rampStops, smoothstep } from '@/lib/design/motif';
import styles from './sources.module.css';

// Caja idéntica a la v1 (960×288, ratio 3.33) — .motif en sources.module.css
// depende de esta proporción para que `slice` no se coma la rampa vertical.
const W = 960;
const H = 288;

// La lente mide dos "celdas" de ancho por una de alto, pero se dibuja más alta
// que el paso vertical entre filas: ese sobrante es el solape de escama.
const LENS_W = 96;
const ROW_STEP = 48;
const LENS_H = 64;

const COLS = W / LENS_W; // 10
const ROW_STEPS = H / ROW_STEP; // 6

type Lens = { key: string; cx: number; cy: number; filled: boolean; opacity: number; shade: number };

// Los cinco peldaños de --motif-gold-N en sources.module.css: mismo matiz,
// misma dureza, sólo se mueve la claridad. `shade` no sigue ninguna
// dirección (no es una rampa como `t`) — es abstracto, cada gema cae donde
// le toca por hash.
const GOLD_SHADES = 5;

/**
 * Todas las lentes, incluidas las que sobresalen por los cantos: las filas
 * impares se corren medio ancho de lente para trabar el dibujo, así que hacen
 * falta columnas y filas de sobra a cada lado. El propio <svg> recorta lo que
 * no cabe en el viewBox — no hace falta más que eso.
 */
const LENSES: Lens[] = (() => {
  const out: Lens[] = [];
  for (let row = -1; row <= ROW_STEPS; row += 1) {
    const cy = row * ROW_STEP + ROW_STEP / 2;
    const rowOffset = row % 2 !== 0 ? LENS_W / 2 : 0;
    for (let col = -1; col <= COLS; col += 1) {
      const cx = col * LENS_W + rowOffset + LENS_W / 2;
      // t: 0 en el canto izquierdo del dibujo, 1 en el derecho — el mismo
      // sentido que usaba la v1 para hacer crecer la densidad hacia el borde
      // donde el motivo queda anclado (`xMaxYMid`).
      const t = clamp01(col / (COLS - 1));
      // Potencia 1.5, igual que las estrellas de la v1: el oro tiene que
      // aparecer TARDE, si no se lee como manchas sueltas en vez de un campo
      // que se va formando hacia el canto.
      const chance = 0.85 * t ** 1.5;
      const filled = hash(col + 41, row + 41, 11) <= chance;
      out.push({
        key: `${col}-${row}`,
        cx,
        cy,
        filled,
        // Cuerpo alto y casi plano: el difuminado ya lo hace la máscara
        // horizontal (ver RAMP_H), así que aquí sólo queda el temblor mínimo
        // de vida — no un segundo desvanecido apilado sobre el primero.
        opacity: Number(clamp01(0.86 + 0.14 * smoothstep(t) + (hash(col, row, 8) - 0.5) * 0.1).toFixed(3)),
        // Salt propio (29) para que el reparto de tonos no repita el mismo
        // patrón de bits que `filled` o `opacity` — si comparten salt, el
        // tono queda correlado con quién se llena y con qué brillo, y dos
        // gemas vecinas casi siempre "ligarían" el mismo peldaño.
        shade: 1 + Math.floor(hash(col, row, 29) * GOLD_SHADES),
      });
    }
  }
  return out;
})();

const RX = LENS_W * 0.42;
const RY = LENS_H * 0.42;
const DIAMOND_R = 4.5;

/** Una vesica centrada en (0,0): dos arcos que se cierran en punta a los lados. */
function lensPath(cx: number, cy: number): string {
  const x1 = cx - RX;
  const x2 = cx + RX;
  return `M${x1} ${cy} A${RX} ${RY} 0 0 1 ${x2} ${cy} A${RX} ${RY} 0 0 1 ${x1} ${cy} Z`;
}

export default function SourcesMotif(): ReactElement {
  // Cuerpo entero desde muy pronto: el difuminado queda confinado al primer
  // 30% (el canto IZQUIERDO, el más cercano al título — "el final" del
  // motivo, porque queda anclado por el derecho). El otro 70%, hacia el
  // borde de la pantalla, se queda a densidad plena en vez de seguir
  // subiendo en rampa — antes la curva `t ** 2.6` corría floja a lo largo de
  // TODO el ancho y el motivo se leía débil incluso donde debía ser más
  // sólido.
  const RAMP_H = rampStops(20, (t) => smoothstep(t / 0.3));
  const RAMP_V = rampStops(20, (t) => (0.16 + 0.84 * smoothstep(t / 0.45)) * smoothstep((1 - t) / 0.14));

  return (
    <svg
      className={styles.motif}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="src-motif-h" x1="0" y1="0" x2={W} y2="0" gradientUnits="userSpaceOnUse">
          {RAMP_H.map((s) => (
            <stop key={s.offset} offset={s.offset} stopColor="#fff" stopOpacity={s.opacity} />
          ))}
        </linearGradient>
        <linearGradient id="src-motif-v" x1="0" y1="0" x2="0" y2={H} gradientUnits="userSpaceOnUse">
          {RAMP_V.map((s) => (
            <stop key={s.offset} offset={s.offset} stopColor="#fff" stopOpacity={s.opacity} />
          ))}
        </linearGradient>
        <mask id="src-motif-mask-h" maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
          <rect width={W} height={H} fill="url(#src-motif-h)" />
        </mask>
        <mask id="src-motif-mask-v" maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
          <rect width={W} height={H} fill="url(#src-motif-v)" />
        </mask>
      </defs>

      <g mask="url(#src-motif-mask-v)">
        <g mask="url(#src-motif-mask-h)">
          <g>
            {LENSES.filter((l) => l.filled).map((l) => (
              <g
                key={l.key}
                opacity={l.opacity}
                style={{ '--motif-gold-shade': `var(--motif-gold-${l.shade})` } as CSSProperties}
              >
                <path className={styles.motifFill} d={lensPath(l.cx, l.cy)} />
                <polygon
                  className={styles.motifDiamond}
                  points={`${l.cx},${l.cy - DIAMOND_R} ${l.cx + DIAMOND_R},${l.cy} ${l.cx},${l.cy + DIAMOND_R} ${l.cx - DIAMOND_R},${l.cy}`}
                />
              </g>
            ))}
          </g>
          <g>
            {LENSES.map((l) => (
              <path key={l.key} className={styles.motifOutline} d={lensPath(l.cx, l.cy)} />
            ))}
          </g>
        </g>
      </g>
    </svg>
  );
}
