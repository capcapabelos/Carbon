'use client'

import { FACETS } from './dobermanFacets'

const EASE_POP = 'cubic-bezier(0.2, 0.85, 0.25, 1)'

/**
 * Inline crystal overlay for the Doberman card.
 *
 * It sits pixel-perfect on top of the grey wireframe (same viewBox + geometry),
 * and each facet fades + pops into its blue one by one. Delays are baked per
 * facet (radial from the centre, symmetric left/right) so the crystals light up
 * in harmonious rings — a hive coming alive in sync — whenever `active` flips on.
 */
export default function DobermanCrystals({
  active,
  speed = 1,
}: {
  active: boolean
  speed?: number
}) {
  return (
    <svg
      viewBox="0 0 457 546"
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        overflow: 'visible',
        pointerEvents: 'none',
      }}
    >
      {FACETS.map((f, i) => (
        <polygon
          key={i}
          points={f.p}
          fill={f.c}
          stroke="#070f26"
          strokeWidth={1.1}
          strokeLinejoin="round"
          style={{
            opacity: active ? 1 : 0,
            transform: active ? 'scale(1)' : 'scale(0.82)',
            transformBox: 'fill-box',
            transformOrigin: 'center',
            transition: `opacity 0.45s ease ${f.d * speed}ms, transform 0.55s ${EASE_POP} ${f.d * speed}ms`,
          }}
        />
      ))}
    </svg>
  )
}
