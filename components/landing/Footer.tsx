'use client'

import Image from 'next/image'
import IoMark from '@/components/brand/IoMark'
import { COMPLIANCE_SEALS } from '@/lib/brand/compliance-seals'
import { wordmarkFontPx, wordmarkGapPx } from '@/lib/brand/wordmark'

/**
 * Composición al modo IBM: la marca sola en una columna a la izquierda, los
 * bloques de contenido a su derecha, una regla que cierra el cuerpo y la línea
 * legal debajo. Todo alineado al mismo margen izquierdo — el footer no es una
 * balanza de dos platos, es una rejilla que arranca en la marca.
 */
export default function Footer() {
  return (
    <footer
      id="site-footer"
      data-nav-light
      style={{
        backgroundColor: '#ffffff',
        padding: '4rem 2rem',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
      }}
    >
      <div style={{ width: '100%', maxWidth: '1200px' }}>
        {/* Cuerpo: marca + bloques */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4rem' }}>
          {/* La marca, sola en su columna */}
          <div style={{ flex: '0 0 auto', minWidth: 200 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: `${wordmarkGapPx(MARK_PX)}px`,
              }}
            >
              <IoMark size={MARK_PX} color={BRAND_INK} />
              <span
                style={{
                  // El tamaño lo decide `wordmarkFontPx`, no el ojo: hace que
                  // la tinta de «IO» arranque en la base del triángulo y acabe
                  // justo bajo el pico. Es mayor que la marca porque la caja de
                  // texto incluye ascendente y descendente.
                  fontSize: `${wordmarkFontPx(MARK_PX)}px`,
                  fontWeight: 700,
                  letterSpacing: '-0.03em',
                  lineHeight: 1,
                  color: BRAND_INK,
                }}
              >
                IO
              </span>
            </div>
          </div>

          {/* Los bloques, a la derecha de la marca */}
          <div style={{ flex: '1 1 420px', display: 'flex', flexWrap: 'wrap', gap: '2rem' }}>
            {FOOTER_SECTIONS.map((section) => (
              // Ancho fijo: con `auto` cada columna mide lo que mide su texto
              // más largo y las separaciones salen desiguales. Una rejilla se
              // reconoce por el ritmo, no por el contenido.
              <div key={section.heading} style={{ flex: '0 0 180px' }}>
                <h4 style={headingStyle}>{section.heading}</h4>
                <ul style={listStyle}>
                  {section.links.map((link) => (
                    <li key={link.label}>
                      <a href={link.href} style={linkStyle}>{link.label}</a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}

            <div style={{ flex: '0 0 auto' }}>
              <h4 style={headingStyle}>Compliance</h4>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '1.4rem',
                }}
              >
                {COMPLIANCE_SEALS.map((seal) => (
                  <Image
                    key={seal.src}
                    src={seal.src}
                    alt={seal.alt}
                    width={seal.width}
                    height={seal.height}
                    sizes="256px"
                    style={{ height: 58, width: 'auto', maxWidth: 132, objectFit: 'contain' }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* La regla que cierra el cuerpo */}
        <hr
          style={{
            border: 0,
            borderTop: '1px solid #e5e7eb',
            margin: '3.5rem 0 1.5rem',
          }}
        />

        {/* Línea legal, al mismo margen que la marca */}
        <div style={{ fontSize: '0.9rem', color: '#888' }}>
          © {new Date().getFullYear()} IO. All rights reserved.
        </div>
      </div>
    </footer>
  )
}

/**
 * Destino provisional. Es el mismo que ya usaban los enlaces de Legal: ninguna
 * de estas páginas existe todavía, y un `#` muerto es peor que una página que
 * dice honestamente que aún no está.
 */
const COMING_SOON = '/legal/coming-soon'

/**
 * Los bloques de enlaces del footer, en orden de lectura. Como datos y no como
 * marcado repetido: añadir una sección es una entrada más en esta lista.
 * Compliance no está aquí — no son enlaces, son sellos, y se pinta aparte.
 */
const FOOTER_SECTIONS: Array<{ heading: string; links: Array<{ label: string; href: string }> }> = [
  {
    heading: 'About us',
    links: [
      { label: 'Company', href: COMING_SOON },
      { label: 'Careers', href: COMING_SOON },
      { label: 'Contact', href: COMING_SOON },
    ],
  },
  {
    heading: 'Resources',
    links: [
      { label: 'Documentation', href: COMING_SOON },
      { label: 'Blog', href: COMING_SOON },
      { label: 'Support', href: COMING_SOON },
    ],
  },
  {
    heading: 'Legal',
    links: [
      { label: 'Privacy Policy', href: COMING_SOON },
      { label: 'Terms and Conditions', href: COMING_SOON },
    ],
  },
]

/** La tinta de la marca: el mismo azul que lleva dentro io-twin.compact.svg. */
const BRAND_INK = '#1B2A6B'

/** Lado del triángulo en el footer, en px. La marca es cuadrada. */
const MARK_PX = 52

const headingStyle = {
  marginBottom: '1rem',
  fontSize: '1rem',
  fontWeight: 600,
  color: '#111',
}

const listStyle = {
  listStyle: 'none',
  padding: 0,
  margin: 0,
  lineHeight: '2',
}

const linkStyle = {
  textDecoration: 'none',
  color: '#333',
  fontSize: '0.95rem',
  transition: 'color 0.3s ease',
}
