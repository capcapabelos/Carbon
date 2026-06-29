'use client'

import { useEffect, useRef, useState } from 'react'
import DobermanCrystals from './DobermanCrystals'
import CarbonCrystals from './CarbonCrystals'

const FONT =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif'
const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)'

function Card({
  label,
  description,
  image,
  crystals,
}: {
  label: string
  description: string
  image?: string
  crystals?: 'doberman' | 'carbon'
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
        appearance: 'none',
        textAlign: 'left',
        font: 'inherit',
        color: 'inherit',
        cursor: 'pointer',
        transition: `border-color 0.3s ${EASE}`,
      }}
    >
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
          </span>
        </span>
      )}

      <span
        style={{
          position: 'absolute',
          left: '3rem',
          bottom: '1.5rem',
          fontFamily: FONT,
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
          fontFamily: FONT,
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

      {/* Corner triangle (public/logos/logo.svg shape) that pops on hover with
          a static lucide arrow-right in its body, inviting a click. */}
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          right: 0,
          bottom: 0,
          width: 'clamp(54px, 5.5vw, 74px)',
          height: 'clamp(54px, 5.5vw, 74px)',
          pointerEvents: 'none',
          opacity: hovered ? 1 : 0,
          transform: hovered ? 'scale(1)' : 'scale(0)',
          transformOrigin: '100% 100%',
          transition: hovered
            ? 'transform 0.42s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.18s ease'
            : `transform 0.24s ${EASE}, opacity 0.24s ease`,
        }}
      >
        <svg viewBox="0 0 100 100" width="100%" height="100%" style={{ display: 'block' }} aria-hidden="true">
          <polygon points="100,0 0,100 100,100" fill="#0b1d44" />
          <g
            transform="translate(54.3 54.3) scale(1.35)"
            fill="none"
            stroke="#ffffff"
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
    </section>
  )
}
