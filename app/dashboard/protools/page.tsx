import React from 'react'

export default function ProToolsPage() {
  return (
    <main style={styles.main}>
      <header style={styles.header}>
        <h1 style={styles.title}>🛠️ Pro Tools</h1>
        <p style={styles.subtitle}></p>
      </header>

      <section style={styles.grid}>
        <ToolCard
          title="AI Assistant"
          description=""
        />
        <ToolCard
          title="Automation Builder"
          description=""
        />
        <ToolCard
          title="Gmail Sync"
          description=""
        />
        <ToolCard
          title="Product Intelligence"
          description=""
        />
      </section>
    </main>
  )
}

function ToolCard({
  title,
  description,
}: {
  title: string
  description: string
}) {
  return (
    <div style={styles.card}>
      <h3 style={styles.cardTitle}>{title}</h3>
      <p style={styles.cardDescription}>{description}</p>
      <button style={styles.cardButton}>Open</button>
    </div>
  )
}

const styles: { [key: string]: React.CSSProperties } = {
  main: {
    padding: '2rem',
    fontFamily: 'system-ui, sans-serif',
    backgroundColor: '#f9f9fb',
    minHeight: '100vh',
  },
  header: {
    marginBottom: '2rem',
  },
  title: {
    fontSize: '2rem',
    margin: 0,
  },
  subtitle: {
    color: '#666',
    marginTop: '0.5rem',
  },
  grid: {
    display: 'grid',
    gap: '1.5rem',
    gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
  },
  card: {
    backgroundColor: '#fff',
    padding: '1.5rem',
    borderRadius: '12px',
    boxShadow: '0 2px 6px rgba(0,0,0,0.05)',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
  },
  cardTitle: {
    fontSize: '1.1rem',
    fontWeight: 600,
    marginBottom: '0.5rem',
  },
  cardDescription: {
    fontSize: '0.9rem',
    color: '#555',
    flex: 1,
  },
  cardButton: {
    marginTop: '1rem',
    padding: '0.6rem 1rem',
    backgroundColor: '#222',
    color: '#fff',
    border: 'none',
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '0.9rem',
  },
}
