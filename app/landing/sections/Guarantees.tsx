'use client'

/**
 * Lo que acompaña a cada respuesta.
 *
 * Formato tomado de la parrilla de seis de Neon: seis afirmaciones cortas y
 * comprobables, sin adornos.
 *
 * ⚠️ Tono: cada tarjeta se titula con la PREGUNTA que hace el cliente, no con
 * el nombre técnico de la función. «Where it came from» en vez de «End-to-end
 * lineage». El nombre técnico va dentro, en la explicación, para quien lo
 * busque — pero el titular tiene que ser lo que la persona se pregunta a las
 * once de la mañana cuando un número no le cuadra.
 */

import { Section, SectionHead, TONE } from './Shell'

const ANSWERS = [
  {
    title: 'Where it came from',
    body:
      'Every object can tell you which systems and which steps produced it. It is recorded as the data is written, so you are not reconstructing it from logs weeks later.',
  },
  {
    title: 'Who can see it',
    body:
      'Access rules are attached to the object and inherited by everything built from it — so a new dashboard or a new agent cannot accidentally expose more than it should.',
  },
  {
    title: 'How current it is',
    body:
      'Each object carries the point in time it reflects, and can be asked for as it was on a given date. Useful when a report and an assistant disagree.',
  },
  {
    title: 'Whether it was checked',
    body:
      'Quality is the result of checks that actually ran against that version of the data, not a label somebody typed into a description field a year ago.',
  },
  {
    title: 'What the agent did',
    body:
      'When an agent acts through Paladio, the action is recorded and can be reviewed or reversed. In regulated work this is usually the first question your risk team asks.',
  },
  {
    title: 'That it stays yours',
    body:
      'Data sits in your own storage in open formats (Parquet and Apache Iceberg), and the model exports in a portable form. Nothing here depends on staying with us.',
  },
]

export default function Guarantees() {
  const t = TONE.light
  return (
    <Section tone="light">
      <SectionHead
        eyebrow="What you get with every answer"
        title={<>The six questions people ask after the demo.</>}
        lead="An assistant that is confidently wrong costs more than no assistant at all, so the context we serve comes with the information you need to check it."
      />

      <div
        className="pl-three"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: '1.25rem',
        }}
      >
        {ANSWERS.map((a) => (
          <article
            key={a.title}
            className="pl-card"
            style={{
              padding: '1.75rem',
              background: t.chip,
              border: `1px solid ${t.line}`,
              borderRadius: 16,
            }}
          >
            <h3
              style={{
                margin: '0 0 0.7rem',
                color: '#111',
                fontSize: '1.08rem',
                fontWeight: 600,
                letterSpacing: '-0.015em',
              }}
            >
              {a.title}
            </h3>
            <p style={{ margin: 0, color: t.body, fontSize: '0.94rem', lineHeight: 1.6 }}>{a.body}</p>
          </article>
        ))}
      </div>
    </Section>
  )
}
