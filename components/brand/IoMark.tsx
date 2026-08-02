import { IO_MARK_PATHS, IO_MARK_VIEWBOX } from '@/lib/brand/io-mark.generated'

/**
 * La marca de IO, inline y en `currentColor`.
 *
 * Inline y no <img> porque hay superficies —el navbar sobre el héroe— que
 * necesitan invertir el color según el fondo, y un <img> no hereda `color`.
 * La geometría la escribe `scripts/brand/gen-io-logo.ts`: aquí no se toca.
 */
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
      {IO_MARK_PATHS.map((d) => (
        <path key={d} d={d} fill="currentColor" />
      ))}
    </svg>
  )
}
