'use client'

import Image from 'next/image'
import IoMark from '@/components/brand/IoMark'
import { COMPLIANCE_SEALS } from '@/lib/brand/compliance-seals'
import { BRAND_COLOR, BRAND_NAME, wordmarkFontPx, wordmarkGapPx } from '@/lib/brand/wordmark'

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
        {/* Cuerpo: marca + bloques.
            El hueco es de 3rem y no 4: la columna de marca la dimensiona el
            NOMBRE, y «Paladio» ocupa 222px donde «Ryu» ocupaba 94. Con 4rem los
            cuatro bloques ya no caben en los 1200 y Compliance se caía a una
            segunda fila. */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3rem' }}>
          {/* La marca, sola en su columna */}
          <div style={{ flex: '0 0 auto', minWidth: 200 }}>
            <div
              style={{
                display: 'flex',
                // `baseline` y no `center`: el baseline de un <svg> es su borde
                // inferior, así que las letras se apoyan justo sobre la base
                // del triángulo. Centrar las cajas descuadraría la palabra en
                // cuanto el nombre tuviera una ascendente o una descendente.
                alignItems: 'baseline',
                gap: `${wordmarkGapPx(MARK_PX)}px`,
              }}
            >
              {/* Sin `color`: aquí la marca va en su clave de color. La palabra
                  se queda en grafito y no se suma a la rampa — en un lockup
                  policromo el símbolo es quien lleva el color y la palabra
                  hace de ancla neutra; teñir las dos cosas convierte el
                  degradado en decoración y le quita el acento su papel. */}
              <IoMark size={MARK_PX} />
              <span
                style={{
                  // El tamaño lo decide `wordmarkFontPx`, no el ojo: iguala la
                  // altura de mayúscula al lado del triángulo.
                  fontSize: `${wordmarkFontPx(MARK_PX)}px`,
                  fontWeight: 700,
                  letterSpacing: '-0.02em',
                  lineHeight: 1,
                  color: BRAND_COLOR,
                }}
              >
                {BRAND_NAME}
              </span>
            </div>
          </div>

          {/* Los bloques, a la derecha de la marca */}
          <div style={{ flex: '1 1 420px', display: 'flex', flexWrap: 'wrap', gap: '2rem' }}>
            {FOOTER_SECTIONS.map((section) => (
              // Ancho fijo: con `auto` cada columna mide lo que mide su texto
              // más largo y las separaciones salen desiguales. Una rejilla se
              // reconoce por el ritmo, no por el contenido. 160 es el máximo
              // que deja caber Compliance en la misma fila; el enlace más largo
              // («Terms and Conditions») pide 155.
              <div key={section.heading} style={{ flex: '0 0 160px' }}>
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
          © {new Date().getFullYear()} {BRAND_NAME}. All rights reserved.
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
