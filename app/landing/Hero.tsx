'use client'

// FONT — the landing runs on one typeface, set on the landing root
// (see ./landingFont.ts). The headline is that same Plus Jakarta Sans at
// weight 400: oversized but REGULAR, never bold, which is the discipline the
// whole product follows. An h1's UA default IS bold, so it has to be stated.

import { CtaPair } from './sections/Shell'

// ============================================================================
// TOKENS
// ============================================================================

const EASE = 'cubic-bezier(0.25, 1, 0.5, 1)'

// ============================================================================
// EMBEDDED KEYFRAMES
// ============================================================================

const HERO_STYLES = `
@keyframes heroFadeInUp {
  from { opacity: 0; transform: translateY(30px); filter: blur(10px); }
  to   { opacity: 1; transform: translateY(0);    filter: blur(0); }
}
@media (max-width: 900px) {
  .hero-content-wrap { padding: 0 1.5rem !important; }
  .hero-title-h1     { font-size: 2.25rem !important; }
  .hero-lead         { font-size: 1rem !important; }
}
`

// ============================================================================
// COMPONENT
// ============================================================================

export default function NewHero() {
  return (
    <section
      style={{
        position: 'relative',
        width: '100%',
        height: '100vh',
        minHeight: '100svh',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#0b0514',
        color: '#fff',
      }}
    >
      <style dangerouslySetInnerHTML={{ __html: HERO_STYLES }} />

      {/* Background video — container-yard clip → product demo (our cut), clean hard cut, looping */}
      <video
        src="/hero-sequence.mp4"
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          // Raise the framing a touch so the tablet's top isn't clipped on
          // wide viewports (lower % = show more of the top). Tune 25%–45%.
          objectPosition: 'center 35%',
          zIndex: 1,
          pointerEvents: 'none',
        }}
      />

      {/* Readability overlay. Algo más denso que antes: ahora hay tres piezas
          de texto sobre el vídeo, no sólo un titular. */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          background:
            'linear-gradient(to bottom, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.62) 100%)',
          zIndex: 2,
          pointerEvents: 'none',
        }}
      />

      {/* Content */}
      <div
        className="hero-content-wrap"
        style={{
          position: 'relative',
          zIndex: 20,
          width: '100%',
          maxWidth: 1200,
          padding: '0 5vw',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: 0,
        }}
      >
        {/* Title */}
        <h1
          className="hero-title-h1"
          style={
            {
              fontSize: 'clamp(2.25rem, 4.6vw, 4.25rem)',
              fontWeight: 400,
              lineHeight: 1.02,
              letterSpacing: '-0.025em',
              // Antes iba en MAYÚSCULAS. Se quitó al bajar el tono: la caja
              // alta monumentaliza la frase, y lo que queremos es que se lea
              // como te lo diría una persona.
              color: '#fff',
              textShadow: '0 20px 40px rgba(0,0,0,0.5)',
              opacity: 0,
              animation: `heroFadeInUp 1s ${EASE} 0.1s forwards`,
              margin: 0,
              maxWidth: '18ch',
            } as React.CSSProperties
          }
        >
          The #1 context layer for LLMs, agents, and humans.
        </h1>

        {/* La línea que dice QUÉ es. El titular vende la promesa; ésta tiene que
            dejar claro, sin adjetivos, de qué producto estamos hablando —
            estructurado y NO estructurado, gobernado, y para quién. */}
        <p
          className="hero-lead"
          style={{
            margin: '1.75rem 0 0',
            maxWidth: '68ch',
            color: 'rgba(255,255,255,0.82)',
            fontSize: 'clamp(1rem, 1.35vw, 1.28rem)',
            lineHeight: 1.55,
            letterSpacing: '-0.01em',
            textShadow: '0 8px 24px rgba(0,0,0,0.45)',
            opacity: 0,
            animation: `heroFadeInUp 1s ${EASE} 0.28s forwards`,
          }}
        >
          
        </p>

        <div
          style={{
            marginTop: '2.25rem',
            opacity: 0,
            animation: `heroFadeInUp 1s ${EASE} 0.46s forwards`,
          }}
        >
          <CtaPair tone="dark" primaryLabel="Get started" secondaryLabel="Talk to us" />
        </div>
      </div>
    </section>
  )
}
