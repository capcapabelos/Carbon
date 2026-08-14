'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useUser, SignOutButton } from '@clerk/nextjs'
import IoMark from '@/components/brand/IoMark'
import { BRAND_NAME, wordmarkFontPx, wordmarkGapPx } from '@/lib/brand/wordmark'
import { APP_ORIGIN, isLandingHost } from '@/lib/workspace/hosts'

/**
 * Lado de la marca en el navbar. El lockup se deriva de aquí igual que en el
 * footer: misma proporción, otra escala.
 */
const NAV_MARK_PX = 22

// ============================================================================
// EMBEDDED STYLES (hover, media queries, pseudo-elements, keyframes, focus)
// ============================================================================

const NAV_STYLES = `
/* === Variables === */
:root {
  --nb-height: 68px;
  --nb-radius: 18px;
  --nb-btn-radius: 10px;
  --nb-max-w: 1320px;
  --nb-bg: rgba(255,255,255,0.14);
  --nb-bg-scroll: rgba(255,255,255,0.45);
  --nb-border: transparent;
  --nb-border-scroll: transparent;
  --nb-shadow: 0 2px 12px -6px rgba(0,0,0,0.08);
  --nb-shadow-scroll: 0 4px 18px -8px rgba(0,0,0,0.12);
  --nb-text: #1d1d1f;
  --nb-text2: rgba(0,0,0,0.55);
  --nb-text-muted: rgba(0,0,0,0.4);
  --nb-mark-opacity: 1;
  --nb-brand-opacity: 0.75;
  --nb-accent: #0071e3;
  --nb-accent-glow: rgba(0,113,227,0.3);
  --nb-cta-bg: linear-gradient(135deg, #0071e3 0%, #0077ED 100%);
  --nb-logout: #ff3b30;
  --nb-logout-bg: rgba(255,59,48,0.1);
  --nb-hover-bg: rgba(0,0,0,0.04);
  --nb-active-bg: rgba(0,0,0,0.07);
  --nb-ease: cubic-bezier(0.25, 0.1, 0.25, 1);
  --nb-spring: cubic-bezier(0.34, 1.56, 0.64, 1);
}
body[data-theme='dark'] {
  --nb-bg: rgba(20,20,22,0.18);
  --nb-bg-scroll: rgba(20,20,22,0.5);
  --nb-border: transparent;
  --nb-border-scroll: transparent;
  --nb-shadow: 0 2px 12px -6px rgba(0,0,0,0.3);
  --nb-shadow-scroll: 0 4px 18px -8px rgba(0,0,0,0.45);
  --nb-text: #f5f5f7;
  --nb-text2: rgba(255,255,255,0.55);
  --nb-text-muted: rgba(255,255,255,0.4);
  --nb-hover-bg: rgba(255,255,255,0.06);
  --nb-active-bg: rgba(255,255,255,0.1);
  --nb-logout-bg: rgba(255,59,48,0.12);
}
.nb-force-dark {
  --nb-bg: rgba(20,20,22,0.18);
  --nb-bg-scroll: rgba(20,20,22,0.5);
  --nb-border: transparent;
  --nb-border-scroll: transparent;
  --nb-shadow: 0 2px 12px -6px rgba(0,0,0,0.3);
  --nb-shadow-scroll: 0 4px 18px -8px rgba(0,0,0,0.45);
  --nb-text: #f5f5f7;
  --nb-text2: rgba(255,255,255,0.55);
  --nb-text-muted: rgba(255,255,255,0.4);
  --nb-hover-bg: rgba(255,255,255,0.06);
  --nb-active-bg: rgba(255,255,255,0.1);
  --nb-logout-bg: rgba(255,59,48,0.12);
}

/* Over a light surface the island flips to frosted white with dark text/logo. */
.nb-on-light {
  --nb-bg: rgba(255,255,255,0.55);
  --nb-bg-scroll: rgba(255,255,255,0.72);
  --nb-border: rgba(0,0,0,0.06);
  --nb-border-scroll: rgba(0,0,0,0.08);
  --nb-shadow: 0 2px 12px -6px rgba(0,0,0,0.08);
  --nb-shadow-scroll: 0 4px 18px -8px rgba(0,0,0,0.12);
  --nb-text: #1d1d1f;
  --nb-text2: rgba(0,0,0,0.55);
  --nb-text-muted: rgba(0,0,0,0.4);
  --nb-brand-opacity: 0.9;
  --nb-hover-bg: rgba(0,0,0,0.04);
  --nb-active-bg: rgba(0,0,0,0.07);
  --nb-logout-bg: rgba(255,59,48,0.1);
}

/* === Island transitions === */
.nb-island {
  transition: background 0.3s var(--nb-ease), border-color 0.3s var(--nb-ease),
              box-shadow 0.3s var(--nb-ease), transform 500ms var(--nb-spring);
  will-change: transform;
}
.nb-container.nb-scrolled .nb-island {
  background: var(--nb-bg-scroll);
  border-color: var(--nb-border-scroll);
  box-shadow: var(--nb-shadow-scroll);
}
.nb-container.nb-scrolled { padding: 6px 16px; }

/* === Brand === */
.nb-brand { opacity: var(--nb-brand-opacity); transition: opacity 0.3s var(--nb-ease); }
.nb-brand:hover { opacity: 0.85; }
.nb-brand-icon { transition: color 0.3s var(--nb-ease), opacity 0.3s var(--nb-ease); }
.nb-brand-logo { transition: color 0.3s var(--nb-ease); }

/* === Menú desplegable === */
.nb-menu-panel {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  min-width: 232px;
  padding: 6px;
  display: flex;
  flex-direction: column;
  background: var(--nb-bg-scroll);
  backdrop-filter: blur(24px) saturate(180%);
  -webkit-backdrop-filter: blur(24px) saturate(180%);
  border: 1px solid var(--nb-border-scroll);
  border-radius: 14px;
  box-shadow: 0 16px 48px rgba(0,0,0,0.15);
  animation: nbMenuIn 0.18s var(--nb-ease);
  z-index: 10;
}
@keyframes nbMenuIn {
  from { opacity: 0; transform: translateY(-6px) scale(0.98); }
  to   { opacity: 1; transform: translateY(0) scale(1); }
}
.nb-menu-link {
  padding: 10px 12px;
  border-radius: 10px;
  color: var(--nb-text);
  font-family: inherit;
  font-size: 0.92rem;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  transition: background 0.2s var(--nb-ease);
}
.nb-menu-link:hover { background: var(--nb-hover-bg); }
.nb-menu-link:focus-visible { outline: 2px solid var(--nb-accent); outline-offset: -2px; }

/* === Nav items === */
.nb-nav-item {
  transition: color 0.2s var(--nb-ease), background 0.2s var(--nb-ease);
}
.nb-nav-item:hover {
  color: var(--nb-text);
  background: var(--nb-hover-bg);
}
.nb-nav-item:active { background: var(--nb-active-bg); }
.nb-nav-item--sec:hover {
  color: var(--nb-logout) !important;
  background: var(--nb-logout-bg) !important;
}

/* === CTA === */
.nb-cta {
  transition: transform 0.2s var(--nb-ease), box-shadow 0.2s var(--nb-ease);
}
.nb-cta::before {
  content: '';
  position: absolute; inset: 0;
  background: linear-gradient(135deg, rgba(255,255,255,0.2) 0%, transparent 50%);
  opacity: 0; transition: opacity 0.2s var(--nb-ease);
}
.nb-cta:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 20px var(--nb-accent-glow);
}
.nb-cta:hover::before { opacity: 1; }
.nb-cta:active { transform: translateY(0) scale(0.98); }
.nb-cta:hover .nb-cta-arrow { transform: translateX(3px); }
.nb-cta-arrow { transition: transform 0.2s var(--nb-ease); }

/* === Skeleton === */
@keyframes nbShimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}
.nb-skeleton {
  animation: nbShimmer 1.5s ease-in-out infinite;
}

/* === Toggle === */
.nb-toggle:hover { background: var(--nb-hover-bg); }
.nb-toggle .nb-bar {
  transition: transform 0.3s var(--nb-ease), opacity 0.3s var(--nb-ease), width 0.3s var(--nb-ease), background 0.3s var(--nb-ease);
}
.nb-toggle.nb-active .nb-bar:nth-child(1) { transform: translateY(7px) rotate(45deg); }
.nb-toggle.nb-active .nb-bar:nth-child(2) { opacity: 0; width: 0; }
.nb-toggle.nb-active .nb-bar:nth-child(3) { transform: translateY(-7px) rotate(-45deg); }

/* === Mobile overlay === */
.nb-overlay {
  transition: opacity 0.3s var(--nb-ease), visibility 0.3s var(--nb-ease);
}
.nb-overlay.nb-active { opacity: 1; visibility: visible; }

/* === Mobile panel === */
.nb-panel {
  transition: opacity 0.3s var(--nb-ease), visibility 0.3s var(--nb-ease),
              transform 500ms var(--nb-spring);
}
.nb-panel.nb-active {
  opacity: 1; visibility: visible;
  transform: translateY(0) scale(1);
}

/* === Mobile items === */
.nb-mob-item { transition: background 0.2s var(--nb-ease); }
.nb-mob-item:hover { background: var(--nb-hover-bg); }
.nb-mob-item:active { background: var(--nb-active-bg); }
.nb-mob-item--logout:hover { background: var(--nb-logout-bg) !important; }

.nb-mob-cta {
  transition: transform 0.2s var(--nb-ease), box-shadow 0.2s var(--nb-ease);
}
.nb-mob-cta:hover {
  transform: scale(1.02);
  box-shadow: 0 8px 24px var(--nb-accent-glow);
}
.nb-mob-cta:active { transform: scale(0.98); }

/* === Responsive === */
@media (max-width: 768px) {
  .nb-container { padding: 8px 8px !important; }
  .nb-container.nb-scrolled { padding: 6px 8px !important; }
  .nb-island {
    max-width: 100% !important;
    padding-left: 16px !important;
    padding-right: 6px !important;
  }
  .nb-nav { display: none !important; }
  .nb-toggle { display: flex !important; }
}
@media (max-width: 400px) {
  .nb-container { padding: 6px 6px !important; }
  .nb-panel { left: 6px !important; right: 6px !important; top: 80px !important; }
}

/* === Focus === */
.nb-nav-item:focus-visible,
.nb-cta:focus-visible,
.nb-toggle:focus-visible,
.nb-mob-item:focus-visible,
.nb-mob-cta:focus-visible,
.nb-brand:focus-visible {
  outline: 2px solid var(--nb-accent);
  outline-offset: 2px;
}

/* === Reduced motion === */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}

/* === Print === */
@media print {
  .nb-container, .nb-overlay, .nb-panel { display: none; }
}
`;

// ============================================================================
// COMPONENT
// ============================================================================

// When the navbar is rendered on a marketing domain, Clerk's frontend API
// isn't reachable because that domain isn't the registered Application
// domain of the instance. Calling useUser() there would hang on
// `isLoaded=false` forever and the skeleton would never resolve. We detect
// the landing host client-side and, when we're on it, point Log In / Get
// Started straight at the app origin without ever consulting Clerk. On the
// app domain the old signed-in UX (Dashboard + Log Out) keeps working
// unchanged.
//
// La lista de hosts es la MISMA que usa el middleware — `lib/workspace/hosts.ts`.
// Tenerla duplicada aquí era lo que hacía que añadir un dominio se olvidara en
// un sitio de los dos.

/** Mismo marcador que usa el footer: aún no existen estas páginas. */
const NAV_COMING_SOON = '/legal/coming-soon'

type NavLink = { label: string; href: string }

/**
 * El menú principal. Una entrada con `menu` despliega; una con `href` navega.
 * Los productos son los que la propia landing ya anuncia — no inventados.
 */
const PRIMARY_NAV: Array<{ label: string; href?: string; menu?: NavLink[] }> = [
  {
    label: 'Products',
    menu: [
      { label: 'Carbon Workspace', href: NAV_COMING_SOON },
      { label: 'Doberman', href: NAV_COMING_SOON },
      { label: 'Business Intelligence Platform', href: NAV_COMING_SOON },
    ],
  },
  {
    label: 'Resources',
    // Sin «Documentation»: eso ya es «Docs» aquí al lado, y repetirlo en el
    // mismo nivel de navegación sólo obliga a elegir dos veces lo mismo.
    menu: [
      { label: 'Blog', href: NAV_COMING_SOON },
      { label: 'Support', href: NAV_COMING_SOON },
    ],
  },
  { label: 'Docs', href: NAV_COMING_SOON },
  { label: 'Vision', href: NAV_COMING_SOON },
]

/** Mismo aspecto que los ítems que ya viven en la derecha del navbar. */
const navItemStyle: React.CSSProperties = {
  position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center',
  height: 44, padding: '0 14px', background: 'transparent',
  borderRadius: 'var(--nb-btn-radius)', color: 'var(--nb-text2)',
  fontFamily: 'inherit', fontSize: '0.95rem', fontWeight: 500,
  letterSpacing: '0.01em', textDecoration: 'none', whiteSpace: 'nowrap',
}

/** El mismo ítem, en la lista del panel móvil. */
const mobPrimaryStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 14,
  width: '100%', padding: '12px 18px', background: 'transparent',
  borderRadius: 12, color: 'var(--nb-text)',
  fontFamily: 'inherit', fontSize: '1.05rem', fontWeight: 500,
  textAlign: 'left', textDecoration: 'none',
}

export default function Navbar({ forceDark = false }: { forceDark?: boolean }) {
  const router = useRouter()
  const { user, isLoaded } = useUser()
  const [menuOpen, setMenuOpen] = useState(false)
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const [scrolled, setScrolled] = useState(false)
  const [isLanding, setIsLanding] = useState(false)
  const [onLight, setOnLight] = useState(false)

  useEffect(() => {
    // Only runs client-side; the server render assumes app-domain behaviour
    // (safe, because the skeleton that shows on server is the same for both).
    setIsLanding(isLandingHost(window.location.hostname));
  }, [])

  useEffect(() => {
    const h = () => setScrolled(window.scrollY > 20)
    window.addEventListener('scroll', h, { passive: true })
    return () => window.removeEventListener('scroll', h)
  }, [])

  // Flip the island to its light theme whenever a [data-nav-light] surface
  // sits behind the navbar band (probed at the island's vertical centre).
  useEffect(() => {
    let raf = 0
    const check = () => {
      raf = 0
      const probe = 44
      const lights = document.querySelectorAll('[data-nav-light]')
      let over = false
      for (let i = 0; i < lights.length; i++) {
        const r = lights[i].getBoundingClientRect()
        if (r.top <= probe && r.bottom > probe) { over = true; break }
      }
      setOnLight(over)
    }
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(check) }
    check()
    // `html, body { height:100%; overflow-x:hidden }` makes the body the scroll
    // container, so window 'scroll' never fires — capture catches it instead.
    window.addEventListener('scroll', onScroll, { passive: true, capture: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true })
      window.removeEventListener('resize', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])

  useEffect(() => {
    const h = (e: MouseEvent) => {
      const t = e.target as HTMLElement
      if (menuOpen && !t.closest('.nb-island')) setMenuOpen(false)
    }
    document.addEventListener('click', h)
    return () => document.removeEventListener('click', h)
  }, [menuOpen])

  useEffect(() => {
    const h = () => { if (window.innerWidth > 768 && menuOpen) setMenuOpen(false) }
    window.addEventListener('resize', h)
    return () => window.removeEventListener('resize', h)
  }, [menuOpen])

  useEffect(() => {
    document.body.style.overflow = menuOpen ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [menuOpen])

  // Un desplegable abierto se cierra al pulsar fuera, con Escape o al hacer
  // scroll: si no, el panel se queda flotando sobre la página mientras baja.
  useEffect(() => {
    if (!openMenu) return
    const onPointer = (e: MouseEvent) => {
      if (!(e.target as Element | null)?.closest?.('[data-nb-menu]')) setOpenMenu(null)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenMenu(null) }
    const onScroll = () => setOpenMenu(null)
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll)
    }
  }, [openMenu])

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: NAV_STYLES }} />

      <header
        className={`nb-container${scrolled ? ' nb-scrolled' : ''}${forceDark ? ' nb-force-dark' : ''}${onLight ? ' nb-on-light' : ''}`}
        style={{
          position: 'fixed', top: 0, left: 0, right: 0, zIndex: 1000,
          display: 'flex', justifyContent: 'center',
          padding: '12px 16px', pointerEvents: 'none',
          transition: 'padding 0.3s var(--nb-ease)',
        }}
      >
        <div
          className="nb-island"
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            gap: 16, width: '100%', maxWidth: 'var(--nb-max-w)',
            height: 'var(--nb-height)',
            padding: '8px 8px 8px 24px',
            background: 'var(--nb-bg)',
            backdropFilter: 'blur(20px) saturate(180%)',
            WebkitBackdropFilter: 'blur(20px) saturate(180%)',
            border: '1px solid var(--nb-border)',
            borderRadius: 'var(--nb-radius)',
            boxShadow: 'var(--nb-shadow)',
            pointerEvents: 'auto',
          }}
        >
          {/* Marca + menú principal, como un solo grupo pegado al margen */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
          {/* Logo */}
          <Link
            href="/"
            className="nb-brand"
            onClick={() => setMenuOpen(false)}
            aria-label={BRAND_NAME}
            style={{
              // `baseline`: el borde inferior del <svg> hace de línea base, así
              // que la palabra se apoya sobre la base del triángulo.
              display: 'flex', alignItems: 'baseline', gap: `${wordmarkGapPx(NAV_MARK_PX)}px`,
              textDecoration: 'none', transition: 'opacity 0.2s',
            }}
          >
            {/* El mismo lockup del footer, a escala de navbar, y en la misma
                clave de color.
                Ya no pasa `--nb-mark-color`: esa variable existía para VOLTEAR
                una marca a una tinta según el fondo, y una rampa no se voltea.
                Lo que la sostiene aquí es que la paleta es isoluminante — los
                cuatro tonos tienen el mismo valor, así que no hay un fondo
                contra el que se caiga y otro contra el que cante. El generador
                mide las cuatro superficies del producto en cada corrida. */}
            <IoMark
              className="nb-brand-icon"
              size={NAV_MARK_PX}
              style={{ opacity: 'var(--nb-mark-opacity)' }}
            />
            <span
              className="nb-brand-logo"
              style={{
                fontFamily: 'inherit', fontSize: `${wordmarkFontPx(NAV_MARK_PX)}px`,
                fontWeight: 700,
                letterSpacing: '-0.02em', lineHeight: 1, color: 'var(--nb-text)',
              }}
            >
              {BRAND_NAME}
            </span>
          </Link>

          {/* Menú principal (desktop). `nb-nav` le hereda el ocultado en móvil. */}
          <nav className="nb-nav" style={{ display: 'flex', alignItems: 'center', gap: 2, marginLeft: 14 }}>
            {PRIMARY_NAV.map((entry) => {
              if (!entry.menu) {
                return (
                  <a key={entry.label} className="nb-nav-item" href={entry.href} style={navItemStyle}>
                    {entry.label}
                  </a>
                )
              }
              const open = openMenu === entry.label
              return (
                <div key={entry.label} data-nb-menu style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className="nb-nav-item"
                    aria-expanded={open}
                    aria-haspopup="true"
                    onClick={() => setOpenMenu(open ? null : entry.label)}
                    style={{ ...navItemStyle, gap: 6, border: 'none', background: 'transparent', cursor: 'pointer' }}
                  >
                    {entry.label}
                    <svg
                      viewBox="0 0 24 24" fill="none" aria-hidden="true"
                      style={{
                        width: 14, height: 14, flexShrink: 0,
                        transform: open ? 'rotate(180deg)' : 'none',
                        transition: 'transform 0.2s var(--nb-ease)',
                      }}
                    >
                      <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2"
                        strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>

                  {open && (
                    <div className="nb-menu-panel" role="menu" aria-label={entry.label}>
                      {entry.menu.map((link) => (
                        <a
                          key={link.label}
                          role="menuitem"
                          className="nb-menu-link"
                          href={link.href}
                          onClick={() => setOpenMenu(null)}
                        >
                          {link.label}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </nav>
          </div>

          {/* Desktop Nav */}
          <nav className="nb-nav" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {isLanding ? (
              // ── Marketing domain — bypass Clerk (it can't reach us here). ──
              // Both buttons navigate absolutely to the app origin.
              <>
                <a
                  className="nb-nav-item"
                  href={`${APP_ORIGIN}/sign-in`}
                  style={{
                    position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    height: 44, padding: '0 16px', background: 'transparent',
                    borderRadius: 'var(--nb-btn-radius)', color: 'var(--nb-text2)',
                    fontFamily: 'inherit', fontSize: '0.95rem', fontWeight: 500,
                    letterSpacing: '0.01em', textDecoration: 'none',
                  }}
                >
                  Log In
                </a>
                <a
                  className="nb-cta"
                  href={`${APP_ORIGIN}/sign-up`}
                  style={{
                    position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    gap: 8, height: 48, padding: '0 24px',
                    background: 'var(--nb-cta-bg)', textDecoration: 'none',
                    borderRadius: 'var(--nb-btn-radius)', color: '#fff',
                    fontFamily: 'inherit', fontSize: '0.9rem', fontWeight: 600,
                    letterSpacing: '0.02em', overflow: 'hidden',
                  }}
                >
                  <span style={{ position: 'relative', zIndex: 1 }}>Get Started</span>
                  <svg className="nb-cta-arrow" viewBox="0 0 16 16" fill="none" aria-hidden="true"
                    style={{ width: 16, height: 16 }}>
                    <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5"
                      strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </a>
              </>
            ) : isLoaded && user ? (
              <>
                <button
                  className="nb-nav-item"
                  onClick={() => router.push('/dashboard')}
                  style={{
                    position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    height: 44, padding: '0 16px', background: 'transparent', border: 'none',
                    borderRadius: 'var(--nb-btn-radius)', color: 'var(--nb-text2)',
                    fontFamily: 'inherit', fontSize: '0.95rem', fontWeight: 500,
                    letterSpacing: '0.01em', cursor: 'pointer',
                  }}
                >
                  Dashboard
                </button>
                <SignOutButton>
                  <button
                    className="nb-nav-item nb-nav-item--sec"
                    style={{
                      position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      height: 44, padding: '0 16px', background: 'transparent', border: 'none',
                      borderRadius: 'var(--nb-btn-radius)', color: 'var(--nb-text-muted)',
                      fontFamily: 'inherit', fontSize: '0.95rem', fontWeight: 500,
                      letterSpacing: '0.01em', cursor: 'pointer',
                    }}
                  >
                    Log Out
                  </button>
                </SignOutButton>
              </>
            ) : isLoaded ? (
              <>
                <button
                  className="nb-nav-item"
                  onClick={() => router.push('/sign-in')}
                  style={{
                    position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    height: 44, padding: '0 16px', background: 'transparent', border: 'none',
                    borderRadius: 'var(--nb-btn-radius)', color: 'var(--nb-text2)',
                    fontFamily: 'inherit', fontSize: '0.95rem', fontWeight: 500,
                    letterSpacing: '0.01em', cursor: 'pointer',
                  }}
                >
                  Log In
                </button>
                <button
                  className="nb-cta"
                  onClick={() => router.push('/sign-up')}
                  style={{
                    position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    gap: 8, height: 48, padding: '0 24px',
                    background: 'var(--nb-cta-bg)', border: 'none',
                    borderRadius: 'var(--nb-btn-radius)', color: '#fff',
                    fontFamily: 'inherit', fontSize: '0.9rem', fontWeight: 600,
                    letterSpacing: '0.02em', cursor: 'pointer', overflow: 'hidden',
                  }}
                >
                  <span style={{ position: 'relative', zIndex: 1 }}>Get Started</span>
                  <svg className="nb-cta-arrow" viewBox="0 0 16 16" fill="none" aria-hidden="true"
                    style={{ width: 16, height: 16 }}>
                    <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5"
                      strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </>
            ) : (
              <div
                className="nb-skeleton"
                style={{
                  width: 160, height: 40,
                  background: 'linear-gradient(90deg, rgba(0,0,0,0.03) 0%, rgba(0,0,0,0.06) 50%, rgba(0,0,0,0.03) 100%)',
                  backgroundSize: '200% 100%',
                  borderRadius: 'var(--nb-btn-radius)',
                }}
              />
            )}
          </nav>

          {/* Mobile Toggle */}
          <button
            className={`nb-toggle${menuOpen ? ' nb-active' : ''}`}
            onClick={(e) => { e.stopPropagation(); setMenuOpen(!menuOpen) }}
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            style={{
              display: 'none', flexDirection: 'column', justifyContent: 'center', alignItems: 'center',
              gap: 5, width: 44, height: 44, padding: 0,
              background: 'transparent', border: 'none', borderRadius: '50%', cursor: 'pointer',
            }}
          >
            <span className="nb-bar" style={{ display: 'block', width: 20, height: 2, background: 'var(--nb-text)', borderRadius: 2 }} />
            <span className="nb-bar" style={{ display: 'block', width: 20, height: 2, background: 'var(--nb-text)', borderRadius: 2 }} />
            <span className="nb-bar" style={{ display: 'block', width: 20, height: 2, background: 'var(--nb-text)', borderRadius: 2 }} />
          </button>
        </div>
      </header>

      {/* Mobile Overlay */}
      <div
        className={`nb-overlay${menuOpen ? ' nb-active' : ''}`}
        onClick={() => setMenuOpen(false)}
        aria-hidden="true"
        style={{
          position: 'fixed', inset: 0, zIndex: 998,
          background: 'rgba(0,0,0,0.5)',
          backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)',
          opacity: 0, visibility: 'hidden',
        }}
      />

      {/* Mobile Panel */}
      <nav
        className={`nb-panel${menuOpen ? ' nb-active' : ''}`}
        aria-label="Mobile navigation"
        style={{
          position: 'fixed', top: 96, left: 16, right: 16, zIndex: 999,
          maxWidth: 400, margin: '0 auto',
          background: 'var(--nb-bg-scroll)',
          backdropFilter: 'blur(24px) saturate(180%)',
          WebkitBackdropFilter: 'blur(24px) saturate(180%)',
          border: '1px solid var(--nb-border-scroll)',
          borderRadius: 16, boxShadow: '0 16px 48px rgba(0,0,0,0.15)',
          opacity: 0, visibility: 'hidden',
          transform: 'translateY(-12px) scale(0.96)',
          transformOrigin: 'top center',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', padding: 6 }}>
          {/* El menú principal, aplanado: en móvil no hay sitio para un
              desplegable dentro de otro desplegable. */}
          {PRIMARY_NAV.map((entry) => (
            <div key={entry.label}>
              {entry.href ? (
                <a
                  className="nb-mob-item"
                  href={entry.href}
                  onClick={() => setMenuOpen(false)}
                  style={mobPrimaryStyle}
                >
                  {entry.label}
                </a>
              ) : (
                <div style={{ ...mobPrimaryStyle, color: 'var(--nb-text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.06em', paddingBottom: 4 }}>
                  {entry.label}
                </div>
              )}
              {entry.menu?.map((link) => (
                <a
                  key={link.label}
                  className="nb-mob-item"
                  href={link.href}
                  onClick={() => setMenuOpen(false)}
                  style={{ ...mobPrimaryStyle, paddingLeft: 32, fontSize: '0.98rem' }}
                >
                  {link.label}
                </a>
              ))}
            </div>
          ))}

          <div style={{ height: 1, background: 'var(--nb-border-scroll)', margin: '8px 12px', opacity: 0.6 }} />

          {isLanding ? (
            // ── Marketing domain mobile — absolute links to app origin. ──
            <>
              <a
                className="nb-mob-item"
                href={`${APP_ORIGIN}/sign-in`}
                onClick={() => setMenuOpen(false)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 14,
                  width: '100%', padding: '12px 18px', background: 'transparent',
                  borderRadius: 12, color: 'var(--nb-text)',
                  fontFamily: 'inherit', fontSize: '1.05rem', fontWeight: 500,
                  textAlign: 'left', textDecoration: 'none',
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" style={{ width: 22, height: 22, flexShrink: 0, opacity: 0.7 }}>
                  <path d="M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4M10 17l5-5-5-5M15 12H3"
                    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Log In
              </a>
              <a
                className="nb-mob-cta"
                href={`${APP_ORIGIN}/sign-up`}
                onClick={() => setMenuOpen(false)}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  width: '100%', marginTop: 6, padding: '12px 16px',
                  background: 'var(--nb-cta-bg)', textDecoration: 'none',
                  borderRadius: 12, color: '#fff',
                  fontFamily: 'inherit', fontSize: '1rem', fontWeight: 600,
                }}
              >
                Get Started
                <svg viewBox="0 0 16 16" fill="none" style={{ width: 16, height: 16 }}>
                  <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5"
                    strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </a>
            </>
          ) : isLoaded && user ? (
            <>
              <button
                className="nb-mob-item"
                onClick={() => { router.push('/dashboard'); setMenuOpen(false) }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 14,
                  width: '100%', padding: '12px 18px', background: 'transparent', border: 'none',
                  borderRadius: 12, color: 'var(--nb-text)',
                  fontFamily: 'inherit', fontSize: '1.05rem', fontWeight: 500,
                  textAlign: 'left', cursor: 'pointer',
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" style={{ width: 22, height: 22, flexShrink: 0, opacity: 0.7 }}>
                  <path d="M4 13h6a1 1 0 001-1V4a1 1 0 00-1-1H4a1 1 0 00-1 1v8a1 1 0 001 1zm10 8h6a1 1 0 001-1v-8a1 1 0 00-1-1h-6a1 1 0 00-1 1v8a1 1 0 001 1zm-10 0h6a1 1 0 001-1v-4a1 1 0 00-1-1H4a1 1 0 00-1 1v4a1 1 0 001 1zm10-12h6a1 1 0 001-1V4a1 1 0 00-1-1h-6a1 1 0 00-1 1v4a1 1 0 001 1z"
                    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Dashboard
              </button>
              <SignOutButton>
                <button
                  className="nb-mob-item nb-mob-item--logout"
                  onClick={() => setMenuOpen(false)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 14,
                    width: '100%', padding: '12px 18px', background: 'transparent', border: 'none',
                    borderRadius: 12, color: 'var(--nb-logout)',
                    fontFamily: 'inherit', fontSize: '1.05rem', fontWeight: 500,
                    textAlign: 'left', cursor: 'pointer',
                  }}
                >
                  <svg viewBox="0 0 24 24" fill="none" style={{ width: 22, height: 22, flexShrink: 0, opacity: 0.7 }}>
                    <path d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
                      stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Log Out
                </button>
              </SignOutButton>
            </>
          ) : isLoaded ? (
            <>
              <button
                className="nb-mob-item"
                onClick={() => { router.push('/sign-in'); setMenuOpen(false) }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 14,
                  width: '100%', padding: '12px 18px', background: 'transparent', border: 'none',
                  borderRadius: 12, color: 'var(--nb-text)',
                  fontFamily: 'inherit', fontSize: '1.05rem', fontWeight: 500,
                  textAlign: 'left', cursor: 'pointer',
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" style={{ width: 22, height: 22, flexShrink: 0, opacity: 0.7 }}>
                  <path d="M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4M10 17l5-5-5-5M15 12H3"
                    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Log In
              </button>
              <button
                className="nb-mob-cta"
                onClick={() => { router.push('/sign-up'); setMenuOpen(false) }}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  width: '100%', marginTop: 6, padding: '12px 16px',
                  background: 'var(--nb-cta-bg)', border: 'none',
                  borderRadius: 12, color: '#fff',
                  fontFamily: 'inherit', fontSize: '1rem', fontWeight: 600, cursor: 'pointer',
                }}
              >
                Get Started
                <svg viewBox="0 0 16 16" fill="none" style={{ width: 16, height: 16 }}>
                  <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5"
                    strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </>
          ) : null}
        </div>
      </nav>
    </>
  )
}
