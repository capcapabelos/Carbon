'use client'

import useEmblaCarousel from 'embla-carousel-react'
import { useCallback } from 'react'
import styles from './ChamaCarousel.module.css'

const chamas = [
  {
    name: 'Tariq',
    role: '',
    description: '',
    video: '/avatars/tariq.mp4',
    poster: '/posters/nova.jpg',
  },
  {
    name: 'Sofía',
    role: '',
    description: '',
    video: '/avatars/sofia.mp4',
    poster: '/posters/lux.jpg',
  },
  {
    name: 'Mara',
    role: '',
    description: '',
    video: '/avatars/mara.mp4',
    poster: '/posters/mara.jpg',
  },
  {
    name: 'Thalia',
    role: '',
    description: '',
    video: '/avatars/thalia.mp4',
    poster: '/posters/thalia.jpg',
  },
  {
    name: 'Ciro',
    role: '',
    description: '',
    video: '/blue-camaleon-hero.mp4',
    poster: '/posters/ciro.jpg',
  },
  {
    name: 'Echo',
    role: '',
    description: '',
    video: '/avatars/echo.mp4',
    poster: '/posters/echo.jpg',
  },
]

export default function ChamaTeamSection() {
  const [emblaRef, emblaApi] = useEmblaCarousel({ loop: true, slidesToScroll: 1 })

  const scrollPrev = useCallback(() => emblaApi?.scrollPrev(), [emblaApi])
  const scrollNext = useCallback(() => emblaApi?.scrollNext(), [emblaApi])

  return (
    <section
      style={{
        backgroundColor: '#000000', // NEGRO ABSOLUTO
        padding: '4rem 1rem',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* Puntos en el lado izquierdo - Opacidad ajustada para fondo negro */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '50%',
          height: '100%',
          zIndex: 0,
          pointerEvents: 'none',
          backgroundImage: `radial-gradient(circle at 1.5px 1.5px, rgba(255, 255, 255, 0.04) 1.5px, transparent 1.5px)`,
          backgroundSize: '30px 30px',
          backgroundRepeat: 'repeat',
          WebkitMaskImage: `linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`,
          maskImage: `linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`,
        }}
      />

      {/* Puntos en el lado derecho - Opacidad ajustada para fondo negro */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          width: '50%',
          height: '100%',
          zIndex: 0,
          pointerEvents: 'none',
          backgroundImage: `radial-gradient(circle at 1.5px 1.5px, rgba(255, 255, 255, 0.04) 1.5px, transparent 1.5px)`,
          backgroundSize: '30px 30px',
          backgroundRepeat: 'repeat',
          WebkitMaskImage: `linear-gradient(to left, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`,
          maskImage: `linear-gradient(to left, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 60%, rgba(0,0,0,0) 100%)`,
        }}
      />

      <div style={{ position: 'relative', zIndex: 1 }}>
        <h2
          style={{
            textAlign: 'center',
            fontSize: '3.2rem',
            fontWeight: 800,
            letterSpacing: '-1px',
            lineHeight: 1.2,
            marginBottom: '3rem',
            background: 'linear-gradient(to bottom, #ffffff 30%, #666666 100%)', // Degradado más dramático sobre negro
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
          }}
        >
          Meet your Chama team.
        </h2>

        <div className={styles.embla}>
          <div className={styles.viewport} ref={emblaRef}>
            <div className={styles.container}>
              {chamas.map((chama, index) => (
                <div className={styles.slide} key={index}>
                  <div
                    className={styles.card}
                    style={{
                      aspectRatio: '2 / 3',
                      position: 'relative',
                      overflow: 'hidden',
                      borderRadius: '1.2rem', // Ligeramente más redondeado (Apple style)
                      border: '1px solid rgba(255, 255, 255, 0.1)', // Borde fino para dar relieve sobre negro
                      backgroundColor: '#111111',
                    }}
                  >
                    <video
                      src={chama.video}
                      poster={chama.poster}
                      autoPlay
                      loop
                      muted
                      playsInline
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        display: 'block',
                      }}
                    />
                  </div>
                  <div className={styles.textBlock}>
                    <h3 style={{ color: '#ffffff' }}>{chama.name}</h3>
                    <p className={styles.role} style={{ color: '#888888' }}>{chama.role}</p>
                    <p className={styles.desc} style={{ color: '#aaaaaa' }}>{chama.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <button className={styles.prev} onClick={scrollPrev}>
            ‹
          </button>
          <button className={styles.next} onClick={scrollNext}>
            ›
          </button>
        </div>
      </div>
    </section>
  )
}