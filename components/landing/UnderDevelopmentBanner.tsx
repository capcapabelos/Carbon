'use client'

export default function UnderDevelopmentBanner() {
  return (
    <section
      style={{
        width: '100%',
        padding: '6rem 2rem',
        backgroundColor: '#ffffff',
        color: '#111111',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderTop: '1px solid rgba(0,0,0,0.06)',
      }}
    >
      <div
        style={{
          maxWidth: '720px',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '1.25rem',
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.6rem',
            fontSize: '0.75rem',
            letterSpacing: '0.3em',
            textTransform: 'uppercase',
            color: 'rgba(0,0,0,0.55)',
            fontWeight: 500,
          }}
        >
          <span
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              backgroundColor: '#f5a623',
              boxShadow: '0 0 12px rgba(245,166,35,0.45)',
            }}
          />
          In progress
        </span>

        <h2
          style={{
            fontSize: 'clamp(1.8rem, 4vw, 2.6rem)',
            fontWeight: 300,
            letterSpacing: '-0.02em',
            lineHeight: 1.2,
            margin: 0,
          }}
        >
          Product under development
        </h2>

        <div
          style={{
            width: '48px',
            height: '1px',
            backgroundColor: 'rgba(0,0,0,0.2)',
          }}
        />

        <p
          style={{
            fontSize: '1rem',
            lineHeight: 1.7,
            color: 'rgba(0,0,0,0.6)',
            margin: 0,
            maxWidth: '540px',
          }}
        >
          Landing coming soon. We&apos;re refining every detail before we open
          the doors — thank you for your patience.
        </p>
      </div>
    </section>
  )
}
