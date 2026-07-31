'use client'

import { useEffect, useRef, useState } from 'react'
import DobermanCrystals from './DobermanCrystals'
import CarbonCrystals from './CarbonCrystals'
import BrainCrystals from './BrainCrystals'

// No font-family here on purpose: the landing sets one typeface on its root
// (app/landing/landingFont.ts) and the cards inherit it. This used to pin the
// system stack, which made the cards the only part of the landing speaking a
// different typeface from the BI section.
const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)'

// The wedge that sweeps in on hover, one tint per card.
//
// The cream that was here (#F2EADB) sets the character: in OKLCh it is
// L 0.939 / C 0.022 — very light, barely any chroma. These three keep that L
// and that C exactly and change ONLY the hue, taking each card's own hue from
// the accents used before: blue 248, amber 41, mauve 303. So all three read at
// the same weight and softness as the cream did; they just lean warm, cool or
// violet. Change the L or the C and the set stops matching.
const TINT = {
  carbon: '#e0edf9',   // h 248 — from #7d9ab6
  doberman: '#f9e7e0', // h  41 — from #b88a79
  brain: '#eee8f7',    // h 303 — from #7B6A94
} as const

// Two speeds, matching the arrow below: a spring on the way in, a quick
// settle on the way out (a spring played backwards looks like a bounce-out).
const WEDGE_IN = 'transform 0.42s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.18s ease'
const WEDGE_OUT = `transform 0.24s ${EASE}, opacity 0.24s ease`

function Card({
  label,
  description,
  image,
  crystals,
}: {
  label: string
  description: string
  image?: string
  crystals?: 'doberman' | 'carbon' | 'brain'
}) {
  const [hovered, setHovered] = useState(false)
  const [streamed, setStreamed] = useState('')
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    const clear = () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
        intervalRef.current = null
      }
    }

    if (hovered) {
      let i = 0
      intervalRef.current = setInterval(() => {
        i += 1
        setStreamed(description.slice(0, i))
        if (i >= description.length) clear()
      }, 16)
    } else {
      clear()
      setStreamed('')
    }

    return clear
  }, [hovered, description])

  return (
    <button
      type="button"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: 'relative',
        width: '100%',
        maxWidth: '1600px',
        minHeight: '320px',
        margin: 0,
        padding: '2.5rem 3rem',
        backgroundColor: '#ffffff',
        border: hovered
          ? '1px solid rgba(0,0,0,0.4)'
          : '1px solid rgba(0,0,0,0.18)',
        borderRadius: 0,
        overflow: 'hidden',
        appearance: 'none',
        textAlign: 'left',
        font: 'inherit',
        color: 'inherit',
        cursor: 'pointer',
        transition: `border-color 0.3s ${EASE}`,
      }}
    >
      {/* The cream wedge: the same right triangle the old corner badge used
          (points 100,0 · 0,100 · 100,100), apex on the top-right corner, base
          running along the bottom edge. It now spans HALF the card, so its tip
          lands on the horizontal midpoint — which means it is no longer
          isosceles: reaching the middle and keeping both legs equal are only
          the same thing on a square card, and the card is far wider than tall.
          The entrance sweeps right-to-left: scaleX alone, anchored to the right
          edge, so the full height is present from the first frame and the wedge
          unfurls sideways instead of popping out of the corner. The spring
          overshoots past 1 and the card's overflow:hidden absorbs the extra.
          First in the DOM so it paints UNDER the artwork and the copy. */}
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          right: 0,
          width: '50%',
          clipPath: 'polygon(100% 0, 100% 100%, 0 100%)',
          background: crystals ? TINT[crystals] : TINT.carbon,
          opacity: hovered ? 1 : 0,
          transform: hovered ? 'scaleX(1)' : 'scaleX(0)',
          transformOrigin: '100% 50%',
          transition: hovered ? WEDGE_IN : WEDGE_OUT,
          willChange: 'transform, opacity',
          pointerEvents: 'none',
        }}
      />

      {image && (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            right: 0,
            width: '42%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
          }}
        >
          <span style={{ position: 'relative', display: 'inline-block', height: 'clamp(180px, 24vw, 256px)' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={image}
              alt=""
              draggable={false}
              style={{ display: 'block', height: '100%', width: 'auto' }}
            />
            {crystals === 'doberman' && <DobermanCrystals active={hovered} />}
            {crystals === 'carbon' && <CarbonCrystals active={hovered} />}
            {crystals === 'brain' && <BrainCrystals active={hovered} />}
          </span>
        </span>
      )}

      <span
        style={{
          position: 'absolute',
          left: '3rem',
          bottom: '1.5rem',
          color: '#000000',
          fontSize: 'clamp(2rem, 3.5vw, 3rem)',
          fontWeight: 600,
          letterSpacing: '-0.03em',
          lineHeight: 1,
          transform: hovered ? 'translateY(-5.4rem)' : 'translateY(0)',
          transition: `transform 0.3s ${EASE}`,
          willChange: 'transform',
        }}
      >
        {label}
      </span>

      <p
        style={{
          position: 'absolute',
          left: '3rem',
          right: '3rem',
          bottom: '1.5rem',
          height: '4.8rem',
          margin: 0,
          overflow: 'hidden',
          color: 'rgba(0,0,0,0.6)',
          fontSize: '0.95rem',
          lineHeight: 1.6,
          maxWidth: '600px',
          opacity: hovered ? 1 : 0,
          transform: hovered ? 'translateY(0)' : 'translateY(0.5rem)',
          transition: `opacity 0.24s ${EASE}, transform 0.3s ${EASE}`,
          pointerEvents: 'none',
          willChange: 'transform, opacity',
        }}
      >
        {streamed}
      </p>

      {/* The little arrow, back where it was. Only the arrow: the navy triangle
          that used to carry it is now the cream wedge behind it, so the glyph
          just sits in it — and because that wedge is light, the stroke is ink,
          not white. Keeps the original two-speed motion, which the wedge now
          shares — a spring on the way in, a quick settle on the way out. */}
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          right: '1.25rem',
          bottom: '1.25rem',
          width: 'clamp(18px, 1.8vw, 24px)',
          height: 'clamp(18px, 1.8vw, 24px)',
          pointerEvents: 'none',
          opacity: hovered ? 1 : 0,
          transform: hovered ? 'scale(1)' : 'scale(0)',
          transformOrigin: '100% 100%',
          transition: hovered
            ? 'transform 0.42s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.18s ease'
            : `transform 0.24s ${EASE}, opacity 0.24s ease`,
        }}
      >
        <svg viewBox="0 0 24 24" width="100%" height="100%" style={{ display: 'block' }} aria-hidden="true">
          <g
            fill="none"
            stroke="#141414"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 12h14" />
            <path d="m12 5 7 7-7 7" />
          </g>
        </svg>
      </span>
    </button>
  )
}

export default function UnderDevelopmentBanner() {
  return (
    <section
      data-nav-light
      style={{
        width: '100%',
        padding: '2.5rem 2rem 6rem',
        backgroundColor: '#ffffff',
        color: '#111111',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '2rem',
        borderTop: '1px solid rgba(0,0,0,0.06)',
      }}
    >
      {/* Section heading. Same discipline as the BI home's .pageHeading —
          oversized but REGULAR weight with tight tracking, never bold — scaled
          up to the landing. The wrapper carries the cards' own max-width so the
          heading's left edge lines up with theirs. */}
      <div style={{ width: '100%', maxWidth: '1600px', marginBottom: '0.75rem' }}>
        <h2
          style={{
            margin: 0,
            color: '#000000',
            fontSize: 'clamp(1.75rem, 2.6vw, 2.5rem)',
            fontWeight: 400,
            lineHeight: 1.24,
            letterSpacing: '-0.022em',
          }}
        >
          Explore our software products.
        </h2>
      </div>

      <Card
        label="Carbon Workspace"
        description="Carbon is our autonomous governance layer — it watches every pipeline, enforces policy in real time, and keeps enterprise data provably under control."
        image="/logos/carbon-wireframe.svg"
        crystals="carbon"
      />
      <Card
        label="Doberman"
        description="Doberman is our proprietary runtime — the layer that makes the Karma engine run flawlessly on our platform, tuned end to end for performance and scale."
        image="/logos/truedoberman-wireframe.svg"
        crystals="doberman"
      />
      <Card
        label="Business Intelligence Platform"
        description="Our BI surface turns governed warehouse tables into decisions — modelled metrics, live dashboards and predictive analysis, all on the same lineage the platform already tracks."
        image="/logos/bi-wireframe.svg"
        crystals="brain"
      />
    </section>
  )
}
