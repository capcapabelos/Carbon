'use client'

import { useEffect, useRef, useState } from 'react'
import DobermanCrystals from './DobermanCrystals'
import CarbonCrystals from './CarbonCrystals'
import BrainCrystals from './BrainCrystals'
import { BRAND_COLOR, BRAND_NAME } from '@/lib/brand/wordmark'

// No font-family here on purpose: the landing sets one typeface on its root
// (app/landing/landingFont.ts) and the cards inherit it. This used to pin the
// system stack, which made the cards the only part of the landing speaking a
// different typeface from the BI section.
const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)'

/**
 * Los tres pilares de la cuña, en el orden en que ocurre el trabajo: entra el
 * dato, se gobierna, se consume.
 *
 * ⚠️ **Sólo el primero está redactado.** Los otros dos son huecos a propósito
 * (2026-08-03): se vaciaron para reescribirlos con la cuña delante, en vez de
 * dejar en pie un texto que ya no la contaba. Se renderizan como tarjetas
 * vacías para conservar la retícula de tres columnas mientras se redactan.
 *
 * Sin nombres de conectores ni cifras: se describe el TIPO de fuente, que es lo
 * que no caduca.
 */
// `id` existe para que la clave de React no dependa del título: las tarjetas 2 y
// 3 están VACÍAS a propósito (pendientes de redactar), y dos títulos vacíos
// colisionarían como clave.
const PILLARS: Array<{ id: string; title: string; description?: string; points: string[] }> = [
  {
    id: 'connect',
    title: 'Connect your data',
    description:
      'Bring data from different systems into one place without changing your architecture.',
    points: [
      'On-premises and cloud systems',
      'Relational databases and data lakes',
      'Structured and unstructured data',
      'Batch and real-time data',
    ],
  },
  { id: 'slot-2', title: '', points: [] },
  { id: 'slot-3', title: '', points: [] },
]

const pillarCardStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '1rem',
  padding: '1.75rem',
  background: '#F6F7F8',
  border: '1px solid rgba(0,0,0,0.05)',
  borderRadius: 16,
}

const pillarTitleStyle: React.CSSProperties = {
  margin: 0,
  fontSize: '1.2rem',
  fontWeight: 600,
  lineHeight: 1.3,
  letterSpacing: '-0.015em',
  color: '#111',
}

/** La frase que dice qué hace la tarjeta, entre el título y las viñetas. Peso
 *  intermedio: más oscura que un punto de la lista, más ligera que el título. */
const pillarDescriptionStyle: React.CSSProperties = {
  margin: 0,
  color: 'rgba(0,0,0,0.72)',
  fontSize: '0.98rem',
  lineHeight: 1.55,
  letterSpacing: '-0.005em',
}

const pillarListStyle: React.CSSProperties = {
  listStyle: 'none',
  padding: 0,
  margin: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: '0.7rem',
}

const pillarPointStyle: React.CSSProperties = {
  display: 'flex',
  gap: '0.6rem',
  color: 'rgba(0,0,0,0.66)',
  fontSize: '0.95rem',
  lineHeight: 1.55,
}

/** El mismo triángulo de la marca, reducido a viñeta. */
const pillarBulletStyle: React.CSSProperties = {
  flexShrink: 0,
  width: 6,
  height: 6,
  marginTop: '0.55em',
  background: BRAND_COLOR,
  clipPath: 'polygon(100% 0, 0 100%, 100% 100%)',
}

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
          Turn raw data into context you can trust.
        </h2>

        {/* Línea de apoyo. El titular nombra la cuña; los atributos —limpio,
            portable, gobernado, trazable, abierto— no caben a 2.5rem sin
            convertirse en un párrafo disfrazado de titular. Ancho limitado a
            ~62 caracteres, que es donde la lectura deja de saltar de línea. */}
        <p
          style={{
            margin: '1rem 0 0',
            maxWidth: '62ch',
            color: 'rgba(0,0,0,0.62)',
            fontSize: 'clamp(1rem, 1.15vw, 1.15rem)',
            fontWeight: 400,
            lineHeight: 1.6,
            letterSpacing: '-0.005em',
          }}
        >
           Paladio turns data from any source into a fully governed Semantic Model Graph. Built for agents, LLMs, and humans.
        </p>
      </div>

      {/* Los tres pilares de la cuña: entrada, gobierno, consumo.
          Hoy sólo el primero lleva texto — ver la nota sobre PILLARS. */}
      <div
        style={{
          width: '100%',
          maxWidth: '1600px',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          gap: '1.25rem',
        }}
      >
        {PILLARS.map((pillar) => (
          <article key={pillar.id} style={pillarCardStyle}>
            {/* Una tarjeta vacía no deja un `h3` ni un `ul` vacíos en el DOM:
                un encabezado sin texto es ruido para un lector de pantalla y
                una lista sin `li` no es HTML válido. */}
            {pillar.title && <h3 style={pillarTitleStyle}>{pillar.title}</h3>}
            {pillar.description && <p style={pillarDescriptionStyle}>{pillar.description}</p>}
            {pillar.points.length > 0 && (
              <ul style={pillarListStyle}>
                {pillar.points.map((point) => (
                  <li key={point} style={pillarPointStyle}>
                    <span aria-hidden="true" style={pillarBulletStyle} />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            )}
          </article>
        ))}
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
