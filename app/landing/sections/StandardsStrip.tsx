'use client'

/**
 * La franja de confianza, justo debajo del héroe.
 *
 * En una landing de infraestructura este hueco lo ocupan los logos de clientes
 * ("ClickHouse es la elección de…"). Nosotros aún no los tenemos, y poner
 * logos prestados es la forma más rápida de perder al comprador técnico. El
 * sustituto honesto y, para este público, igual de fuerte: **sobre qué
 * estándares está construido**. Es la prueba de que no hay atadura.
 */

import { MAXW, TONE } from './Shell'

const STANDARDS = [
  'Apache Iceberg',
  'Apache Parquet',
  'Iceberg REST Catalog',
  'OpenLineage',
  'Model Context Protocol',
  'Cedar',
  'JSON Schema',
  'DuckDB',
]

export default function StandardsStrip() {
  const t = TONE.light
  return (
    <section
      data-nav-light=""
      style={{
        width: '100%',
        padding: '2.5rem 2rem',
        backgroundColor: t.bg,
        borderTop: `1px solid ${t.line}`,
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: MAXW,
          margin: '0 auto',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '1rem 2.25rem',
        }}
      >
        <span
          style={{
            color: 'rgba(0,0,0,0.45)',
            fontSize: '0.75rem',
            fontWeight: 600,
            letterSpacing: '0.14em',
            textTransform: 'uppercase',
            whiteSpace: 'nowrap',
          }}
        >
          Open standards, your storage
        </span>

        {STANDARDS.map((name) => (
          <span
            key={name}
            style={{
              color: 'rgba(0,0,0,0.72)',
              fontSize: '0.92rem',
              fontWeight: 500,
              letterSpacing: '-0.01em',
              whiteSpace: 'nowrap',
            }}
          >
            {name}
          </span>
        ))}
      </div>
    </section>
  )
}
