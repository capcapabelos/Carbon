'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import '@/styles/NewHero.css' 

export default function NewHero() {
  const router = useRouter()
  const [isMobile, setIsMobile] = useState(false)

  useEffect(() => {
    // SOLUCIÓN: Definimos el tipo explícitamente. 
    // Usamos NodeJS.Timeout para que sea compatible con el entorno de ejecución de Next.js
    let timeoutId: NodeJS.Timeout | null = null

    const checkMobile = () => {
      // Si timeoutId no es null, ejecutamos clearTimeout
      if (timeoutId) clearTimeout(timeoutId)
      
      timeoutId = setTimeout(() => {
        setIsMobile(window.innerWidth <= 768)
      }, 100)
    }
    
    checkMobile()
    window.addEventListener('resize', checkMobile)

    return () => {
      window.removeEventListener('resize', checkMobile)
      if (timeoutId) clearTimeout(timeoutId)
    }
  }, [])

  return (
    <section className="hero-section">
      {/* 1. Video Background: Cinematic y de alta calidad */}
      <div className="video-container">
        <video
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          poster="/posters/ciro.jpg"
          className="hero-video"
        >
          <source src="/blue-camaleon-hero.webm" type="video/webm" />
          <source src="/blue-camaleon-hero.mp4" type="video/mp4" />
        </video>
        <div className="hero-overlay" />
      </div>

      {/* 2. Content Container */}
      <div className="hero-content-wrapper">
        <div className="hero-pill">
          <span className="hero-pill-highlight">New</span>
          <span className="hero-pill-text">Ciro Intelligence 2.0 is here</span>
        </div>

        <h1 className="hero-title">
          Automate your <br className="hidden-mobile"/>
          <span className="hero-title-gradient">
            Business
          </span>
        </h1>

        <p className="hero-description">
          Desbloquea el verdadero potencial de tu negocio. 
          Nuestros agentes de IA transforman procesos manuales en 
          flujos de trabajo autónomos.
        </p>

        <div className="hero-actions">
          <button
            onClick={() => router.push('/sign-up')}
            className="hero-button-primary"
          >
            Empezar Ahora
          </button>
          
          <button
            onClick={() => router.push('/demo')}
            className="hero-button-secondary"
          >
            Ver Demo
          </button>
        </div>
      </div>
    </section>
  )
}