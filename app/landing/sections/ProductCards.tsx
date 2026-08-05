'use client'

/**
 * Las tres tarjetas de producto, al final de la página.
 *
 * Vienen del antiguo `UnderDevelopmentBanner`, del que se conserva la tarjeta
 * entera —cuña que barre en hover, título que sube, descripción que se
 * teclea, flecha con muelle— y se retira lo que ya cuenta el resto de la
 * landing: el titular de sección y la retícula de tres pilares que llevaba dos
 * huecos sin redactar.
 *
 * Están las últimas por una razón de orden, no de importancia: primero se
 * compra la propuesta (contexto gobernado, listo para agentes), y sólo después
 * importa por qué puertas se entra.
 */

import { useEffect, useRef, useState } from 'react'
import DobermanCrystals from '@/components/landing/DobermanCrystals'
import CarbonCrystals from '@/components/landing/CarbonCrystals'
import BrainCrystals from '@/components/landing/BrainCrystals'
import { MAXW, SectionHead, TONE } from './Shell'

const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)'

// La cuña que barre en hover, un tinte por tarjeta.
//
// El crema original (#F2EADB) fija el carácter: en OKLCh es L 0.939 / C 0.022 —
// muy claro, casi sin croma. Estos tres mantienen esa L y esa C EXACTAS y
// cambian sólo el tono: azul 248, ámbar 41, malva 303. Cambia la L o la C y el
// juego deja de casar.
const TINT = {
  carbon: '#e0edf9',
  doberman: '#f9e7e0',
  brain: '#eee8f7',
} as const

// Dos velocidades, como la flecha: muelle al entrar, asentamiento rápido al
// salir (un muelle al revés parece un rebote).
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
        minHeight: '320px',
        margin: 0,
        padding: '2.5rem 3rem',
        backgroundColor: '#ffffff',
        border: hovered ? '1px solid rgba(0,0,0,0.4)' : '1px solid rgba(0,0,0,0.18)',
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
      {/* La cuña crema: el mismo triángulo rectángulo del antiguo distintivo de
          esquina (100,0 · 0,100 · 100,100), vértice arriba a la derecha y base
          por el borde inferior. Ocupa la MITAD de la tarjeta, así que su punta
          cae en el centro horizontal. Entra de derecha a izquierda con
          `scaleX` anclado al borde derecho: la altura completa está desde el
          primer fotograma y la cuña se despliega de lado en vez de salir
          disparada de la esquina. Va primero en el DOM para pintar DEBAJO. */}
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
          <span
            style={{
              position: 'relative',
              display: 'inline-block',
              height: 'clamp(180px, 24vw, 256px)',
            }}
          >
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

      {/* Sólo la flecha: el triángulo que la llevaba es ahora la cuña crema de
          detrás, así que el trazo es tinta y no blanco. */}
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
          <g fill="none" stroke="#141414" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12h14" />
            <path d="m12 5 7 7-7 7" />
          </g>
        </svg>
      </span>
    </button>
  )
}

export default function ProductCards() {
  return (
    <section
      data-nav-light=""
      style={{
        width: '100%',
        padding: 'clamp(4rem, 8vw, 7rem) 2rem',
        backgroundColor: '#ffffff',
        color: '#111111',
        borderTop: `1px solid ${TONE.light.line}`,
      }}
    >
      <div style={{ width: '100%', maxWidth: MAXW, margin: '0 auto' }}>
        <SectionHead
          eyebrow=""
          title={<>Explore our software products.</>}
          lead=""
        />

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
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
        </div>
      </div>
    </section>
  )
}
