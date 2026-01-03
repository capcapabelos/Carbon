'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef } from 'react'
import '@/styles/NewHero.css' 

interface SkyParticle {
  id: number;
  top: string;
  left: string;
  size: number;
  delay: string;       // Retraso del parpadeo
  opacity: number;
  floatDuration: string; // TIEMPO DE FLOTACIÓN
  floatType: string;     // TIPO DE MOVIMIENTO
}

export default function NewHero() {
  const router = useRouter()
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // --- CONFIGURACIÓN DE PARTÍCULAS "ORGÁNICAS" (AUMENTADA) ---
  const skyParticles: SkyParticle[] = [
    // Zona Izquierda (Cielo Profundo)
    { id: 1, top: '15%', left: '10%', size: 3, delay: '0s', opacity: 0.9, floatDuration: '15s', floatType: 'float-1' },
    { id: 2, top: '8%', left: '20%', size: 2, delay: '1.5s', opacity: 0.7, floatDuration: '20s', floatType: 'float-2' },
    { id: 3, top: '25%', left: '5%', size: 2.5, delay: '0.5s', opacity: 0.8, floatDuration: '18s', floatType: 'float-3' },
    { id: 12, top: '35%', left: '2%', size: 1.5, delay: '2s', opacity: 0.5, floatDuration: '22s', floatType: 'float-1' }, // Nueva
    
    // Zona Centro (Sobre montañas y título)
    { id: 4, top: '30%', left: '25%', size: 3, delay: '2.2s', opacity: 0.6, floatDuration: '25s', floatType: 'float-1' },
    { id: 5, top: '12%', left: '35%', size: 4, delay: '3s', opacity: 0.9, floatDuration: '22s', floatType: 'float-2' },
    { id: 13, top: '5%', left: '50%', size: 2, delay: '4.5s', opacity: 0.6, floatDuration: '29s', floatType: 'float-3' }, // Nueva (Centro arriba)
    
    // Zona Derecha (Claros)
    { id: 6, top: '5%', left: '45%', size: 2, delay: '1s', opacity: 0.8, floatDuration: '19s', floatType: 'float-3' },
    { id: 7, top: '20%', left: '40%', size: 3, delay: '0.2s', opacity: 0.7, floatDuration: '16s', floatType: 'float-1' },
    { id: 8, top: '10%', left: '60%', size: 2, delay: '4s', opacity: 0.6, floatDuration: '28s', floatType: 'float-2' },
    { id: 14, top: '28%', left: '85%', size: 2.5, delay: '1.8s', opacity: 0.7, floatDuration: '21s', floatType: 'float-1' }, // Nueva
    { id: 15, top: '15%', left: '90%', size: 2, delay: '3.2s', opacity: 0.6, floatDuration: '26s', floatType: 'float-2' }, // Nueva
    
    // Micro Estrellas (Relleno sutil disperso)
    { id: 10, top: '18%', left: '15%', size: 1.5, delay: '1.2s', opacity: 0.5, floatDuration: '30s', floatType: 'float-3' },
    { id: 11, top: '35%', left: '12%', size: 1.5, delay: '3.5s', opacity: 0.5, floatDuration: '24s', floatType: 'float-1' },
    { id: 16, top: '8%', left: '75%', size: 1.5, delay: '0.8s', opacity: 0.4, floatDuration: '32s', floatType: 'float-3' }, // Nueva
    { id: 17, top: '40%', left: '92%', size: 1.8, delay: '2.5s', opacity: 0.5, floatDuration: '23s', floatType: 'float-2' }, // Nueva
    { id: 18, top: '22%', left: '68%', size: 1.5, delay: '1.1s', opacity: 0.5, floatDuration: '27s', floatType: 'float-1' }, // Nueva
  ]

  // Canvas: Fondo de "ruido" estelar (Deep Space)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width: number, height: number
    let stars: any[] = []
    
    const init = () => {
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = width
      canvas.height = height
      
      // AUMENTADO: De 40 a 150 estrellas para mayor densidad en el fondo
      stars = Array.from({ length: 150 }, () => ({
        x: Math.random() * width,
        y: Math.random() * (height * 0.6), // Expandido ligeramente hacia abajo (60% altura)
        size: Math.random() * 1.5,         // Ligeramente más variedad en tamaño
        opacity: Math.random() * 0.6,      // Un poco más visibles
        speed: Math.random() * 0.05 
      }))
    }

    let animationFrameId: number
    const animate = () => {
      ctx.clearRect(0, 0, width, height)
      stars.forEach(s => {
        s.x -= s.speed
        if(s.x < 0) s.x = width
        
        ctx.beginPath()
        ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(255, 255, 255, ${s.opacity})`
        ctx.fill()
      })
      animationFrameId = requestAnimationFrame(animate)
    }

    window.addEventListener('resize', init)
    init()
    animate()

    return () => {
      window.removeEventListener('resize', init)
      cancelAnimationFrame(animationFrameId)
    }
  }, [])

  return (
    <section className="hero-section">
      <canvas ref={canvasRef} className="hero-canvas" />
      
      <div className="hero-banner-container">
        <img 
            src="/images/ciro-space.webp"  
            alt="Storely AI Space Background" 
            className="hero-banner-img" 
        />
        
        {/* --- PARTÍCULAS DEL CIELO (FLOTANTES) --- */}
        {skyParticles.map((p) => (
          <div 
            key={p.id}
            className={`sky-particle ${p.floatType}`} 
            style={{
              top: p.top,
              left: p.left,
              width: `${p.size}px`,
              height: `${p.size}px`,
              opacity: p.opacity,
              animationDuration: `${p.floatDuration}, 3s` 
            } as React.CSSProperties} 
          />
        ))}

        {/* --- ESTRELLA FUGAZ --- */}
        <div className="shooting-star-container">
           <div className="shooting-star"></div>
        </div>

      </div>

      <div className="hero-overlay" />

      <div className="hero-content-wrapper">
        <div className="hero-pill">
          <span className="hero-pill-highlight">New</span>
          <span className="hero-pill-text">Storely 2.0 is here</span>
        </div>
        <h1 className="hero-title">
          Automate your <br className="hidden-mobile"/>
          <span className="hero-title-gradient">Commerce</span>
        </h1>
        <p className="hero-description">
          Desbloquea el verdadero potencial de tu negocio con agentes autónomos.
        </p>
        <div className="hero-actions">
          <button onClick={() => router.push('/sign-up')} className="hero-button-primary">
            Empezar Ahora
          </button>
          <button onClick={() => router.push('/demo')} className="hero-button-secondary">
            Ver Demo
          </button>
        </div>
      </div>
    </section>
  )
}