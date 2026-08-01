'use client'

// FONT — the landing now runs on one typeface, set on the landing root
// (see ./landingFont.ts). The headline used to load Archivo Black, a
// single-weight display face; it is now the same Plus Jakarta Sans as the rest
// of the landing at weight 800, which is what carries the display impact.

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

      {/* Readability overlay */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          background:
            'linear-gradient(to bottom, rgba(0,0,0,0.35) 0%, rgba(0,0,0,0.55) 100%)',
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
              // 400, the same as the cards section heading and every heading in
              // the BI home: oversized but REGULAR weight, never bold. It has to
              // be stated because an h1's UA default IS bold — leaving it out is
              // how it landed at 700.
              fontWeight: 400,
              lineHeight: 0.98,
              letterSpacing: '-0.02em',
              textTransform: 'uppercase',
              color: '#fff',
              textShadow: '0 20px 40px rgba(0,0,0,0.5)',
              opacity: 0,
              animation: `heroFadeInUp 1s ${EASE} 0.1s forwards`,
              margin: 0,
            } as React.CSSProperties
          }
        >
          The Agentic Era runs on reliable data infraestructure.
        </h1>
      </div>
    </section>
  )
}