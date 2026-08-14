// GENERADO POR scripts/brand/gen-io-logo.ts — NO EDITAR A MANO.
// Regenerar con: npx tsx scripts/brand/gen-io-logo.ts

/** Variante de la marca que usa la interfaz. */
export const IO_MARK_NAME = 'io-skew.spark'

/** El viewBox en el que están trazados los paths. */
export const IO_MARK_VIEWBOX = '0 0 100 100'

/**
 * Grosor del perfilado, o `null` si la marca va rellena. Cuando lleva valor,
 * los paths se pintan con `stroke` y `fill="none"`.
 */
export const IO_MARK_STROKE: number | null = 2.8

/** Las piezas de la marca. Se pintan con `fill="currentColor"`. */
export const IO_MARK_PATHS: readonly string[] = [
  'M8.38 98.6L56.62 98.6C59.52 98.6 63.11 97.12 65.16 95.06L95.06 65.16C97.12 63.11 98.6 59.52 98.6 56.62L98.6 8.38C98.6 5.48 97.12 4.86 95.06 6.92L6.92 95.06C4.86 97.12 5.48 98.6 8.38 98.6Z',
  'M79.63 98.6L93.6 98.6C96.5 98.6 98.6 96.5 98.6 93.6L98.6 79.63C98.6 76.73 97.12 76.12 95.06 78.17L78.17 95.06C76.12 97.12 76.73 98.6 79.63 98.6Z',
]

/**
 * La rampa fría del cuerpo, en coordenadas del viewBox (`userSpaceOnUse`), y
 * el eje sobre el que se tiende. Va en unidades del viewBox y no en fracciones
 * de caja para que el degradado escale con la marca y no con el hueco donde se
 * pinte.
 */
export const IO_MARK_RAMP: readonly { offset: number; color: string }[] = [
  { offset: 0, color: '#5B4BE0' },
]

export const IO_MARK_RAMP_AXIS = {"x1":100,"y1":0,"x2":0,"y2":100} as const

/** La tinta de la pieza que se sale de la familia. */
export const IO_MARK_ACCENT: string | null = '#EF4A6B'

/**
 * Índice de esa pieza dentro de `IO_MARK_PATHS`. Lo deriva el generador de la
 * geometría (la de menor área), no está escrito a mano: mover el corte
 * reordena las piezas y el acento seguiría a la suya.
 */
export const IO_MARK_ACCENT_PIECE = 1
