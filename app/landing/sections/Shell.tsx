'use client'

/**
 * El chasis de la landing: los tokens y las dos piezas de composición que
 * comparten TODAS las secciones — el contenedor y la cabecera.
 *
 * Existe por una razón concreta: en una landing de infraestructura el ritmo lo
 * hace la repetición. Si cada sección elige su propio ancho, su propio tamaño
 * de titular y su propio gris, la página deja de leerse como un sistema y pasa
 * a leerse como ocho páginas pegadas. Aquí se decide una vez.
 *
 * Disciplina heredada del resto del producto (ver BIHome y el bloque de
 * tarjetas): titulares GRANDES pero de peso REGULAR, tracking apretado, y el
 * cuerpo limitado a ~62 caracteres.
 */

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { BRAND_COLOR } from '@/lib/brand/wordmark'
import { APP_ORIGIN, isLandingHost } from '@/lib/workspace/hosts'

export const EASE = 'cubic-bezier(0.25, 1, 0.5, 1)'

/** El ancho útil de la página. Uno solo, para que todos los bordes izquierdos
 *  de la landing caigan sobre la misma línea vertical. */
export const MAXW = 1280

/** El mismo marcador que usa el navbar: estas páginas aún no existen. */
export const COMING_SOON = '/legal/coming-soon'

export const TONE = {
  light: {
    bg: '#ffffff',
    ink: '#000000',
    body: 'rgba(0,0,0,0.62)',
    faint: 'rgba(0,0,0,0.45)',
    line: 'rgba(0,0,0,0.10)',
    chip: '#F6F7F8',
  },
  dark: {
    // El mismo negro violáceo del héroe: las secciones oscuras son el héroe
    // volviendo, no un segundo tema.
    bg: '#0b0514',
    ink: '#ffffff',
    body: 'rgba(255,255,255,0.62)',
    faint: 'rgba(255,255,255,0.45)',
    line: 'rgba(255,255,255,0.12)',
    chip: 'rgba(255,255,255,0.04)',
  },
} as const

export type Tone = keyof typeof TONE

/**
 * Enlace a la app. En el dominio de marketing la app vive en otro origen, así
 * que la ruta relativa no existe — es el mismo truco que hace el navbar.
 * Se resuelve en cliente; en el primer render sale relativo, que es lo correcto
 * dentro de la app.
 */
export function useAppHref(path: string): string {
  const [origin, setOrigin] = useState('')
  useEffect(() => {
    setOrigin(isLandingHost(window.location.hostname) ? APP_ORIGIN : '')
  }, [])
  return `${origin}${path}`
}

/**
 * Una sección. `tone="light"` marca además `data-nav-light`, que es lo que
 * hace que la isla del navbar se vuelva blanca al pasar por encima.
 */
export function Section({
  tone = 'light',
  children,
  style,
  id,
}: {
  tone?: Tone
  children: ReactNode
  style?: CSSProperties
  id?: string
}) {
  const t = TONE[tone]
  return (
    <section
      id={id}
      {...(tone === 'light' ? { 'data-nav-light': '' } : {})}
      style={{
        width: '100%',
        padding: 'clamp(4rem, 8vw, 7rem) 2rem',
        backgroundColor: t.bg,
        color: t.ink,
        borderTop: `1px solid ${t.line}`,
        ...style,
      }}
    >
      <div style={{ width: '100%', maxWidth: MAXW, margin: '0 auto' }}>{children}</div>
    </section>
  )
}

/** El triángulo de la marca, reducido a viñeta. */
export function Bullet({ color = BRAND_COLOR }: { color?: string }) {
  return (
    <span
      aria-hidden="true"
      style={{
        flexShrink: 0,
        width: 6,
        height: 6,
        marginTop: '0.55em',
        background: color,
        clipPath: 'polygon(100% 0, 0 100%, 100% 100%)',
      }}
    />
  )
}

/**
 * La cabecera de una sección: antetítulo, titular y línea de apoyo.
 * El antetítulo no es decoración — es lo que deja escanear la página entera
 * bajando por el margen izquierdo sin leer un párrafo.
 */
export function SectionHead({
  eyebrow,
  title,
  lead,
  tone = 'light',
  align = 'left',
  maxWidth = '62ch',
}: {
  eyebrow?: string
  title: ReactNode
  lead?: ReactNode
  tone?: Tone
  align?: 'left' | 'center'
  maxWidth?: string
}) {
  const t = TONE[tone]
  return (
    <div
      style={{
        marginBottom: 'clamp(2rem, 4vw, 3.25rem)',
        textAlign: align,
        ...(align === 'center' ? { marginLeft: 'auto', marginRight: 'auto' } : null),
      }}
    >
      {eyebrow && (
        <div
          style={{
            margin: '0 0 1rem',
            color: tone === 'dark' ? 'rgba(255,255,255,0.55)' : BRAND_COLOR,
            fontSize: '0.75rem',
            fontWeight: 600,
            letterSpacing: '0.14em',
            textTransform: 'uppercase',
          }}
        >
          {eyebrow}
        </div>
      )}

      <h2
        style={{
          margin: 0,
          color: t.ink,
          fontSize: 'clamp(1.75rem, 2.9vw, 2.6rem)',
          fontWeight: 400,
          lineHeight: 1.18,
          letterSpacing: '-0.024em',
          maxWidth: '22ch',
          ...(align === 'center' ? { marginLeft: 'auto', marginRight: 'auto' } : null),
        }}
      >
        {title}
      </h2>

      {lead && (
        <p
          style={{
            margin: '1.15rem 0 0',
            maxWidth,
            color: t.body,
            fontSize: 'clamp(1rem, 1.15vw, 1.12rem)',
            lineHeight: 1.6,
            letterSpacing: '-0.005em',
            ...(align === 'center' ? { marginLeft: 'auto', marginRight: 'auto' } : null),
          }}
        >
          {lead}
        </p>
      )}
    </div>
  )
}

/**
 * Los dos botones que se repiten en el héroe y en el cierre. Un primario
 * sólido y un secundario de contorno: el patrón que usan todas las landings de
 * infraestructura que hemos mirado, porque el segundo clic real de un técnico
 * es la documentación, no la demo.
 */
export function CtaPair({
  tone = 'dark',
  primaryLabel = 'Start building',
  secondaryLabel = 'Read the docs',
  align = 'center',
}: {
  tone?: Tone
  primaryLabel?: string
  secondaryLabel?: string
  align?: 'left' | 'center'
}) {
  const signUp = useAppHref('/sign-up')
  const onDark = tone === 'dark'
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '0.75rem',
        justifyContent: align === 'center' ? 'center' : 'flex-start',
      }}
    >
      <a
        className="pl-cta"
        href={signUp}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          height: 52,
          padding: '0 26px',
          borderRadius: 10,
          background: onDark ? '#ffffff' : '#0d0d0f',
          color: onDark ? '#0b0514' : '#ffffff',
          fontSize: '0.95rem',
          fontWeight: 600,
          letterSpacing: '0.01em',
          textDecoration: 'none',
        }}
      >
        {primaryLabel}
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ width: 16, height: 16 }}>
          <path
            d="M3 8h10M9 4l4 4-4 4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </a>

      <a
        className="pl-cta-ghost"
        href={COMING_SOON}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          height: 52,
          padding: '0 24px',
          borderRadius: 10,
          border: `1px solid ${onDark ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.18)'}`,
          color: onDark ? '#ffffff' : '#0d0d0f',
          fontSize: '0.95rem',
          fontWeight: 500,
          textDecoration: 'none',
        }}
      >
        {secondaryLabel}
      </a>
    </div>
  )
}

/** Los estilos que no caben en `style=` — hover, foco y media queries. Se monta
 *  una sola vez, desde el layout de la landing. */
export const SHELL_STYLES = `
.pl-cta        { transition: transform 0.2s ${EASE}, box-shadow 0.2s ${EASE}; }
.pl-cta:hover  { transform: translateY(-1px); box-shadow: 0 10px 30px rgba(0,0,0,0.25); }
.pl-cta:active { transform: translateY(0); }
.pl-cta-ghost  { transition: background 0.2s ${EASE}, border-color 0.2s ${EASE}; }
.pl-cta-ghost:hover { background: rgba(127,127,127,0.12); }

/* Tarjeta genérica: una sola definición de hover para toda la página. */
.pl-card       { transition: border-color 0.25s ${EASE}, transform 0.25s ${EASE}, background 0.25s ${EASE}; }
.pl-card:hover { transform: translateY(-2px); }

.pl-link       { transition: opacity 0.2s ${EASE}; }
.pl-link:hover { opacity: 0.6; }
.pl-logo       { transition: background 0.2s ${EASE}; }
.pl-logo:hover { background: #FAFAFB; }

/* El dato viajando por el diagrama. La distancia la pone cada punto en
   --pl-d, así que un solo keyframe sirve para todos los tramos. */
@keyframes plFlow {
  0%   { transform: translateX(0);          opacity: 0; }
  12%  { opacity: 1; }
  88%  { opacity: 1; }
  100% { transform: translateX(var(--pl-d)); opacity: 0; }
}
.pl-dot { animation: plFlow 2.8s linear infinite; }

/* Las rejillas que colapsan al estrecharse. */
@media (max-width: 1100px) {
  .pl-four  { grid-template-columns: repeat(2, 1fr) !important; }
  .pl-three { grid-template-columns: repeat(2, 1fr) !important; }
}
@media (max-width: 900px) {
  .pl-two   { grid-template-columns: 1fr !important; }
  .pl-logos { grid-template-columns: repeat(4, 1fr) !important; }
}
@media (max-width: 680px) {
  .pl-four  { grid-template-columns: 1fr !important; }
  .pl-three { grid-template-columns: 1fr !important; }
  .pl-logos { grid-template-columns: repeat(3, 1fr) !important; }
}
`
