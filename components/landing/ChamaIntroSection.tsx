'use client'

import { useCallback } from 'react'

export default function ChamaIntroSection() {
  return (
    <section
      style={{
        position: 'relative',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        minHeight: '65vh', // Un poco más de aire para el hero intro
        padding: 'clamp(4rem, 10vw, 8rem) clamp(1rem, 5vw, 4rem)',
        textAlign: 'center',
        backgroundColor: '#000000', // NEGRO PURO
        overflow: 'hidden',
      }}
    >
      {/* Textura de puntos Lado Izquierdo - Opacidad ultra baja para elegancia */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '50%',
          height: '100%',
          zIndex: 0,
          pointerEvents: 'none',
          backgroundImage: `radial-gradient(circle at 1.5px 1.5px, rgba(255, 255, 255, 0.03) 1.5px, transparent 1.5px)`,
          backgroundSize: '30px 30px',
          backgroundRepeat: 'repeat',
          WebkitMaskImage: `linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`,
          maskImage: `linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`,
        }}
      />

      {/* Textura de puntos Lado Derecho */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          width: '50%',
          height: '100%',
          zIndex: 0,
          pointerEvents: 'none',
          backgroundImage: `radial-gradient(circle at 1.5px 1.5px, rgba(255, 255, 255, 0.03) 1.5px, transparent 1.5px)`,
          backgroundSize: '30px 30px',
          backgroundRepeat: 'repeat',
          WebkitMaskImage: `linear-gradient(to left, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`,
          maskImage: `linear-gradient(to left, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`,
        }}
      />

      <div
        style={{
          position: 'relative',
          zIndex: 1,
          maxWidth: '900px', // Un poco más ancho para Apple Typography
          width: '100%',
          boxSizing: 'border-box',
        }}
      >
        <h2
          style={{
            fontSize: 'clamp(2.5rem, 6vw, 4.5rem)', // Más grande y audaz
            fontWeight: 800,
            letterSpacing: '-0.04em', // Más tracking negativo para look vanguardista
            lineHeight: 1.05,
            marginBottom: '1.8rem',
            background: 'linear-gradient(to bottom, #ffffff 50%, #888888 100%)', // Degradado vertical Apple
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
          }}
        >
          From Node AI, we want to give meaning to your data. <br/> 
        </h2>

        <p
          style={{
            fontSize: 'clamp(1.1rem, 2.5vw, 1.4rem)',
            color: '#86868b', // El color gris exacto de los subtítulos de Apple
            maxWidth: '680px',
            margin: '0 auto',
            lineHeight: 1.5,
            fontWeight: 500,
            letterSpacing: '-0.01em',
          }}
        >
          Streamline your creative process with a team designed to execute with precision, speed, and intelligence.
        </p>
      </div>
    </section>
  )
}