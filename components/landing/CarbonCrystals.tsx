'use client'

import { FACETS } from './carbonFacets'

const EASE_POP = 'cubic-bezier(0.2, 0.85, 0.25, 1)'

/**
 * Inline crystal overlay for the Carbon (whale) card.
 *
 * Sits pixel-perfect on top of the grey carbon-wireframe (same viewBox + geometry),
 * and each facet fades + pops into its blue/turquoise one by one. Delays ripple out
 * from the eye so the crystals light up in rings whenever `active` flips on.
 */
export default function CarbonCrystals({
  active,
  speed = 1,
}: {
  active: boolean
  speed?: number
}) {
  return (
    <svg
      viewBox="0 0 456 428"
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
          stroke="#07223b"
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
