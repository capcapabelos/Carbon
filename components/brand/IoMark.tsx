'use client'

import { useId } from 'react'
import {
  IO_MARK_ACCENT,
  IO_MARK_ACCENT_PIECE,
  IO_MARK_PATHS,
  IO_MARK_RAMP,
  IO_MARK_RAMP_AXIS,
  IO_MARK_STROKE,
  IO_MARK_VIEWBOX,
} from '@/lib/brand/io-mark.generated'

/**
 * La marca de IO, inline.
 *
 * Inline y no <img> por dos razones que se acumulan: hay superficies —el navbar
 * sobre el héroe— que necesitan invertir el color según el fondo y un <img> no
 * hereda `color`; y la variante policroma necesita un `<linearGradient>` con id
 * propio por instancia, que en un <img> no se puede referenciar desde fuera.
 *
 * La geometría y la paleta las escribe `scripts/brand/gen-io-logo.ts`: aquí no
 * se tocan.
 */
/**
 * Grosor mínimo del perfilado, en píxeles CSS reales.
 *
 * El trazo va en unidades del viewBox, así que escala con la marca: 2.8 sobre
 * 100 son 1.46 px a tamaño de footer (52 px) pero sólo **0.62 px** a tamaño de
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

/**
 * Las dos claves de la marca.
 *
 *  - `spark`: la de color. Dos tintas planas — el cuerpo en morado y la pieza
 *    suelta en rosa. Es la marca.
 *  - `mono`: la misma geometría a una sola tinta. No es una marca distinta: es
 *    el respaldo para las superficies que IMPONEN el color —el navbar, que la
 *    invierte sobre el héroe; la barra oscura del workspace, que la quiere en
 *    blanco—. Ahí el degradado no se leería y, peor, ignoraría en silencio el
 *    color que la superficie pide.
 */
export type IoMarkTone = 'spark' | 'mono'

export default function IoMark({
  size,
  tone = 'spark',
  color = 'currentColor',
  className,
  style,
}: {
  /** Lado del cuadrado, en px. La marca es cuadrada. */
  size: number
  tone?: IoMarkTone
  /** Sólo se aplica en `tone="mono"`. En `spark` la tinta la pone la paleta. */
  color?: string
  className?: string
  style?: React.CSSProperties
}) {
  // Un id por instancia: dos marcas en la misma página (navbar y footer) con el
  // mismo id de degradado dejarían la segunda apuntando a la definición de la
  // primera. `useId` mete caracteres que no son válidos en un fragmento de URL
  // —«» en React 19, ':' en el 18—, así que se limpian.
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const rampId = `io-ramp-${uid}`

  const spark = tone === 'spark' && IO_MARK_RAMP.length > 0
  const stroked = IO_MARK_STROKE !== null

  // Con una sola parada el cuerpo va a color liso: emitir un `<linearGradient>`
  // de un solo tono es peso muerto en el DOM y una indirección que no dice nada.
  const gradient = spark && IO_MARK_RAMP.length > 1
  const bodyPaint = gradient ? `url(#${rampId})` : IO_MARK_RAMP[0]?.color

  /** La tinta de cada pieza: la disidente lleva el acento, el resto el cuerpo. */
  const paintFor = (index: number) => {
    if (!spark) return color
    return index === IO_MARK_ACCENT_PIECE && IO_MARK_ACCENT ? IO_MARK_ACCENT : bodyPaint
  }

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
      {gradient && (
        <defs>
          {/* `userSpaceOnUse` sobre el eje que emite el generador: el degradado
              se tiende de punta a punta de la silueta, no de borde a borde de
              la caja. Con `objectBoundingBox` la rampa se estiraría al hueco
              que ocupe cada pieza y las dos piezas dirían colores distintos en
              el mismo punto del dibujo. */}
          <linearGradient id={rampId} gradientUnits="userSpaceOnUse" {...IO_MARK_RAMP_AXIS}>
            {IO_MARK_RAMP.map((stop) => (
              <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
            ))}
          </linearGradient>
        </defs>
      )}

      {/* Rellena o perfilada según la variante elegida en el generador. */}
      {IO_MARK_PATHS.map((d, i) =>
        !stroked ? (
          <path key={d} d={d} fill={paintFor(i)} />
        ) : (
          <path
            key={d}
            d={d}
            fill="none"
            stroke={paintFor(i)}
            strokeWidth={strokeFor(size)}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ),
      )}
    </svg>
  )
}
