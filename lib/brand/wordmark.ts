/**
 * La relación entre la marca y el nombre en el lockup.
 *
 * Una constante y unas funciones, compartidas por todas las superficies: si el
 * navbar y el footer calculan cada uno su tamaño de fuente a ojo, el lockup
 * acaba siendo dos lockups distintos.
 */

/** El nombre de la compañía, tal y como se escribe. */
export const BRAND_NAME = 'Paladio'

/**
 * La tinta de la marca: el mismo grafito frío que lleva dentro el SVG
 * generado. Marca y palabra comparten color — un símbolo gris con la palabra
 * en azul se lee como un error, no como un sistema.
 */
export const BRAND_COLOR = '#3F464E'

/**
 * Altura de MAYÚSCULA por cada em, medida sobre la tipografía real del
 * producto (Plus Jakarta Sans 700) con `TextMetrics.actualBoundingBoxAscent`
 * sobre una «H».
 *
 * Se ancla a la mayúscula y no a la altura de tinta de la palabra completa,
 * porque la tinta depende de QUÉ palabra sea: «IO» mide 0.775 em (dos
 * mayúsculas) pero «Ryu» mide 0.965 em, porque la cola de la «y» baja 0.22 em
 * por debajo de la base. Calibrar contra la tinta encogería la «R» un 30 %
 * cada vez que el nombre tuviera una descendente.
 */
export const WORDMARK_CAP_PER_EM = 0.745

/**
 * Cuánto de la altura del triángulo ocupa la mayúscula. A 1 la letra iría de
 * la base al pico exactos; algo por debajo respira mejor.
 */
export const WORDMARK_SCALE = 0.92

/**
 * Tamaño de fuente para que la altura de mayúscula case con una marca de
 * `markPx`. Sale mayor que `markPx` porque la caja de texto incluye
 * ascendente y descendente además de la mayúscula.
 *
 * La base de las letras se alinea aparte, con `align-items: baseline` en el
 * contenedor: el baseline de un `<svg>` es su borde inferior, así que las
 * letras se apoyan exactamente sobre la base del triángulo y la descendente
 * cuelga por debajo, como debe.
 */
export function wordmarkFontPx(markPx: number, scale: number = WORDMARK_SCALE): number {
  return Math.round((markPx * scale) / WORDMARK_CAP_PER_EM)
}

/** Separación marca–palabra, proporcional al tamaño de la marca. */
export function wordmarkGapPx(markPx: number): number {
  return Math.round(markPx * 0.215)
}
