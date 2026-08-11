// components/sources-carbon/SourcesMotif.tsx
//
// El motivo dorado de la banda del Ingestion Pipeline. Hermano del azul del
// Home de Workspaces (components/workspace-carbon/home/HomeMotif.tsx): comparten
// la matemática (lib/design/motif.ts) y el desvanecido, pero NO el dibujo, y la
// diferencia de fondo es DÓNDE VIVE EL PATRÓN.
//
//   En el azul, el patrón vive en las PIEZAS: hay o no hay pieza, y la retícula
//   se deshilacha hasta desaparecer.
//   Aquí la retícula NO se deshilacha nunca. Es continua de lado a lado y
//   siempre la misma: una sola disposición, cuatro cuartos de círculo mirando
//   al centro de su super-pieza de 2×2. Teselada, esa disposición da círculos
//   tangentes, y el hueco que dejan cuatro círculos vecinos es una ESTRELLA de
//   cuatro puntas. Ése es el dibujo.
//   El patrón vive en OTRA capa: los CUADRADOS macizos que hay detrás de
//   algunas celdas y no de otras. Su densidad es lo que crece hacia el borde.
//
// Es la diferencia entre un patrón que se apaga y uno que se enciende: la
// celosía está siempre entera y lo que aparece —o no— es el oro.
//
// (Nota para quien venga del historial: la disposición `rot 0 90 270 180` NO es
// una media luna. Los cuatro arcos abomban HACIA EL CENTRO, así que la
// super-pieza es un círculo completo. La media luna sería `rot 0 90` arriba y
// `rot 270 180` abajo con los anclajes en el borde exterior, que no es esto.)
//
// DECORACIÓN PURA: `aria-hidden`, sin foco, sin eventos, sin props. Si este
// fichero desapareciera, la vista seguiría siendo completa y correcta.
'use client';

import type { ReactElement } from 'react';
import { clamp01, hash, rampStops, smoothstep } from '@/lib/design/motif';
import styles from './sources.module.css';

const CELL = 48;
// La retícula se cuenta en CELDAS, no en super-piezas: la celosía es continua y
// lo único que se agrupa de cuatro en cuatro es la rotación.
// 20×6 celdas = 960×288, y esa proporción (3.33) es la de la caja del motivo
// (820×~236, 3.47) A PROPÓSITO. Con `slice` el SVG escala para CUBRIR y recorta
// el sobrante, así que un viewBox de proporción muy distinta se come los
// bordes: con 720×360 (2.0) se recortaban ~87px arriba y abajo y la rampa
// vertical desaparecía entera —código que aparenta proteger el encabezado sin
// protegerlo—. Si cambia el alto de la banda, revisar esta proporción.
const COLS = 20;
const ROWS = 6;
const W = COLS * CELL;
const H = ROWS * CELL;

/**
 * LA disposición, y no hay otra. Índice = (fila impar) * 2 + (columna impar)
 * dentro de la super-pieza de 2×2, o sea el orden TL, TR, BL, BR.
 * Cada cuarto queda anclado en la esquina EXTERIOR de su celda, de modo que los
 * cuatro abomban hacia el centro y cierran un círculo.
 */
const ROT_BY_PARITY = [0, 90, 270, 180] as const;

// Potencia 2.6 en horizontal: plana casi hasta la mitad y luego sube de golpe.
const RAMP_H = rampStops(20, (t) => t ** 2.6);

// La vertical apaga por LOS DOS EXTREMOS, y el de abajo no es simetría
// decorativa: es lo único que impide que el patrón toque la regla.
//
// Sin él la rampa subía a 1 en el 45 % y se quedaba en 1 hasta el final, así
// que el motivo llegaba al canto inferior a plena opacidad y el recorte del
// `slice` lo cortaba en seco: los arcos quedaban seccionados justo sobre la
// línea y sus extremos se leían como piquitos clavados en ella —o incluso
// asomando, porque un trazo cortado a 90° contra una regla de 1px parece
// cruzarla—. Geométricamente nada desbordaba (un <svg> recorta a su viewport, y
// un absoluto con `inset-block: 0` termina en el borde interior); el problema
// era de LECTURA, y por eso se arregla con la máscara y no con overflow.
//
// El 0.14 de cola son ~34px reales sobre una banda de ~236: bastante para que
// el arco se apague antes de llegar, poco para no comerse la zona densa.
// Arriba, el 0.45 sigue bajando el volumen por donde pasan el h2 y el subtítulo.
const RAMP_V = rampStops(20, (t) => (0.16 + 0.84 * smoothstep(t / 0.45)) * smoothstep((1 - t) / 0.14));

type Cell = { key: string; x: number; y: number; rot: number };
type Star = { key: string; x: number; y: number; opacity: number };

/** La celosía: TODAS las celdas, siempre. Lo que se apaga lo apaga la máscara. */
const LATTICE: Cell[] = (() => {
  const out: Cell[] = [];
  for (let col = 0; col < COLS; col += 1) {
    for (let row = 0; row < ROWS; row += 1) {
      out.push({
        key: `${col}-${row}`,
        x: col * CELL,
        y: row * CELL,
        rot: ROT_BY_PARITY[(row % 2) * 2 + (col % 2)],
      });
    }
  }
  return out;
})();

/**
 * El patrón: qué ESTRELLAS se pintan de oro. Aquí está el diseño.
 *
 * Antes esto pintaba cuadrados de celda, y era el error: un cuadrado alineado a
 * la retícula no refuerza ni el círculo ni la estrella, así que la banda se leía
 * como bloques amarillos sobre un enrejado de círculos y la estrella no aparecía
 * por ningún lado. La estrella NO ES UNA FORMA QUE SE DIBUJA: es el hueco que
 * dejan cuatro círculos tangentes. Para que se lea hay que pintar ESE HUECO.
 *
 * Sólo existe en una de las dos fases de la celosía —la de super-piezas de
 * índice PAR, donde los cuatro cuartos se anclan en las esquinas exteriores—.
 * En la otra fase los cuartos se juntan en el centro y lo que sale es el
 * círculo. Por eso el paso es de 2 celdas y no de 1.
 */
const STARS: Star[] = (() => {
  const out: Star[] = [];
  const cols = Math.floor(COLS / 2);
  const rows = Math.floor(ROWS / 2);
  for (let i = 0; i < cols; i += 1) {
    const t = i / (cols - 1); // 0 hacia el centro, 1 en el borde
    // Potencia 1.5, no lineal: las estrellas tienen que aparecer TARDE. Si
    // asoman pronto, el ojo las lee como manchas sueltas sobre la celosía en
    // vez de como un campo que se está formando hacia el canto.
    const chance = 0.85 * t ** 1.5;
    for (let j = 0; j < rows; j += 1) {
      // Semilla 9 ELEGIDA sobre 10 candidatas: da el reparto por columna
      // `0 0 0 0 1 1 0 3 3 3` — nada durante cuatro columnas, un par de
      // estrellas sueltas y las tres últimas con el campo completo. Con sólo 3
      // filas el ruido del hash le gana a la rampa si no se elige. Si cambia la
      // retícula, hay que volver a elegirla.
      if (hash(i, j, 9) > chance) continue;
      out.push({
        key: `${i}-${j}`,
        x: i * 2 * CELL,
        y: j * 2 * CELL,
        // Rampa por columna con un temblor mínimo. Si al temblor se le da rango
        // libre deja de ser vida y es ruido — ver el hermano azul.
        opacity: Number(clamp01(0.55 + 0.45 * smoothstep(t) + (hash(i, j, 8) - 0.5) * 0.14).toFixed(3)),
      });
    }
  }
  return out;
})();

/** Un cuarto de arco anclado en la esquina superior izquierda de su celda. */
const ARC = `M${CELL} 0 A${CELL} ${CELL} 0 0 1 0 ${CELL}`;

/**
 * La estrella de cuatro puntas: el hueco entre cuatro círculos tangentes.
 *
 * Sus vértices son los cuatro puntos de tangencia (los puntos medios de los
 * lados de la super-pieza) y sus lados son los cuatro arcos de los círculos
 * vecinos, CÓNCAVOS hacia dentro. `sweep-flag = 0` en los cuatro es lo que
 * elige, de los dos centros posibles de cada arco, el de la ESQUINA — que es
 * el que curva hacia dentro. Con sweep 1 saldría un cojín convexo, no una
 * estrella.
 */
const STAR = [
  `M${CELL} 0`,
  `A${CELL} ${CELL} 0 0 0 ${2 * CELL} ${CELL}`,
  `A${CELL} ${CELL} 0 0 0 ${CELL} ${2 * CELL}`,
  `A${CELL} ${CELL} 0 0 0 0 ${CELL}`,
  `A${CELL} ${CELL} 0 0 0 ${CELL} 0`,
  'Z',
].join(' ');

export default function SourcesMotif(): ReactElement {
  return (
    <svg
      className={styles.motif}
      viewBox={`0 0 ${W} ${H}`}
      // xMax clava la celosía al borde DERECHO pase lo que pase con el ancho de
      // la ventana; `slice` recorta por arriba y abajo en vez de encoger las
      // piezas, así que la escala no depende del alto de la banda.
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <defs>
        {/* Las máscaras trabajan por LUMINANCIA: el blanco de estos stops no es
            color, es alfa. */}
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

      {/* Máscaras ANIDADAS, no sumadas: SVG no deja apilar dos `mask` en el
          mismo elemento, pero un grupo dentro de otro las multiplica. */}
      <g mask="url(#src-motif-mask-v)">
        <g mask="url(#src-motif-mask-h)">
          {/* Las estrellas van PRIMERO y en su propio grupo: la celosía tiene
              que quedar dibujada por encima del oro. Además de no romper los
              círculos, así los arcos de la celosía repasan exactamente el
              contorno de cada estrella —los lados de la estrella SON esos
              arcos—, y el relleno queda perfilado en vez de flotando. */}
          <g>
            {STARS.map((s) => (
              <path
                key={s.key}
                className={styles.motifStar}
                d={STAR}
                transform={`translate(${s.x} ${s.y})`}
                opacity={s.opacity}
              />
            ))}
          </g>
          <g>
            {LATTICE.map((c) => (
              <path
                key={c.key}
                className={styles.motifLine}
                d={ARC}
                transform={`translate(${c.x} ${c.y}) rotate(${c.rot} ${CELL / 2} ${CELL / 2})`}
              />
            ))}
          </g>
        </g>
      </g>
    </svg>
  );
}
