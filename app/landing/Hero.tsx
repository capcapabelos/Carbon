'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'

export default function NewHero() {
  const router = useRouter()
  const [isMobile, setIsMobile] = useState(false)

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth <= 768)
    checkMobile()
    window.addEventListener('resize', checkMobile)
    return () => window.removeEventListener('resize', checkMobile)
  }, [])

  return (
    <section
      style={{
        position: 'relative',
        height: '100vh',
        width: '100%',
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#fff',
        padding: 'clamp(3rem, 5vw, 6rem) clamp(1rem, 5vw, 3rem)', // Responsive padding for all screens
        textAlign: 'center',
      }}
    >
      {/* Video de fondo */}
      <video
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        poster="/posters/ciro.jpg"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          zIndex: 0,
        }}
        aria-hidden="true"
      >
        <source src="/blue-camaleon-hero.webm" type="video/webm" />
        <source src="/blue-camaleon-hero.mp4" type="video/mp4" />
        Your browser does not support the video tag.
      </video>

      {/* Overlay oscuro (mantenido para contraste sobre el video) */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          background: 'radial-gradient(circle at center, rgba(0, 0, 0, 0.4) 0%, rgba(0, 0, 0, 0.7) 100%)',
          zIndex: 1,
        }}
      />

      {/* Contenido del Hero */}
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          maxWidth: '960px',
          width: '100%',
          boxSizing: 'border-box',
          padding: '1.5rem',
          borderRadius: '10px',
        }}
      >
        <h1
          style={{
            textShadow: 'none', 
            // AJUSTE: Añadir un pequeño padding-bottom al H1 para dar espacio vertical extra
            paddingBottom: '0.05em', 
            paddingTop: 0,
            fontSize: 'clamp(2.5rem, 6vw, 5.5rem)',
            fontWeight: 900,
            letterSpacing: '-0.04em',
            lineHeight: 1.1,
            marginTop: 0,
            marginBottom: '1.5rem',
            color: '#fff',
          }}
        >
          example{' '}
          {isMobile ? <br /> : null}
          <span
            style={{
              textShadow: 'none', 
              background: 'linear-gradient(45deg, #DAA520, #FFD700)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              // SOLUCIÓN CLAVE: Añadir padding derecho para que la 'e' no se corte
              paddingRight: '0.05em', 
              // Usar display: inline-block para que el padding se aplique correctamente al span
              display: 'inline-block', 
            }}
          >
            example
          </span>
        </h1>

        {/* El párrafo ya no tiene text-shadow */}
        <p
          style={{
            textShadow: 'none', 
            fontSize: 'clamp(1rem, 2vw, 1.4rem)',
            color: '#e0e0e0',
            marginBottom: '2.5rem',
            lineHeight: 1.6,
            maxWidth: '700px',
            margin: '0 auto 2.5rem auto',
            fontWeight: 400,
          }}
        >
          example
        </p>

        <button
          onClick={() => router.push('/sign-up')}
          style={{
            padding: '1rem 2.5rem',
            fontSize: 'clamp(1rem, 2vw, 1.15rem)',
            borderRadius: '0.75rem',
            background: 'linear-gradient(45deg, #B8860B, #DAA520)',
            color: '#fff',
            border: 'none',
            cursor: 'pointer',
            boxShadow: 'none', 
            transition: 'all 0.3s ease',
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.05em',
            outline: 'none',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = 'translateY(-3px)'
            e.currentTarget.style.boxShadow = 'none'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = 'translateY(0)'
            e.currentTarget.style.boxShadow = 'none'
          }}
        >
          Get Started
        </button>
      </div>
    </section>
  )
}