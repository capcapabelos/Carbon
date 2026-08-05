'use client'

/**
 * El cierre. Repite la promesa del héroe en una frase y vuelve a poner los
 * mismos dos botones: en una página larga, quien llega abajo convencido no
 * debería tener que subir a buscar el botón.
 *
 * ⚠️ Tono: aquí había un titular de manifiesto («the agentic era runs on…»).
 * Se cambió al bajar el tono de toda la página — y porque un cierre que
 * propone algo CONCRETO («trae un sistema y lo vemos con tus datos») convierte
 * mejor que uno que proclama una época.
 */

import { CtaPair, Section, TONE } from './Shell'

export default function FinalCta() {
  const t = TONE.dark
  return (
    <Section tone="dark" style={{ padding: 'clamp(5rem, 9vw, 8rem) 2rem' }}>
      <div style={{ textAlign: 'center' }}>
        <h2
          style={{
            margin: '0 auto',
            maxWidth: '20ch',
            color: t.ink,
            fontSize: 'clamp(2rem, 4vw, 3.4rem)',
            fontWeight: 400,
            lineHeight: 1.08,
            letterSpacing: '-0.03em',
          }}
        >
          The agentic era runs on reliable data infraestructure
        </h2>

        <p
          style={{
            margin: '1.5rem auto 2.5rem',
            maxWidth: '58ch',
            color: t.body,
            fontSize: 'clamp(1rem, 1.2vw, 1.15rem)',
            lineHeight: 1.6,
          }}
        >
          
        </p>

        <CtaPair tone="dark" primaryLabel="Get started" secondaryLabel="Talk to us" />
      </div>
    </Section>
  )
}
