'use client'

/**
 * Los cuatro pasos, en el orden en que ocurre el trabajo: entra el dato, se
 * gobierna, se modela, se consume.
 *
 * Es el hueco de «How It Works» de Temporal. Va DESPUÉS del diagrama a
 * propósito: primero se entiende la diferencia, luego se entiende el recorrido.
 */

import { Section, SectionHead, TONE } from './Shell'
import { BRAND_COLOR } from '@/lib/brand/wordmark'

const STEPS = [
  {
    n: '01',
    title: 'Connect',
    body:
      'Point Paladio at the systems you already run — on-premises or cloud, databases, apps and file shares. Nothing has to be migrated: only what a business object needs actually moves.',
  },
  {
    n: '02',
    title: 'Organise',
    body:
      'Everything shows up in one catalog with the things people keep asking for: what it means, where it came from, how current it is and who is allowed to see it.',
  },
  {
    n: '03',
    title: 'Model',
    body:
      'Open Graph turns those tables and documents into the objects your company actually talks about — customer, order, contract, claim — and links them to each other.',
  },
  {
    n: '04',
    title: 'Use',
    body:
      'The same definitions go to your agents, your AI apps and your team. Change one, and everyone is working from the updated version.',
  },
]

export default function HowItWorks() {
  const t = TONE.light
  return (
    <Section tone="light">
      <SectionHead
        eyebrow="How it works"
        title={<>Four steps, and the fourth is where the time comes back.</>}
        lead="The same four whether it is a database table, a contract in PDF or a support thread — and the second question you connect reuses most of the first."
      />

      <ol
        className="pl-four"
        style={{
          listStyle: 'none',
          margin: 0,
          padding: 0,
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: '1.25rem',
        }}
      >
        {STEPS.map((step) => (
          <li
            key={step.n}
            className="pl-card"
            style={{
              padding: '1.75rem 1.5rem',
              background: t.bg,
              // La línea superior es el hilo que cose los cuatro pasos: a
              // ancho completo se lee como una sola regla horizontal cortada
              // en cuatro, que es exactamente lo que es.
              borderTop: `2px solid ${BRAND_COLOR}`,
              borderRight: `1px solid ${t.line}`,
              borderBottom: `1px solid ${t.line}`,
              borderLeft: `1px solid ${t.line}`,
              borderRadius: '2px 2px 14px 14px',
            }}
          >
            <div
              style={{
                color: 'rgba(0,0,0,0.32)',
                fontSize: '0.78rem',
                fontWeight: 600,
                letterSpacing: '0.1em',
              }}
            >
              {step.n}
            </div>
            <h3
              style={{
                margin: '0.75rem 0 0.6rem',
                color: '#000',
                fontSize: '1.15rem',
                fontWeight: 600,
                letterSpacing: '-0.02em',
              }}
            >
              {step.title}
            </h3>
            <p style={{ margin: 0, color: t.body, fontSize: '0.93rem', lineHeight: 1.6 }}>
              {step.body}
            </p>
          </li>
        ))}
      </ol>
    </Section>
  )
}
