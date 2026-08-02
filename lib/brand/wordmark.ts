/**
 * La relación entre la marca y la palabra «IO» en el lockup.
 *
 * Una constante y una función, compartidas por todas las superficies: si el
 * navbar y el footer calculan cada uno su tamaño de fuente a ojo, el lockup
 * acaba siendo dos lockups distintos.
 */

/**
 * Altura de tinta de «IO» por cada em, MEDIDA sobre la tipografía real del
 * producto (Plus Jakarta Sans 700) con `TextMetrics.actualBoundingBox*`.
 *
 * No es el 0.7 de manual: incluye el rebose óptico de la «O», que sobresale
 * por arriba y por abajo de la línea de mayúsculas. Con 0.7 la palabra se
 * queda visiblemente corta contra el triángulo.
 */
export const WORDMARK_INK_PER_EM = 0.7778

/**
 * Cuánto de la altura del triángulo ocupa la tinta de «IO». A 1 las letras
 * irían de la base al pico exactos; algo por debajo respira mejor y evita que
 * la «O» parezca pasarse del pico por su propio rebose.
 */
export const WORDMARK_SCALE = 0.92

/**
 * Tamaño de fuente para que la tinta de «IO» case con una marca de `markPx`.
 * Sale mayor que `markPx` porque la caja de texto incluye ascendente y
 * descendente además de la tinta.
 */
export function wordmarkFontPx(markPx: number, scale: number = WORDMARK_SCALE): number {
  return Math.round((markPx * scale) / WORDMARK_INK_PER_EM)
}

/** Separación marca–palabra, proporcional al tamaño de la marca. */
export function wordmarkGapPx(markPx: number): number {
  return Math.round(markPx * 0.215)
}
