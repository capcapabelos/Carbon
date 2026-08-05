'use client'

/**
 * La rejilla de conectores.
 *
 * Es el hueco que Fivetran resuelve con «Explore 900+ sources and
 * destinations» sobre una parrilla de logos: en infraestructura, la amplitud de
 * conexión es una promesa que se demuestra enseñándola, no diciéndola.
 *
 * Va partida en DOS grupos —estructurado y no estructurado— porque esa
 * partición ES media propuesta de valor. Casi nadie trata las dos mitades en el
 * mismo catálogo, y una parrilla mezclada perdería justo eso.
 */

import { COMING_SOON, Section, SectionHead, TONE } from './Shell'

type Logo = { src: string; name: string }

const STRUCTURED: Logo[] = [
  { src: '/logos/postgres.svg', name: 'PostgreSQL' },
  { src: '/logos/snowflake.svg', name: 'Snowflake' },
  { src: '/logos/googlebigquery.svg', name: 'BigQuery' },
  { src: '/logos/mssql.svg', name: 'SQL Server' },
  { src: '/logos/oracle.svg', name: 'Oracle' },
  { src: '/logos/mysql.svg', name: 'MySQL' },
  { src: '/logos/mongodb.svg', name: 'MongoDB' },
  { src: '/logos/aws-dynamodb.svg', name: 'DynamoDB' },
  { src: '/logos/kafka.svg', name: 'Kafka' },
  { src: '/logos/salesforce.svg', name: 'Salesforce' },
  { src: '/logos/hubspot.svg', name: 'HubSpot' },
  { src: '/logos/stripe.svg', name: 'Stripe' },
]

const UNSTRUCTURED: Logo[] = [
  { src: '/logos/microsoftSharePoint.svg', name: 'SharePoint' },
  { src: '/logos/s3.svg', name: 'Amazon S3' },
  { src: '/logos/azureStorage.svg', name: 'Azure Blob' },
  { src: '/logos/drive.svg', name: 'Google Drive' },
  { src: '/logos/onedrive.svg', name: 'OneDrive' },
  { src: '/logos/dropbox.svg', name: 'Dropbox' },
  { src: '/logos/box.png', name: 'Box' },
  { src: '/logos/notion.svg', name: 'Notion' },
  { src: '/logos/slack.svg', name: 'Slack' },
  { src: '/logos/jira.svg', name: 'Jira' },
  { src: '/logos/gmail.svg', name: 'Gmail' },
  { src: '/logos/github.svg', name: 'GitHub' },
]

function Grid({ title, note, logos }: { title: string; note: string; logos: Logo[] }) {
  const t = TONE.light
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', marginBottom: '1rem' }}>
        <h3
          style={{
            margin: 0,
            color: '#000',
            fontSize: '1.05rem',
            fontWeight: 600,
            letterSpacing: '-0.015em',
          }}
        >
          {title}
        </h3>
        <span style={{ color: 'rgba(0,0,0,0.45)', fontSize: '0.9rem' }}>{note}</span>
      </div>

      <div
        className="pl-logos"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(6, 1fr)',
          gap: 0,
          border: `1px solid ${t.line}`,
          borderRadius: 14,
          overflow: 'hidden',
        }}
      >
        {logos.map((logo) => (
          <div
            key={logo.name}
            className="pl-logo"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.6rem',
              minHeight: 108,
              padding: '1rem 0.5rem',
              // Rejilla con líneas internas: un solo borde por celda y el
              // contenedor recorta los de fuera.
              boxShadow: `inset -1px -1px 0 0 ${t.line}`,
              background: '#fff',
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={logo.src}
              alt=""
              draggable={false}
              style={{ height: 26, width: 'auto', maxWidth: '70%', objectFit: 'contain' }}
            />
            <span
              style={{
                color: 'rgba(0,0,0,0.55)',
                fontSize: '0.78rem',
                letterSpacing: '-0.005em',
                textAlign: 'center',
              }}
            >
              {logo.name}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function Integrations() {
  return (
    <Section tone="light">
      <SectionHead
        eyebrow="What you can connect"
        title={<>Hundreds of systems, including the ones full of documents.</>}
        lead={
          <>
            AWS, Azure and Google, the warehouses and databases you already run, the business apps
            your teams live in, and the document estate nobody has catalogued yet. You do not have
            to consolidate anything first, and you do not have to leave your current warehouse.
          </>
        }
      />

      <div style={{ display: 'grid', gap: '2.5rem' }}>
        <Grid
          title="Structured"
          note="databases, warehouses, streams, business apps"
          logos={STRUCTURED}
        />
        <Grid
          title="Unstructured"
          note="documents, object storage, wikis, tickets, conversations"
          logos={UNSTRUCTURED}
        />
      </div>

      <a
        href={COMING_SOON}
        className="pl-link"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          marginTop: '2rem',
          color: '#000',
          fontSize: '0.95rem',
          fontWeight: 500,
          textDecoration: 'none',
        }}
      >
        Explore every connector
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ width: 15, height: 15 }}>
          <path
            d="M3 8h10M9 4l4 4-4 4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </a>
    </Section>
  )
}
