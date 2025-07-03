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
        minHeight: '60vh',
        padding: 'clamp(4rem, 10vw, 8rem) clamp(1rem, 5vw, 4rem)',
        textAlign: 'center',
        backgroundColor: '#1B3766', // Color azul extraído de la imagen
        overflow: 'hidden',
      }}
    >
      {/* Puntos en el lado izquierdo */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '50%', // Cubre la mitad izquierda
          height: '100%',
          zIndex: 0,
          pointerEvents: 'none',
          backgroundImage: `radial-gradient(circle at 1.5px 1.5px, rgba(255, 255, 255, 0.07) 1.5px, transparent 1.5px)`,
          backgroundSize: '30px 30px', // Espaciado de los puntos
          backgroundRepeat: 'repeat',
          WebkitMaskImage: `linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`, // Fade out hacia el centro
          maskImage: `linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`, // Fade out hacia el centro
        }}
      />

      {/* Puntos en el lado derecho */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          width: '50%', // Cubre la mitad derecha
          height: '100%',
          zIndex: 0,
          pointerEvents: 'none',
          backgroundImage: `radial-gradient(circle at 1.5px 1.5px, rgba(255, 255, 255, 0.07) 1.5px, transparent 1.5px)`,
          backgroundSize: '30px 30px', // Espaciado de los puntos
          backgroundRepeat: 'repeat',
          WebkitMaskImage: `linear-gradient(to left, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`, // Fade out hacia el centro
          maskImage: `linear-gradient(to left, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`, // Fade out hacia el centro
        }}
      />

      <div
        style={{
          position: 'relative',
          zIndex: 1,
          maxWidth: '800px',
          width: '100%',
          boxSizing: 'border-box',
        }}
      >
        <h2
          style={{
            fontSize: 'clamp(2rem, 5vw, 4rem)',
            fontWeight: 800,
            letterSpacing: '-0.03em',
            lineHeight: 1.1,
            marginBottom: '1.5rem',
            background: 'linear-gradient(to right, #ffffff, #aaaaaa)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            textShadow: '0 2px 4px rgba(0,0,0,0.3)',
          }}
        >
          example
        </h2>

        <p
          style={{
            fontSize: 'clamp(1rem, 2.2vw, 1.25rem)',
            color: '#c0c0c0',
            maxWidth: '720px',
            margin: '1.2rem auto 0 auto',
            lineHeight: 1.7,
            fontWeight: 400,
          }}
        >
          example
        </p>
      </div>
    </section>
  )
}