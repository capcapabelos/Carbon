'use client'

/**
 * El problema, dicho como lo diría el cliente.
 *
 * Es el hueco que en Temporal ocupa una sola afirmación grande antes de hablar
 * del producto: quien no se ha reconocido en el problema no lee la arquitectura.
 *
 * ⚠️ Tono: aquí es donde más fácil es irse a lo épico. La regla es contar el
 * trabajo REAL que hoy hace una persona —buscar la tabla, preguntar qué
 * significa un campo, comprobar si está al día— porque eso es lo que el lector
 * reconoce como suyo y lo que traduce a horas.
 */

import { Section, SectionHead, TONE } from './Shell'

const COSTS = [
  {
    stat: 'Weeks',
    title: 'per new question',
    body:
      'Every use case starts over: find which systems hold the data, agree on what each field means, build the model by hand. The next question starts from zero again.',
  },
  {
    stat: 'Days',
    title: 'to trace one number',
    body:
      'When a result looks off, someone has to walk it back through the systems that produced it. Most of the time the trail is incomplete.',
  },
  {
    stat: 'Half the answers',
    title: 'sit in documents',
    body:
      'Contracts, reports, tickets and email threads hold as much as the databases do, and they normally stay outside the catalog altogether.',
  },
]

export default function Problem() {
  const t = TONE.light
  return (
    <Section tone="light">
      <SectionHead
        eyebrow="The problem"
        title={<>The hard part isn’t the AI. It’s getting the data ready.</>}
        lead={
          <>
            Before an assistant can answer one business question, someone has to find the data
            across a dozen systems, agree on what it means, check it’s current, and be able to
            explain where the answer came from. That work is manual today, and it repeats with
            every new question.
          </>
        }
      />

      <div
        className="pl-three"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: '1.25rem',
        }}
      >
        {COSTS.map((cost) => (
          <article
            key={cost.stat}
            className="pl-card"
            style={{
              padding: '1.85rem',
              background: t.chip,
              border: `1px solid ${t.line}`,
              borderRadius: 16,
            }}
          >
            <div
              style={{
                fontSize: 'clamp(1.5rem, 2.2vw, 1.95rem)',
                fontWeight: 400,
                letterSpacing: '-0.03em',
                lineHeight: 1.1,
                color: '#000',
              }}
            >
              {cost.stat}
            </div>
            <div
              style={{
                margin: '0.3rem 0 1rem',
                fontSize: '0.98rem',
                fontWeight: 600,
                letterSpacing: '-0.01em',
                color: 'rgba(0,0,0,0.78)',
              }}
            >
              {cost.title}
            </div>
            <p style={{ margin: 0, color: t.body, fontSize: '0.94rem', lineHeight: 1.6 }}>
              {cost.body}
            </p>
          </article>
        ))}
      </div>
    </Section>
  )
}
