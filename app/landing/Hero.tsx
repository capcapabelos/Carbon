'use client'

import { useEffect, useRef, useCallback } from 'react'

// ============================================================================
// TYPES
// ============================================================================

interface Star {
  x: number
  y: number
  z: number // depth layer 0..1
  size: number
  baseAlpha: number
  twinkleSpeed: number
  twinklePhase: number
  color: { r: number; g: number; b: number }
}

interface FilamentNode {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
  color: { r: number; g: number; b: number }
  life: number
  maxLife: number
  cluster: number
}

interface ShootingStar {
  x: number
  y: number
  vx: number
  vy: number
  length: number
  alpha: number
  life: number
  maxLife: number
  trail: { x: number; y: number; alpha: number }[]
}

interface NebulaCloud {
  x: number
  y: number
  radius: number
  color: { r: number; g: number; b: number }
  alpha: number
  pulseSpeed: number
  pulsePhase: number
}

// ============================================================================
// TOKENS
// ============================================================================

const EASE = 'cubic-bezier(0.25, 1, 0.5, 1)'
const FONT =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif'
const GOLD =
  'linear-gradient(135deg, #FFF8E1 0%, #FFD700 25%, #FDB931 50%, #D4AF37 75%, #B8860B 100%)'

// Particle palette — blues, cyans, warm whites, subtle gold
const STAR_COLORS = [
  { r: 200, g: 220, b: 255 }, // cool white
  { r: 150, g: 200, b: 255 }, // soft blue
  { r: 100, g: 180, b: 255 }, // mid blue
  { r: 180, g: 230, b: 255 }, // ice
  { r: 255, g: 240, b: 200 }, // warm white
  { r: 255, g: 220, b: 150 }, // gold hint
  { r: 220, g: 200, b: 255 }, // lavender
]

const FILAMENT_COLORS = [
  { r: 80, g: 140, b: 220 },
  { r: 100, g: 160, b: 255 },
  { r: 60, g: 120, b: 200 },
  { r: 140, g: 180, b: 255 },
  { r: 90, g: 100, b: 180 },
]

const NEBULA_COLORS = [
  { r: 60, g: 80, b: 180 },
  { r: 80, g: 60, b: 160 },
  { r: 40, g: 100, b: 200 },
  { r: 100, g: 80, b: 200 },
]

// ============================================================================
// CONFIG
// ============================================================================

const STAR_COUNT = 180
const FILAMENT_COUNT = 55
const NEBULA_COUNT = 4
const SKY_CEILING = 0.45 // particles only in top 45% of canvas
const FILAMENT_CONNECTION_DIST = 100

// ============================================================================
// EMBEDDED KEYFRAMES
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
@media (max-width: 900px) {
  .hero-content-wrap {
    align-items: center !important;
    text-align: center !important;
    padding: 0 1.5rem !important;
  }
  .hero-title-h1  { font-size: 2.5rem !important; }
  .hero-desc      { margin-left: auto; margin-right: auto; text-align: center; }
}
`

// ============================================================================
// HELPERS
// ============================================================================

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t
}

function rand(min: number, max: number) {
  return Math.random() * (max - min) + min
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function NewHero() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const animRef = useRef<number>(0)

  const initParticleSystem = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return null

    let width = window.innerWidth
    let height = window.innerHeight
    canvas.width = width
    canvas.height = height

    const skyH = height * SKY_CEILING

    // --- Generate Stars ---
    const stars: Star[] = Array.from({ length: STAR_COUNT }, () => ({
      x: rand(0, width),
      y: rand(0, skyH),
      z: Math.random(),
      size: rand(0.25, 1.7),
      baseAlpha: rand(0.08, 0.5),
      twinkleSpeed: rand(0.3, 2),
      twinklePhase: rand(0, Math.PI * 2),
      color: pick(STAR_COLORS),
    }))

    // --- Generate Filament Nodes ---
    // Cluster-based: nodes orbit around cluster centers
    const clusterCenters = Array.from({ length: 4 }, () => ({
      x: rand(width * 0.05, width * 0.95),
      y: rand(skyH * 0.05, skyH * 0.85),
    }))

    const filaments: FilamentNode[] = Array.from(
      { length: FILAMENT_COUNT },
      (_, i) => {
        const cluster = i % clusterCenters.length
        const center = clusterCenters[cluster]
        const angle = rand(0, Math.PI * 2)
        const dist = rand(20, 180)
        return {
          x: center.x + Math.cos(angle) * dist,
          y: center.y + Math.sin(angle) * dist,
          vx: rand(-0.02, 0.02),
          vy: rand(-0.015, 0.015),
          size: rand(0.6, 1.6),
          alpha: rand(0.05, 0.2),
          color: pick(FILAMENT_COLORS),
          life: rand(0, 1000),
          maxLife: rand(800, 2000),
          cluster,
        }
      }
    )

    // --- Generate Nebula Clouds ---
    const nebulae: NebulaCloud[] = Array.from(
      { length: NEBULA_COUNT },
      () => ({
        x: rand(width * 0.05, width * 0.85),
        y: rand(skyH * 0.1, skyH * 0.7),
        radius: rand(80, 200),
        color: pick(NEBULA_COLORS),
        alpha: rand(0.008, 0.022),
        pulseSpeed: rand(0.3, 0.8),
        pulsePhase: rand(0, Math.PI * 2),
      })
    )

    // --- Shooting Stars ---
    let shootingStars: ShootingStar[] = []
    let nextShoot = rand(9000, 16000)
    let shootTimer = 0

    const spawnShootingStar = () => {
      const startX = rand(width * 0.1, width * 0.9)
      const startY = rand(0, skyH * 0.2)
      const angle = rand(Math.PI * 0.7, Math.PI * 0.85) // diagonal left, never vertical
      const speed = rand(5, 9)
      shootingStars.push({
        x: startX,
        y: startY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        length: rand(70, 130),
        alpha: 1,
        life: 0,
        maxLife: rand(45, 85),
        trail: [],
      })
    }

    return {
      stars,
      filaments,
      nebulae,
      shootingStars,
      clusterCenters,
      ctx,
      width,
      height,
      skyH,
      shootTimer,
      nextShoot,
      spawnShootingStar,
      resize: () => {
        width = window.innerWidth
        height = window.innerHeight
        canvas.width = width
        canvas.height = height
        return { width, height, skyH: height * SKY_CEILING }
      },
    }
  }, [])

  useEffect(() => {
    const system = initParticleSystem()
    if (!system) return

    let {
      stars,
      filaments,
      nebulae,
      shootingStars,
      ctx,
      width,
      height,
      skyH,
      shootTimer,
      nextShoot,
      spawnShootingStar,
    } = system

    let time = 0
    let lastTime = performance.now()

    const handleResize = () => {
      const dims = system.resize()
      width = dims.width
      height = dims.height
      skyH = dims.skyH
    }

    window.addEventListener('resize', handleResize)

    const animate = (now: number) => {
      const dt = Math.min((now - lastTime) / 16.67, 3) // normalize to ~60fps
      lastTime = now
      time += dt

      ctx.clearRect(0, 0, width, height)

      // ---- NEBULA CLOUDS (radial gradients, very subtle) ----
      for (const neb of nebulae) {
        const pulse =
          Math.sin(time * 0.02 * neb.pulseSpeed + neb.pulsePhase) * 0.5 + 0.5
        const alpha = neb.alpha * (0.7 + pulse * 0.3)
        const grad = ctx.createRadialGradient(
          neb.x,
          neb.y,
          0,
          neb.x,
          neb.y,
          neb.radius
        )
        grad.addColorStop(
          0,
          `rgba(${neb.color.r},${neb.color.g},${neb.color.b},${alpha})`
        )
        grad.addColorStop(
          0.5,
          `rgba(${neb.color.r},${neb.color.g},${neb.color.b},${alpha * 0.4})`
        )
        grad.addColorStop(
          1,
          `rgba(${neb.color.r},${neb.color.g},${neb.color.b},0)`
        )
        ctx.fillStyle = grad
        ctx.fillRect(
          neb.x - neb.radius,
          neb.y - neb.radius,
          neb.radius * 2,
          neb.radius * 2
        )
      }

      // ---- FILAMENT CONNECTIONS (galactic web) ----
      ctx.lineWidth = 0.4
      for (let i = 0; i < filaments.length; i++) {
        const a = filaments[i]
        for (let j = i + 1; j < filaments.length; j++) {
          const b = filaments[j]
          const dx = a.x - b.x
          const dy = a.y - b.y
          const dist = Math.sqrt(dx * dx + dy * dy)
          if (dist < FILAMENT_CONNECTION_DIST && a.cluster === b.cluster) {
            const lineAlpha =
              (1 - dist / FILAMENT_CONNECTION_DIST) *
              0.18 *
              Math.min(a.alpha, b.alpha) *
              2.2
            ctx.strokeStyle = `rgba(${a.color.r},${a.color.g},${a.color.b},${lineAlpha})`
            ctx.beginPath()
            ctx.moveTo(a.x, a.y)
            ctx.lineTo(b.x, b.y)
            ctx.stroke()
          }
        }
      }

      // ---- FILAMENT NODES ----
      for (const f of filaments) {
        // Gentle drift
        f.x += f.vx * dt
        f.y += f.vy * dt

        // Damping
        f.vx *= 0.998
        f.vy *= 0.998

        // Wrap
        if (f.x < -20) f.x = width + 20
        if (f.x > width + 20) f.x = -20
        if (f.y < -20) f.y = skyH + 20
        if (f.y > skyH + 20) f.y = -20

        // Pulsing alpha
        const pulse = Math.sin(time * 0.025 + f.life * 0.01) * 0.5 + 0.5
        const alpha = f.alpha * (0.55 + pulse * 0.45)

        // Glow
        const grad = ctx.createRadialGradient(
          f.x,
          f.y,
          0,
          f.x,
          f.y,
          f.size * 3
        )
        grad.addColorStop(
          0,
          `rgba(${f.color.r},${f.color.g},${f.color.b},${alpha * 0.75})`
        )
        grad.addColorStop(
          0.4,
          `rgba(${f.color.r},${f.color.g},${f.color.b},${alpha * 0.2})`
        )
        grad.addColorStop(
          1,
          `rgba(${f.color.r},${f.color.g},${f.color.b},0)`
        )
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.arc(f.x, f.y, f.size * 3, 0, Math.PI * 2)
        ctx.fill()

        // Core
        ctx.fillStyle = `rgba(${Math.min(255, f.color.r + 60)},${Math.min(255, f.color.g + 60)},${Math.min(255, f.color.b + 60)},${alpha * 0.65})`
        ctx.beginPath()
        ctx.arc(f.x, f.y, f.size * 0.5, 0, Math.PI * 2)
        ctx.fill()
      }

      // ---- STARS (multi-layer depth) ----
      for (const s of stars) {
        const twinkle =
          Math.sin(time * 0.03 * s.twinkleSpeed + s.twinklePhase) * 0.5 + 0.5
        const alpha = s.baseAlpha * (0.45 + twinkle * 0.55)
        const depthScale = 0.3 + s.z * 0.7

        const drawX = s.x
        const drawY = s.y
        const drawSize = s.size * depthScale

        // Glow for larger/brighter stars
        if (drawSize > 1.1 && alpha > 0.3) {
          const glowGrad = ctx.createRadialGradient(
            drawX,
            drawY,
            0,
            drawX,
            drawY,
            drawSize * 3.8
          )
          glowGrad.addColorStop(
            0,
            `rgba(${s.color.r},${s.color.g},${s.color.b},${alpha * 0.14})`
          )
          glowGrad.addColorStop(
            1,
            `rgba(${s.color.r},${s.color.g},${s.color.b},0)`
          )
          ctx.fillStyle = glowGrad
          ctx.beginPath()
          ctx.arc(drawX, drawY, drawSize * 3.8, 0, Math.PI * 2)
          ctx.fill()
        }

        // Core
        ctx.fillStyle = `rgba(${s.color.r},${s.color.g},${s.color.b},${alpha})`
        ctx.beginPath()
        ctx.arc(drawX, drawY, drawSize, 0, Math.PI * 2)
        ctx.fill()

        // Cross-spike for brightest stars (rare, delicate)
        if (drawSize > 1.4 && alpha > 0.55) {
          ctx.strokeStyle = `rgba(${s.color.r},${s.color.g},${s.color.b},${alpha * 0.1})`
          ctx.lineWidth = 0.4
          const spikeLen = drawSize * 3
          ctx.beginPath()
          ctx.moveTo(drawX - spikeLen, drawY)
          ctx.lineTo(drawX + spikeLen, drawY)
          ctx.stroke()
          ctx.beginPath()
          ctx.moveTo(drawX, drawY - spikeLen)
          ctx.lineTo(drawX, drawY + spikeLen)
          ctx.stroke()
        }
      }

      // ---- SHOOTING STARS ----
      shootTimer += dt
      if (shootTimer > nextShoot / 16.67) {
        spawnShootingStar()
        shootTimer = 0
        nextShoot = rand(10000, 18000)
      }

      for (let i = shootingStars.length - 1; i >= 0; i--) {
        const ss = shootingStars[i]
        ss.life += dt
        ss.x += ss.vx * dt
        ss.y += ss.vy * dt

        // Trail
        ss.trail.unshift({ x: ss.x, y: ss.y, alpha: 1 })
        if (ss.trail.length > 20) ss.trail.pop()

        const progress = ss.life / ss.maxLife
        ss.alpha =
          (progress < 0.1 ? progress / 0.1 : 1 - (progress - 0.1) / 0.9) * 0.75

        // Draw trail
        for (let t = 0; t < ss.trail.length; t++) {
          const tp = ss.trail[t]
          const trailAlpha = ss.alpha * (1 - t / ss.trail.length) * 0.45
          const trailSize = lerp(1.1, 0.15, t / ss.trail.length)
          ctx.fillStyle = `rgba(255,255,255,${trailAlpha})`
          ctx.beginPath()
          ctx.arc(tp.x, tp.y, trailSize, 0, Math.PI * 2)
          ctx.fill()
        }

        // Head glow
        const headGrad = ctx.createRadialGradient(
          ss.x,
          ss.y,
          0,
          ss.x,
          ss.y,
          4.5
        )
        headGrad.addColorStop(0, `rgba(255,255,255,${ss.alpha * 0.9})`)
        headGrad.addColorStop(0.3, `rgba(200,230,255,${ss.alpha * 0.35})`)
        headGrad.addColorStop(1, `rgba(150,200,255,0)`)
        ctx.fillStyle = headGrad
        ctx.beginPath()
        ctx.arc(ss.x, ss.y, 4.5, 0, Math.PI * 2)
        ctx.fill()

        if (ss.life > ss.maxLife) {
          shootingStars.splice(i, 1)
        }
      }

      animRef.current = requestAnimationFrame(animate)
    }

    animRef.current = requestAnimationFrame(animate)

    return () => {
      window.removeEventListener('resize', handleResize)
      cancelAnimationFrame(animRef.current)
    }
  }, [initParticleSystem])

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
      <style dangerouslySetInnerHTML={{ __html: HERO_STYLES }} />

      {/* PixiJS-style Canvas particle layer */}
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          zIndex: 2,
          pointerEvents: 'none',
        }}
      />

      {/* Background image layer */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          zIndex: 1,
          overflow: 'hidden',
        }}
      >
        <img
          src="/images/ciro.png"
          alt="Node Space Background"
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            objectPosition: 'center',
          }}
        />
      </div>

      {/* Gradient overlay */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          background:
            'linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0.6) 100%)',
          zIndex: 3,
          pointerEvents: 'none',
        }}
      />

      {/* Bottom-right corner vignette — organic rock shadow masking sparkle baked into image */}
      <div
        style={{
          position: 'absolute',
          bottom: '-30px',
          right: '-30px',
          width: '170px',
          height: '155px',
          background:
            'radial-gradient(ellipse at 70% 72%, #0a0a0c 0%, #0a0a0c 58%, rgba(10,10,12,0.75) 78%, rgba(10,10,12,0) 100%)',
          filter: 'blur(6px)',
          zIndex: 4,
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
          alignItems: 'flex-start',
          textAlign: 'left',
          gap: 0,
        }}
      >
        {/* Title */}
        <h1
          className="hero-title-h1"
          style={
            {
              fontSize: 'clamp(2.5rem, 4.3vw, 4.3rem)',
              fontWeight: 600,
              lineHeight: 0.95,
              letterSpacing: '-0.03em',
              color: '#fff',
              marginBottom: '1.5rem',
              textShadow: '0 20px 40px rgba(0,0,0,0.5)',
              opacity: 0,
              animation: `heroFadeInUp 1s ${EASE} 0.1s forwards`,
              margin: '0 0 1.5rem 0',
            } as React.CSSProperties
          }
        >
          Autonomous Governance <br />
          <span
            style={{
              display: 'block',
              fontWeight: 400,
              color: 'rgba(255,255,255,0.95)',
            }}
          >
            for{' '}
            <span
              style={
                {
                  fontWeight: 600,
                  background: GOLD,
                  backgroundSize: '200% auto',
                  WebkitBackgroundClip: 'text',
                  backgroundClip: 'text',
                  color: 'transparent',
                  WebkitTextFillColor: 'transparent',
                  animation:
                    'heroTextShimmer 4s ease-in-out infinite alternate',
                  filter: 'drop-shadow(0 0 25px rgba(255,215,0,0.2))',
                } as React.CSSProperties
              }
            >
              enterprise data.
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
            opacity: 0,
            animation: `heroFadeInUp 1s ${EASE} 0.2s forwards`,
          }}
        />

      </div>
    </section>
  )
}
