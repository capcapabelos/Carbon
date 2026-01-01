'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import '@/styles/NewHero.css' 

export default function NewHero() {
  const router = useRouter()
  const [isMobile, setIsMobile] = useState(false)

  useEffect(() => {
    // Un debounce simple para optimizar el rendimiento en resize
    let timeoutId = null
    const checkMobile = () => {
      clearTimeout(timeoutId)
      timeoutId = setTimeout(() => setIsMobile(window.innerWidth <= 768), 100)
    }
    
    checkMobile()
    window.addEventListener('resize', checkMobile)
    return () => {
      window.removeEventListener('resize', checkMobile)
      clearTimeout(timeoutId)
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
        {/* Overlay integrado en el contenedor del video para mejor mezcla */}
        <div className="hero-overlay" />
      </div>

      {/* 2. Content Container */}
      <div className="hero-content-wrapper">
        
        {/* Apple-style Pill: Efecto Glass refinado */}
        <div className="hero-pill">
          <span className="hero-pill-highlight">New</span>
          <span className="hero-pill-text">Ciro Intelligence 2.0 is here</span>
        </div>

        {/* Main Headline */}
        <h1 className="hero-title">
          Automate your <br className="hidden-mobile"/>
          <span className="hero-title-gradient">
            Bussines
          </span>
        </h1>

        {/* Subtitle: Optimizado para lectura máxima */}
        <p className="hero-description">
          Desbloquea el verdadero potencial de tu negocio. 
          Nuestros agentes de IA transforman procesos manuales en 
          flujos de trabajo autónomos.
        </p>

        {/* Action Buttons: Física y brillos mejorados */}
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