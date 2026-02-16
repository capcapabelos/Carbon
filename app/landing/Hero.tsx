'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef } from 'react'

// ============================================================================
// TYPES
// ============================================================================

interface SkyParticle {
  id: number;
  top: string;
  left: string;
  size: number;
  delay: string;
  opacity: number;
  floatDuration: string;
  floatType: string;
}

// ============================================================================
// TOKENS
// ============================================================================

const EASE = 'cubic-bezier(0.25, 1, 0.5, 1)';
const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif';
const GOLD = 'linear-gradient(135deg, #FFF8E1 0%, #FFD700 25%, #FDB931 50%, #D4AF37 75%, #B8860B 100%)';

// ============================================================================
// EMBEDDED KEYFRAMES + CLASSES (cannot be done inline)
// ============================================================================

const HERO_STYLES = `
@keyframes heroFadeInUp {
  from { opacity: 0; transform: translateY(30px); filter: blur(10px); }
  to   { opacity: 1; transform: translateY(0);    filter: blur(0); }
}
@keyframes heroTextShimmer {
  0%   { background-position: 0% 50%; }
  100% { background-position: 100% 50%; }
}
@keyframes heroFloatOne {
  0%   { transform: translate(0, 0); }
  50%  { transform: translate(15px, -10px); }
  100% { transform: translate(0, 0); }
}
@keyframes heroFloatTwo {
  0%   { transform: translate(0, 0); }
  50%  { transform: translate(-10px, 15px); }
  100% { transform: translate(0, 0); }
}
@keyframes heroFloatThree {
  0%   { transform: translate(0, 0); }
  50%  { transform: translate(10px, 10px); }
  100% { transform: translate(0, 0); }
}
@keyframes heroStarTwinkle {
  0%, 100% { opacity: 0.5; transform: scale(0.9); }
  50%      { opacity: 1;   transform: scale(1.1); box-shadow: 0 0 12px 2px rgba(150,220,255,0.6); }
}
@keyframes heroShoot {
  0%   { transform: translateX(0);      opacity: 0; }
  10%  {                                 opacity: 1; }
  20%  { transform: translateX(-300px);  opacity: 0; }
  100% {                                 opacity: 0; }
}
.hero-float-1 { animation-name: heroFloatOne,   heroStarTwinkle; }
.hero-float-2 { animation-name: heroFloatTwo,   heroStarTwinkle; }
.hero-float-3 { animation-name: heroFloatThree, heroStarTwinkle; }
.hero-btn-primary:hover  { transform: scale(1.03); box-shadow: 0 0 25px rgba(255,255,255,0.3); }
.hero-btn-secondary:hover { background: rgba(255,255,255,0.15); border-color: #fff; }

@media (max-width: 900px) {
  .hero-content-wrap {
    align-items: center !important;
    text-align: center !important;
    padding: 0 1.5rem !important;
  }
  .hero-title-h1  { font-size: 3rem !important; }
  .hero-desc      { margin-left: auto; margin-right: auto; text-align: center; }
  .hero-actions-w  { justify-content: center; width: 100%; }
  .hero-sky-p     { transform: scale(0.6) !important; }
}
`;

// ============================================================================
// PARTICLES DATA
// ============================================================================

const SKY_PARTICLES: SkyParticle[] = [
  { id: 1,  top: '15%', left: '10%', size: 3,   delay: '0s',   opacity: 0.9, floatDuration: '15s', floatType: 'hero-float-1' },
  { id: 2,  top: '8%',  left: '20%', size: 2,   delay: '1.5s', opacity: 0.7, floatDuration: '20s', floatType: 'hero-float-2' },
  { id: 3,  top: '25%', left: '5%',  size: 2.5, delay: '0.5s', opacity: 0.8, floatDuration: '18s', floatType: 'hero-float-3' },
  { id: 12, top: '35%', left: '2%',  size: 1.5, delay: '2s',   opacity: 0.5, floatDuration: '22s', floatType: 'hero-float-1' },
  { id: 4,  top: '30%', left: '25%', size: 3,   delay: '2.2s', opacity: 0.6, floatDuration: '25s', floatType: 'hero-float-1' },
  { id: 5,  top: '12%', left: '35%', size: 4,   delay: '3s',   opacity: 0.9, floatDuration: '22s', floatType: 'hero-float-2' },
  { id: 13, top: '5%',  left: '50%', size: 2,   delay: '4.5s', opacity: 0.6, floatDuration: '29s', floatType: 'hero-float-3' },
  { id: 6,  top: '5%',  left: '45%', size: 2,   delay: '1s',   opacity: 0.8, floatDuration: '19s', floatType: 'hero-float-3' },
  { id: 7,  top: '20%', left: '40%', size: 3,   delay: '0.2s', opacity: 0.7, floatDuration: '16s', floatType: 'hero-float-1' },
  { id: 8,  top: '10%', left: '60%', size: 2,   delay: '4s',   opacity: 0.6, floatDuration: '28s', floatType: 'hero-float-2' },
  { id: 14, top: '28%', left: '85%', size: 2.5, delay: '1.8s', opacity: 0.7, floatDuration: '21s', floatType: 'hero-float-1' },
  { id: 15, top: '15%', left: '90%', size: 2,   delay: '3.2s', opacity: 0.6, floatDuration: '26s', floatType: 'hero-float-2' },
  { id: 10, top: '18%', left: '15%', size: 1.5, delay: '1.2s', opacity: 0.5, floatDuration: '30s', floatType: 'hero-float-3' },
  { id: 11, top: '35%', left: '12%', size: 1.5, delay: '3.5s', opacity: 0.5, floatDuration: '24s', floatType: 'hero-float-1' },
  { id: 16, top: '8%',  left: '75%', size: 1.5, delay: '0.8s', opacity: 0.4, floatDuration: '32s', floatType: 'hero-float-3' },
  { id: 17, top: '40%', left: '92%', size: 1.8, delay: '2.5s', opacity: 0.5, floatDuration: '23s', floatType: 'hero-float-2' },
  { id: 18, top: '22%', left: '68%', size: 1.5, delay: '1.1s', opacity: 0.5, floatDuration: '27s', floatType: 'hero-float-1' },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function NewHero() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Canvas star field
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width: number, height: number;
    let stars: { x: number; y: number; size: number; opacity: number; speed: number }[] = [];

    const init = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width;
      canvas.height = height;
      stars = Array.from({ length: 150 }, () => ({
        x: Math.random() * width,
        y: Math.random() * (height * 0.7),
        size: Math.random() * 1.5,
        opacity: Math.random() * 0.6,
        speed: Math.random() * 0.05,
      }));
    };

    let raf: number;
    const animate = () => {
      ctx.clearRect(0, 0, width, height);
      for (const s of stars) {
        s.x -= s.speed;
        if (s.x < 0) s.x = width;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,255,255,${s.opacity})`;
        ctx.fill();
      }
      raf = requestAnimationFrame(animate);
    };

    window.addEventListener('resize', init);
    init();
    animate();
    return () => {
      window.removeEventListener('resize', init);
      cancelAnimationFrame(raf);
    };
  }, []);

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
        fontFamily: FONT,
        backgroundColor: '#0b0514',
        color: '#fff',
      }}
    >
      {/* Embedded keyframes */}
      <style dangerouslySetInnerHTML={{ __html: HERO_STYLES }} />

      {/* Canvas layer */}
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute', top: 0, left: 0,
          width: '100%', height: '100%',
          zIndex: 1, pointerEvents: 'none', opacity: 0.4,
        }}
      />

      {/* Banner layer */}
      <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', zIndex: 2, overflow: 'hidden' }}>
        <img
          src="/images/ciro-space.webp"
          alt="Storely AI Space Background"
          style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center' }}
        />

        {/* Sky particles */}
        {SKY_PARTICLES.map((p) => (
          <div
            key={p.id}
            className={`${p.floatType} hero-sky-p`}
            style={{
              position: 'absolute',
              top: p.top,
              left: p.left,
              width: p.size,
              height: p.size,
              opacity: p.opacity,
              backgroundColor: '#fff',
              borderRadius: '50%',
              zIndex: 10,
              pointerEvents: 'none',
              boxShadow: '0 0 2px 0px rgba(255,255,255,1), 0 0 8px 1px rgba(100,200,255,0.4)',
              animationTimingFunction: 'ease-in-out, ease-in-out',
              animationIterationCount: 'infinite, infinite',
              animationDuration: `${p.floatDuration}, 3s`,
            } as React.CSSProperties}
          />
        ))}

        {/* Shooting star */}
        <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '50%', zIndex: 9, transform: 'rotate(-45deg)', pointerEvents: 'none' }}>
          <div
            style={{
              position: 'absolute', top: 0, left: '50%',
              width: 100, height: 1,
              background: 'linear-gradient(to right, rgba(255,255,255,0), rgba(255,255,255,1))',
              opacity: 0,
              animation: 'heroShoot 8s ease-in-out infinite',
              animationDelay: '2s',
            }}
          />
        </div>
      </div>

      {/* Gradient overlay */}
      <div
        style={{
          position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
          background: 'linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0.6) 100%)',
          zIndex: 3, pointerEvents: 'none',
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
          alignItems: 'flex-start',
          textAlign: 'left',
          gap: 0,
        }}
      >
        {/* Pill */}
        <div
          style={{
            display: 'inline-flex', alignItems: 'center', gap: '0.6rem',
            padding: '0.35rem 0.8rem 0.35rem 0.35rem',
            marginBottom: '1.5rem',
            background: 'rgba(255,255,255,0.06)',
            border: '1px solid rgba(255,255,255,0.12)',
            backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
            borderRadius: 100, fontSize: '0.8rem', color: '#fff',
            boxShadow: '0 4px 20px rgba(0,0,0,0.1)',
            opacity: 0, animation: `heroFadeInUp 1s ${EASE} forwards`,
          }}
        >
          <span
            style={{
              background: '#fff', color: '#000', fontWeight: 600,
              padding: '0.15rem 0.6rem', borderRadius: 100,
              fontSize: '0.65rem', textTransform: 'uppercase', letterSpacing: '0.5px',
            }}
          >
            New
          </span>
          <span>Storely 2.0 is here</span>
        </div>

        {/* Title */}
        <h1
          className="hero-title-h1"
          style={{
            fontSize: 'clamp(3.2rem, 5.5vw, 5.5rem)',
            fontWeight: 600,
            lineHeight: 0.95,
            letterSpacing: '-0.03em',
            color: '#fff',
            marginBottom: '1.5rem',
            textShadow: '0 20px 40px rgba(0,0,0,0.5)',
            opacity: 0, animation: `heroFadeInUp 1s ${EASE} 0.1s forwards`,
            margin: 0, marginBottom: '1.5rem',
          } as React.CSSProperties}
        >
          Business automation <br />
          <span style={{ display: 'block', fontWeight: 400, color: 'rgba(255,255,255,0.95)' }}>
            is{' '}
            <span
              style={{
                fontWeight: 600,
                background: GOLD,
                backgroundSize: '200% auto',
                WebkitBackgroundClip: 'text',
                backgroundClip: 'text',
                color: 'transparent',
                WebkitTextFillColor: 'transparent',
                animation: 'heroTextShimmer 4s ease-in-out infinite alternate',
                filter: 'drop-shadow(0 0 25px rgba(255,215,0,0.2))',
              } as React.CSSProperties}
            >
              here.
            </span>
          </span>
        </h1>

        {/* Description */}
        <p
          className="hero-desc"
          style={{
            maxWidth: 480,
            fontSize: 'clamp(1.1rem, 1.2vw, 1.25rem)',
            lineHeight: 1.55,
            color: 'rgba(255,255,255,0.75)',
            fontWeight: 400,
            marginBottom: '2.5rem',
            marginTop: 0,
            opacity: 0, animation: `heroFadeInUp 1s ${EASE} 0.2s forwards`,
          }}
        >
          Desbloquea el verdadero potencial de tu negocio con agentes autónomos que trabajan mientras tú descansas.
        </p>

        {/* Actions */}
        <div
          className="hero-actions-w"
          style={{
            display: 'flex', gap: '1rem',
            opacity: 0, animation: `heroFadeInUp 1s ${EASE} 0.3s forwards`,
          }}
        >
          <button
            className="hero-btn-primary"
            onClick={() => router.push('/sign-up')}
            style={{
              padding: '0.9rem 2.2rem', borderRadius: 100,
              background: '#fff', color: '#000', fontWeight: 500,
              fontSize: '1rem', border: 'none', cursor: 'pointer',
              fontFamily: FONT,
              transition: `transform 0.3s cubic-bezier(0.34,1.56,0.64,1), box-shadow 0.3s ease`,
            }}
          >
            Empezar Ahora
          </button>
          <button
            className="hero-btn-secondary"
            onClick={() => router.push('/demo')}
            style={{
              padding: '0.9rem 2.2rem', borderRadius: 100,
              background: 'rgba(255,255,255,0.05)',
              border: '1px solid rgba(255,255,255,0.2)',
              color: '#fff', fontWeight: 500, fontSize: '1rem',
              backdropFilter: 'blur(10px)',
              cursor: 'pointer', fontFamily: FONT,
              transition: 'all 0.3s ease',
            }}
          >
            Ver Demo
          </button>
        </div>
      </div>
    </section>
  );
}