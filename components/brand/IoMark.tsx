import { IO_MARK_PATHS, IO_MARK_STROKE, IO_MARK_VIEWBOX } from '@/lib/brand/io-mark.generated'

/**
 * La marca de IO, inline y en `currentColor`.
 *
 * Inline y no <img> porque hay superficies —el navbar sobre el héroe— que
 * necesitan invertir el color según el fondo, y un <img> no hereda `color`.
 * La geometría la escribe `scripts/brand/gen-io-logo.ts`: aquí no se toca.
 */
/**
 * Grosor mínimo del perfilado, en píxeles CSS reales.
 *
 * El trazo va en unidades del viewBox, así que escala con la marca: 3.2 sobre
 * 100 son 1.66 px a tamaño de footer (52 px) pero sólo **0.70 px** a tamaño de
 * navbar (22 px), y por debajo de 1 px el navegador ya no dibuja una línea sino
 * una mancha gris. Engordarlo ópticamente en tamaños pequeños es lo mismo que
 * hace una tipografía con sus ópticas: la silueta no cambia, sólo el trazo.
 */
const MIN_STROKE_PX = 1.1

/** Lado del viewBox, leído del propio módulo generado en vez de asumir 100. */
const VIEWBOX_SIDE = Number(IO_MARK_VIEWBOX.split(/\s+/)[2]) || 100

/**
 * El grosor en unidades del viewBox para que la línea nunca baje de
 * `MIN_STROKE_PX` una vez pintada a `size` píxeles.
 */
function strokeFor(size: number): number {
  if (IO_MARK_STROKE === null) return 0
  return Math.max(IO_MARK_STROKE, (MIN_STROKE_PX * VIEWBOX_SIDE) / size)
}

export default function IoMark({
  size,
  color = 'currentColor',
  className,
  style,
}: {
  /** Lado del cuadrado, en px. La marca es cuadrada. */
  size: number
  color?: string
  className?: string
  style?: React.CSSProperties
}) {
  return (
    <svg
      viewBox={IO_MARK_VIEWBOX}
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={className}
      style={{ flexShrink: 0, color, ...style }}
    >
      {/* Rellena o perfilada según la variante elegida en el generador. */}
      {IO_MARK_PATHS.map((d) =>
        IO_MARK_STROKE === null ? (
          <path key={d} d={d} fill="currentColor" />
        ) : (
          <path
            key={d}
            d={d}
            fill="none"
            stroke="currentColor"
            strokeWidth={strokeFor(size)}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ),
      )}
    </svg>
  )
}
