// lib/design/motif.ts
//
// La matemática compartida por los motivos geométricos decorativos de la
// plataforma (el azul del Home de Workspaces, el dorado del Ingestion
// Pipeline). Son diseños distintos a propósito, pero comparten el LENGUAJE:
// misma retícula de cuartos de círculo, mismo desvanecido por canales, misma
// forma de las rampas. Si esta matemática se duplica en cada motivo, deriva —
// y en cuanto deriva dejan de parecer la misma familia.
//
// TODO LO DE AQUÍ ES DETERMINISTA. Los motivos se renderizan en el servidor y
// se hidratan en el cliente; un `Math.random()` produciría dos árboles
// distintos y React lanzaría un error de hidratación. `hash` es aritmética
// entera exacta (Math.imul), así que da el mismo bit en Node y en el navegador.

/** Hash entero → [0,1). `salt` da series independientes para la misma celda. */
export function hash(col: number, row: number, salt: number): number {
  let h = (Math.imul(col, 374761393) + Math.imul(row, 668265263) + Math.imul(salt, 2246822519)) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const clamp01 = (t: number): number => Math.min(Math.max(t, 0), 1);

export const smoothstep = (t: number): number => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

export type Stop = { offset: number; opacity: number };

/**
 * Muestrea `curve` en `count` puntos para usarla como stops de un degradado.
 *
 * Un degradado SVG interpola RECTO entre stops, así que una rampa de 4-5 stops
 * es en realidad una poligonal: en cada unión se ve un codo, y es exactamente
 * lo que hace que un fundido parezca sucio. Muestrear la curva densa convierte
 * la poligonal en algo que el ojo ya no distingue de una curva.
 */
export function rampStops(count: number, curve: (t: number) => number): Stop[] {
  return Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1);
    return { offset: Number(t.toFixed(4)), opacity: Number(clamp01(curve(t)).toFixed(4)) };
  });
}
