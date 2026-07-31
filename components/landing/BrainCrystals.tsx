'use client'

import { FACETS, LEAD, VIEWBOX } from './biFacets'

const EASE_POP = 'cubic-bezier(0.2, 0.85, 0.25, 1)'

/**
 * Inline crystal overlay for the Business Intelligence (brain) card.
 *
 * The crystal brain is ALWAYS visible — bi-wireframe.svg draws the very same
 * mosaic underneath in neutral glass (identical geometry, identical lead,
 * identical OKLab lightness, chroma 0), so this overlay only has to switch the
 * colour on. Keep strokeWidth in step with that file's stroke-width or the lead
 * thickens on hover. Hence fill-opacity/stroke-opacity animate rather than
 * opacity+scale: a scale pop would tear the tiling apart, and the panes must
 * never move, only light up. Delays ripple out from the frontal pole.
 *
 * The facets are a constrained Delaunay triangulation in which every lobe
 * boundary and every sulcal line is a constraint edge (measured: 335/335
 * constraints survive), so the glass itself composes the anatomy rather than
 * sitting on top of a drawing.
 */
export default function BrainCrystals({
  active,
  speed = 1,
}: {
  active: boolean
  speed?: number
}) {
  return (
    <svg
      viewBox={VIEWBOX}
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
          stroke={LEAD}
          strokeWidth={1.4}
          strokeLinejoin="round"
          style={{
            fillOpacity: active ? 1 : 0,
            strokeOpacity: active ? 1 : 0,
            transition: `fill-opacity 0.42s ${EASE_POP} ${f.d * speed}ms, stroke-opacity 0.3s ease ${f.d * speed}ms`,
          }}
        />
      ))}
    </svg>
  )
}
