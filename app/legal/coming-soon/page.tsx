'use client'

export default function ComingSoonPage() {
  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#ffffff',
        padding: '2rem',
      }}
    >
      <div
        style={{
          textAlign: 'center',
          maxWidth: '640px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '1.5rem',
        }}
      >
        <span
          style={{
            fontSize: '0.8rem',
            letterSpacing: '0.3em',
            textTransform: 'uppercase',
            color: '#888',
            fontWeight: 500,
          }}
        >
          Node · Legal
        </span>

        <h1
          style={{
            fontSize: 'clamp(2.5rem, 6vw, 4rem)',
            fontWeight: 300,
            letterSpacing: '-0.02em',
            lineHeight: 1.1,
            color: '#111',
            margin: 0,
          }}
        >
          Coming soon
        </h1>

        <div
          style={{
            width: '48px',
            height: '1px',
            backgroundColor: '#111',
            opacity: 0.2,
          }}
        />

        <p
          style={{
            fontSize: '1.05rem',
            lineHeight: 1.7,
            color: '#555',
            margin: 0,
            maxWidth: '520px',
          }}
        >
          We&apos;re carefully crafting this document to reflect how Node actually
          operates at a global scale. It will be available here shortly.
        </p>

        <a
          href="/"
          style={{
            marginTop: '1rem',
            fontSize: '0.95rem',
            color: '#111',
            textDecoration: 'none',
            borderBottom: '1px solid #111',
            paddingBottom: '2px',
            transition: 'opacity 0.2s ease',
          }}
        >
          Back to home
        </a>
      </div>
    </main>
  )
}
