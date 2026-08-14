// components/workspace-carbon/home/HomeMotif.tsx
//
// El motivo geométrico de la banda superior del Home: una retícula de cuartos
// de círculo que nace densa en el borde derecho y muere antes de llegar al
// texto. Es DECORACIÓN PURA — `aria-hidden`, sin foco, sin eventos, sin una
// sola prop. Si este fichero desapareciera, la vista seguiría siendo completa
// y correcta.
//
// El desvanecido usa TRES CANALES, y ésa es toda la gracia:
//   1. DENSIDAD — la probabilidad de que una celda exista cae hacia la
//      izquierda, así que el patrón se deshilacha en piezas sueltas antes de
//      apagarse.
//   2. OPACIDAD — cada pieza nace con la opacidad de SU COLUMNA, no con una al
//      azar. Es la diferencia entre un degradado y ruido: con opacidad
//      aleatoria una pieza del centro podía estar más encendida que otra del
//      borde, y el ojo lee eso como suciedad, no como fundido.
//   3. MÁSCARA — dos degradados (horizontal y vertical) que apagan lo que
//      quede.
//
// Y EL COLOR ES UN CUARTO CANAL: la probabilidad de que una pieza sea azul
// también crece hacia la derecha, así que el motivo no sólo se desvanece —
// además se desatura al alejarse del borde. El azul es el crescendo.
//
// DETERMINISTA A PROPÓSITO: nada de Math.random(), ver lib/design/motif.ts.
// La retícula se calcula UNA vez al cargar el módulo, no por render.
import type { CSSProperties, ReactElement } from 'react';
import { clamp01, hash, rampStops, smoothstep } from '@/lib/design/motif';
import styles from './home.module.css';

const COLS = 12;
const ROWS = 7;
const CELL = 60;
const W = COLS * CELL;
const H = ROWS * CELL;

// Confinado al primer 30% (el canto IZQUIERDO, el más cercano al texto —
// "el final" del motivo, porque queda anclado por el derecho). El otro 70%
// se queda a densidad plena en vez de seguir subiendo en rampa — antes la
// curva `t ** 2.6` corría floja a lo largo de TODO el ancho y el motivo se
// leía débil incluso donde debía tener más cuerpo. Mismo ajuste que recibió
// el hermano dorado del Ingestion Pipeline (ver sources-carbon/SourcesMotif).
const RAMP_H = rampStops(20, (t) => smoothstep(t / 0.3));
// Vertical: sólo apaga el tercio superior, por donde pasan el h1 y el botón
// fantasma «Open catalog» en ventanas estrechas. Con smoothstep, no con una
// recta, para que no se vea dónde empieza.
const RAMP_V = rampStops(12, (t) => 0.14 + 0.86 * smoothstep(t / 0.45));

// Los cinco peldaños de --motif-blue-N en home.module.css: mismo criterio que
// GOLD_SHADES en el motivo hermano — abstracto, sin dirección, cada pieza cae
// donde le toca por hash.
const BLUE_SHADES = 5;

type Piece = {
  key: string;
  x: number;
  y: number;
  rot: number;
  opacity: number;
  kind: 'arc' | 'quarter' | 'dot';
  blue: boolean;
  shade: number;
};

const PIECES: Piece[] = (() => {
  const out: Piece[] = [];
  for (let col = 0; col < COLS; col += 1) {
    const t = col / (COLS - 1); // 0 en el centro de la banda, 1 en el borde
    // Exponente > 1 para que la caída sea lenta a la derecha y brusca en el
    // último tercio: es lo que hace que el borde derecho parezca un tejido
    // continuo y el centro, granos sueltos.
    const density = ((col + 1) / COLS) ** 1.35;
    for (let row = 0; row < ROWS; row += 1) {
      if (hash(col, row, 1) > density) continue;
      const k = hash(col, row, 2);
      out.push({
        key: `${col}-${row}`,
        x: col * CELL,
        y: row * CELL,
        rot: Math.floor(hash(col, row, 3) * 4) * 90,
        // Cuerpo alto y casi plano: el difuminado ya lo hace la máscara
        // horizontal (ver RAMP_H) más la densidad que ya rarifica el propio
        // grano hacia la izquierda, así que aquí sólo queda el temblor
        // mínimo de vida — no un tercer desvanecido apilado sobre los otros
        // dos. Mismo ajuste que el hermano dorado.
        opacity: Number(clamp01(0.86 + 0.14 * smoothstep(t) + (hash(col, row, 4) - 0.5) * 0.1).toFixed(3)),
        // Mayoría de arcos a un pelo de grosor: el relleno macizo, repetido 40
        // veces detrás de un h1, deja de ser textura y pasa a ser ruido.
        kind: k < 0.58 ? 'arc' : k < 0.87 ? 'quarter' : 'dot',
        // El azul se gana el sitio acercándose al borde: 12 % en el centro,
        // ~55 % en la última columna. Los puntos son azules SIEMPRE — son el
        // acento, y un acento que a veces no lo es no es un acento.
        //
        // LA SEMILLA 20 ESTÁ ELEGIDA, NO ES ARBITRARIA. Con 7 celdas por
        // columna el ruido del hash se come el crescendo: hay semillas que
        // dejan MÁS azul en el centro que en el borde (la 10 y la 14 salen con
        // correlación negativa) y el efecto se lee al revés. La 20 da r≈0.62 y
        // 6 de 7 piezas azules en cada una de las dos últimas columnas. Si
        // alguien toca la densidad, el número de filas o los umbrales de forma,
        // esta semilla deja de valer y hay que volver a elegirla.
        blue: k >= 0.87 || hash(col, row, 20) < 0.12 + 0.43 * t,
        // Salt propio (33), igual que en el motivo dorado: si compartiera
        // salt con `blue` o `k`, el tono quedaría correlado con la forma o
        // con quién se pinta de azul, y perdería lo abstracto.
        shade: 1 + Math.floor(hash(col, row, 33) * BLUE_SHADES),
      });
    }
  }
  return out;
})();

export default function HomeMotif(): ReactElement {
  return (
    <svg
      className={styles.motif}
      viewBox={`0 0 ${W} ${H}`}
      // xMax clava el patrón al borde DERECHO pase lo que pase con el ancho de
      // la ventana; `slice` recorta por arriba y abajo en vez de encoger las
      // piezas, así que la escala del motivo no depende del alto de la banda.
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <defs>
        {/* Las máscaras trabajan por LUMINANCIA: el blanco de estos stops no es
            color, es alfa. Es la única excepción legítima a la regla «ni un
            color escrito a mano» de home.module.css — un token de tema aquí
            rompería la máscara al conmutar white ↔ g100. */}
        <linearGradient id="wh-motif-h" x1="0" y1="0" x2={W} y2="0" gradientUnits="userSpaceOnUse">
          {RAMP_H.map((s) => (
            <stop key={s.offset} offset={s.offset} stopColor="#fff" stopOpacity={s.opacity} />
          ))}
        </linearGradient>
        <linearGradient id="wh-motif-v" x1="0" y1="0" x2="0" y2={H} gradientUnits="userSpaceOnUse">
          {RAMP_V.map((s) => (
            <stop key={s.offset} offset={s.offset} stopColor="#fff" stopOpacity={s.opacity} />
          ))}
        </linearGradient>
        <mask id="wh-motif-mask-h" maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
          <rect width={W} height={H} fill="url(#wh-motif-h)" />
        </mask>
        <mask id="wh-motif-mask-v" maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
          <rect width={W} height={H} fill="url(#wh-motif-v)" />
        </mask>
      </defs>

      {/* Máscaras ANIDADAS, no sumadas: SVG no deja apilar dos `mask` en el
          mismo elemento, pero un grupo dentro de otro las multiplica, que es
          justo el degradado en esquina que se busca. */}
      <g mask="url(#wh-motif-mask-v)">
        <g mask="url(#wh-motif-mask-h)">
          {PIECES.map((p) => (
            <g
              key={p.key}
              transform={`translate(${p.x} ${p.y}) rotate(${p.rot} ${CELL / 2} ${CELL / 2})`}
              opacity={p.opacity}
            >
              {p.kind === 'arc' && (
                <path
                  className={p.blue ? styles.motifArcBlue : styles.motifArc}
                  d={`M0 ${CELL} A${CELL} ${CELL} 0 0 0 ${CELL} 0`}
                />
              )}
              {p.kind === 'quarter' && (
                <path
                  className={p.blue ? styles.motifQuarterBlue : styles.motifQuarter}
                  style={p.blue ? ({ '--motif-blue-shade': `var(--motif-blue-${p.shade})` } as CSSProperties) : undefined}
                  d={`M0 0 H${CELL} A${CELL} ${CELL} 0 0 1 0 ${CELL} Z`}
                />
              )}
              {p.kind === 'dot' && <circle className={styles.motifDot} cx={CELL / 2} cy={CELL / 2} r="3.5" />}
            </g>
          ))}
        </g>
      </g>
    </svg>
  );
}
